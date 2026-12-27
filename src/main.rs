// Owner: Cursor.
use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use cartavelina::install::{install, uninstall};
use cartavelina::reclaim::{find_scopes, reclaim, Scope};
use cartavelina::sysmem::{browser_usage, read_meminfo, read_psi_some_avg10, Browser};
use cartavelina::{config, host, FIREFOX_EXTENSION_ID};
use std::env;
use std::path::{Path, PathBuf};
use std::process;

#[derive(Parser, Debug)]
#[command(name = "cartavelina", about = "Reduce RAM used by Chrome and Firefox")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Show RAM, swap, memory pressure and browser memory use
    Status,
    /// Move cold browser pages to swap via cgroup memory.reclaim
    Reclaim {
        /// Megabytes to reclaim (minimum 1)
        #[arg(long, default_value_t = 512, value_parser = clap::value_parser!(u64).range(1..))]
        mb: u64,
        /// Print the planned reclaim without writing to memory.reclaim
        #[arg(long)]
        dry_run: bool,
    },
    /// Install native messaging host manifests for detected browsers
    Install,
    /// Remove native messaging host manifests
    Uninstall,
    /// Run as a native messaging host
    Host,
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if is_native_host_launch(&args) {
        if let Err(err) = run_host() {
            eprintln!("{err:#}");
            process::exit(1);
        }
        return;
    }

    let cli = Cli::parse();
    let result = match cli.command {
        Commands::Status => cmd_status(),
        Commands::Reclaim { mb, dry_run } => cmd_reclaim(mb, dry_run),
        Commands::Install => cmd_install(),
        Commands::Uninstall => cmd_uninstall(),
        Commands::Host => run_host(),
    };
    if let Err(err) = result {
        eprintln!("{err:#}");
        process::exit(1);
    }
}

/// Chrome passes `chrome-extension://<id>/` as argv[1]. Firefox passes the
/// extension id as argv[2].
fn is_native_host_launch(args: &[String]) -> bool {
    if args.len() > 1 && args[1].starts_with("chrome-extension://") {
        return true;
    }
    args.len() > 2 && args[2] == FIREFOX_EXTENSION_ID
}

fn run_host() -> Result<()> {
    let path = match config::default_path() {
        Ok(path) => path,
        Err(err) => {
            eprintln!("{err:#}");
            process::exit(1);
        }
    };
    let cfg = match config::load(&path) {
        Ok(cfg) => cfg,
        Err(err) => {
            eprintln!("{err:#}");
            process::exit(1);
        }
    };
    host::run(cfg)
}

fn cmd_status() -> Result<()> {
    let proc_root = Path::new("/proc");
    let mem = read_meminfo(proc_root)?;
    let psi = read_psi_some_avg10(proc_root);

    println!(
        "RAM available: {} / {}",
        format_kib(mem.available_kb),
        format_kib(mem.total_kb)
    );
    println!(
        "Swap free: {} / {}",
        format_kib(mem.swap_free_kb),
        format_kib(mem.swap_total_kb)
    );
    match psi {
        Some(avg10) => println!("Memory pressure (some avg10): {avg10:.2}"),
        None => println!("Memory pressure: unavailable"),
    }

    let usages = browser_usage(proc_root)?;
    if usages.is_empty() {
        println!("No Chrome or Firefox processes found.");
        return Ok(());
    }
    for usage in usages {
        let name = match usage.browser {
            Browser::Chrome => "Chrome",
            Browser::Firefox => "Firefox",
        };
        println!(
            "{name}: {} processes, PSS {}, swap {}",
            usage.pids.len(),
            format_kib(usage.pss_kb),
            format_kib(usage.swap_kb)
        );
    }
    Ok(())
}

fn cmd_reclaim(mb: u64, dry_run: bool) -> Result<()> {
    let proc_root = Path::new("/proc");
    let cgroup_root = Path::new("/sys/fs/cgroup");
    let mem = read_meminfo(proc_root)?;
    let need_kb = mb.saturating_mul(1024);
    if mem.swap_free_kb < need_kb {
        bail!(
            "free swap ({} kB) is less than the requested {mb} MiB",
            mem.swap_free_kb
        );
    }

    let usages = browser_usage(proc_root)?;
    let mut scopes = Vec::new();
    for usage in &usages {
        scopes.extend(find_scopes(proc_root, cgroup_root, usage)?);
    }

    if scopes.is_empty() {
        println!("No browser cgroup scopes found.");
        return Ok(());
    }

    let total_bytes = mb.saturating_mul(1024 * 1024);
    print_reclaim_plan(&scopes, total_bytes, dry_run)
}

fn print_reclaim_plan(scopes: &[Scope], total_bytes: u64, dry_run: bool) -> Result<()> {
    let weights: Vec<u64> = scopes.iter().map(|s| s.current_bytes).collect();
    let parts = proportional_split(total_bytes, &weights);
    let mut freed_total = 0u64;

    for (scope, bytes) in scopes.iter().zip(parts.iter()) {
        println!(
            "Scope {}: request {} (current {})",
            scope.path.display(),
            format_bytes(*bytes),
            format_bytes(scope.current_bytes)
        );
        if dry_run || *bytes == 0 {
            continue;
        }
        let freed = reclaim(scope, *bytes)?;
        println!("  freed {}", format_bytes(freed));
        freed_total = freed_total.saturating_add(freed);
    }

    if dry_run {
        println!("Dry run: no memory was reclaimed.");
    } else {
        println!("Freed {}", format_bytes(freed_total));
    }
    Ok(())
}

fn cmd_install() -> Result<()> {
    let home = home_dir()?;
    let binary = env::current_exe().context("resolving current executable")?;
    let written = install(&home, &binary)?;
    if written.is_empty() {
        println!("No browser profiles found; nothing installed.");
    } else {
        for path in written {
            println!("Wrote {}", path.display());
        }
    }
    Ok(())
}

fn cmd_uninstall() -> Result<()> {
    let home = home_dir()?;
    let removed = uninstall(&home)?;
    if removed.is_empty() {
        println!("No Cartavelina host manifests found.");
    } else {
        for path in removed {
            println!("Removed {}", path.display());
        }
    }
    Ok(())
}

fn home_dir() -> Result<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .context("HOME is not set")
}

/// Split `total` bytes across scopes in proportion to `weights`. Remainder goes
/// to the last non-zero weight so the parts sum to `total` when any weight is > 0.
fn proportional_split(total: u64, weights: &[u64]) -> Vec<u64> {
    if weights.is_empty() {
        return Vec::new();
    }
    let sum: u128 = weights.iter().map(|&weight| u128::from(weight)).sum();
    if sum == 0 {
        return vec![0; weights.len()];
    }
    let last_nonzero = weights.iter().rposition(|w| *w > 0).unwrap_or(0);
    let mut parts = vec![0; weights.len()];
    let mut allocated = 0u64;
    for (i, weight) in weights.iter().enumerate() {
        if i == last_nonzero {
            continue;
        }
        let part = (u128::from(total) * u128::from(*weight) / sum) as u64;
        parts[i] = part;
        allocated = allocated.saturating_add(part);
    }
    parts[last_nonzero] = total.saturating_sub(allocated);
    parts
}

/// Format a kibibyte count as MiB or GiB for CLI status output.
fn format_kib(kb: u64) -> String {
    let mib = kb as f64 / 1024.0;
    if mib >= 1024.0 {
        format!("{:.2} GiB", mib / 1024.0)
    } else {
        format!("{mib:.1} MiB")
    }
}

fn format_bytes(bytes: u64) -> String {
    format_kib(bytes / 1024)
}

#[cfg(test)]
mod tests {
    use super::*;
    use cartavelina::FIREFOX_EXTENSION_ID;

    fn args(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn host_launch_detects_chrome_origin_in_argv1() {
        assert!(is_native_host_launch(&args(&[
            "cartavelina",
            "chrome-extension://mgjkeakjanblcoijplpndgpkglfkjano/",
            "--parent-window=0"
        ])));
    }

    #[test]
    fn host_launch_detects_firefox_extension_id_in_argv2() {
        assert!(is_native_host_launch(&args(&[
            "cartavelina",
            "/home/user/.mozilla/native-messaging-hosts/it.cartavelina.host.json",
            FIREFOX_EXTENSION_ID
        ])));
    }

    #[test]
    fn host_launch_is_false_for_cli_subcommands() {
        assert!(!is_native_host_launch(&args(&["cartavelina", "status"])));
        assert!(!is_native_host_launch(&args(&["cartavelina", "reclaim"])));
        assert!(!is_native_host_launch(&args(&["cartavelina"])));
    }

    #[test]
    fn proportional_split_matches_weights() {
        assert_eq!(proportional_split(100, &[75, 25]), vec![75, 25]);
        assert_eq!(proportional_split(512, &[1, 1]), vec![256, 256]);
    }

    #[test]
    fn proportional_split_handles_multi_gib_values() {
        const GIB: u64 = 1024 * 1024 * 1024;
        assert_eq!(
            proportional_split(8 * GIB, &[3 * GIB, GIB]),
            vec![6 * GIB, 2 * GIB]
        );
    }

    #[test]
    fn proportional_split_gives_remainder_to_last_scope() {
        let parts = proportional_split(10, &[1, 1, 1]);
        assert_eq!(parts.iter().sum::<u64>(), 10);
        assert_eq!(parts, vec![3, 3, 4]);
    }

    #[test]
    fn proportional_split_zero_weights_are_zero() {
        assert_eq!(proportional_split(100, &[0, 0]), vec![0, 0]);
        assert_eq!(proportional_split(100, &[]), Vec::<u64>::new());
    }

    #[test]
    fn format_kib_uses_mib_below_one_gib() {
        assert_eq!(format_kib(512 * 1024), "512.0 MiB");
        assert_eq!(format_kib(1024), "1.0 MiB");
    }

    #[test]
    fn format_kib_uses_gib_from_one_gib() {
        assert_eq!(format_kib(1024 * 1024), "1.00 GiB");
        assert_eq!(format_kib(2 * 1024 * 1024), "2.00 GiB");
    }
}
