//! Memory readings from /proc. Owner: Cursor.
use anyhow::{Context, Result};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Browser {
    Chrome,
    Firefox,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MemInfo {
    pub total_kb: u64,
    pub available_kb: u64,
    pub swap_total_kb: u64,
    pub swap_free_kb: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrowserUsage {
    pub browser: Browser,
    pub pids: Vec<u32>,
    pub pss_kb: u64,
    pub swap_kb: u64,
}

/// `proc_root` is /proc in production and a temp dir in tests.
pub fn read_meminfo(proc_root: &Path) -> Result<MemInfo> {
    let path = proc_root.join("meminfo");
    let text = fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
    let mut info = MemInfo::default();
    for line in text.lines() {
        if let Some(kb) = parse_meminfo_kb(line, "MemTotal:") {
            info.total_kb = kb;
        } else if let Some(kb) = parse_meminfo_kb(line, "MemAvailable:") {
            info.available_kb = kb;
        } else if let Some(kb) = parse_meminfo_kb(line, "SwapTotal:") {
            info.swap_total_kb = kb;
        } else if let Some(kb) = parse_meminfo_kb(line, "SwapFree:") {
            info.swap_free_kb = kb;
        }
    }
    Ok(info)
}

fn parse_meminfo_kb(line: &str, key: &str) -> Option<u64> {
    let rest = line.strip_prefix(key)?;
    rest.split_whitespace().next()?.parse().ok()
}

/// "some avg10" from <proc_root>/pressure/memory; None if PSI is unavailable.
pub fn read_psi_some_avg10(proc_root: &Path) -> Option<f64> {
    let text = fs::read_to_string(proc_root.join("pressure/memory")).ok()?;
    for line in text.lines() {
        if !line.starts_with("some ") {
            continue;
        }
        for part in line.split_whitespace() {
            if let Some(value) = part.strip_prefix("avg10=") {
                return value.parse().ok();
            }
        }
    }
    None
}

/// One entry per running browser. Processes are identified by the basename of
/// /proc/<pid>/exe (chrome, chromium, firefox, firefox-bin). Uses Pss and SwapPss from
/// smaps_rollup. Processes that vanish or are unreadable are skipped.
pub fn browser_usage(proc_root: &Path) -> Result<Vec<BrowserUsage>> {
    let entries =
        fs::read_dir(proc_root).with_context(|| format!("reading {}", proc_root.display()))?;

    let mut chrome = BrowserUsage {
        browser: Browser::Chrome,
        pids: Vec::new(),
        pss_kb: 0,
        swap_kb: 0,
    };
    let mut firefox = BrowserUsage {
        browser: Browser::Firefox,
        pids: Vec::new(),
        pss_kb: 0,
        swap_kb: 0,
    };

    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let name = entry.file_name();
        let pid: u32 = match name.to_str().and_then(|s| s.parse().ok()) {
            Some(pid) => pid,
            None => continue,
        };
        let pid_dir = entry.path();
        let Some(browser) = identify_browser(&pid_dir) else {
            continue;
        };
        let Some((pss, swap)) = read_smaps_rollup(&pid_dir.join("smaps_rollup")) else {
            continue;
        };
        let usage = match browser {
            Browser::Chrome => &mut chrome,
            Browser::Firefox => &mut firefox,
        };
        usage.pids.push(pid);
        usage.pss_kb += pss;
        usage.swap_kb += swap;
    }

    let mut result = Vec::new();
    for mut usage in [chrome, firefox] {
        if usage.pids.is_empty() {
            continue;
        }
        usage.pids.sort_unstable();
        result.push(usage);
    }
    Ok(result)
}

fn identify_browser(pid_dir: &Path) -> Option<Browser> {
    let target = fs::read_link(pid_dir.join("exe")).ok()?;
    let raw = target.to_string_lossy();
    let stripped = raw.strip_suffix(" (deleted)").unwrap_or(raw.as_ref());
    let basename = Path::new(stripped).file_name()?.to_str()?;
    match basename {
        "chrome" | "chromium" => Some(Browser::Chrome),
        "firefox" | "firefox-bin" => Some(Browser::Firefox),
        _ => None,
    }
}

fn read_smaps_rollup(path: &Path) -> Option<(u64, u64)> {
    let text = fs::read_to_string(path).ok()?;
    let mut pss = None;
    let mut swap = None;
    for line in text.lines() {
        if let Some(kb) = parse_meminfo_kb(line, "Pss:") {
            pss = Some(kb);
        } else if let Some(kb) = parse_meminfo_kb(line, "SwapPss:") {
            swap = Some(kb);
        }
    }
    Some((pss?, swap.unwrap_or(0)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;
    use tempfile::TempDir;

    fn write_file(path: &Path, contents: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, contents).unwrap();
    }

    fn fake_proc() -> (TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        (dir, root)
    }

    fn add_process(proc_root: &Path, pid: u32, exe_target: &str, pss: u64, swap_pss: u64) {
        let pid_dir = proc_root.join(pid.to_string());
        fs::create_dir_all(&pid_dir).unwrap();
        symlink(exe_target, pid_dir.join("exe")).unwrap();
        write_file(
            &pid_dir.join("smaps_rollup"),
            &format!(
                "Rss:                2000 kB\nPss:                 {pss} kB\nSwap:                0 kB\nSwapPss:              {swap_pss} kB\n"
            ),
        );
    }

    #[test]
    fn read_meminfo_parses_total_available_and_swap() {
        let (_dir, proc_root) = fake_proc();
        write_file(
            &proc_root.join("meminfo"),
            "\
MemTotal:       16384000 kB
MemFree:         1024000 kB
MemAvailable:    8192000 kB
SwapTotal:       2097152 kB
SwapFree:        1048576 kB
",
        );

        let info = read_meminfo(&proc_root).unwrap();
        assert_eq!(
            info,
            MemInfo {
                total_kb: 16_384_000,
                available_kb: 8_192_000,
                swap_total_kb: 2_097_152,
                swap_free_kb: 1_048_576,
            }
        );
    }

    #[test]
    fn read_psi_some_avg10_reads_some_line() {
        let (_dir, proc_root) = fake_proc();
        write_file(
            &proc_root.join("pressure/memory"),
            "some avg10=1.25 avg60=0.50 avg300=0.10 total=123\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n",
        );

        assert_eq!(read_psi_some_avg10(&proc_root), Some(1.25));
    }

    #[test]
    fn read_psi_some_avg10_none_when_missing() {
        let (_dir, proc_root) = fake_proc();
        assert_eq!(read_psi_some_avg10(&proc_root), None);
    }

    #[test]
    fn browser_usage_identifies_chrome_chromium_and_firefox() {
        let (_dir, proc_root) = fake_proc();
        add_process(&proc_root, 30, "/opt/google/chrome/chrome", 100, 10);
        add_process(&proc_root, 10, "/usr/lib/chromium/chromium", 50, 5);
        add_process(&proc_root, 20, "/usr/lib/firefox/firefox", 80, 8);
        add_process(&proc_root, 40, "/usr/lib/firefox/firefox-bin", 20, 2);
        add_process(&proc_root, 50, "/usr/bin/bash", 999, 999);

        let mut usage = browser_usage(&proc_root).unwrap();
        usage.sort_by_key(|u| match u.browser {
            Browser::Chrome => 0,
            Browser::Firefox => 1,
        });

        assert_eq!(usage.len(), 2);
        assert_eq!(usage[0].browser, Browser::Chrome);
        assert_eq!(usage[0].pids, vec![10, 30]);
        assert_eq!(usage[0].pss_kb, 150);
        assert_eq!(usage[0].swap_kb, 15);
        assert_eq!(usage[1].browser, Browser::Firefox);
        assert_eq!(usage[1].pids, vec![20, 40]);
        assert_eq!(usage[1].pss_kb, 100);
        assert_eq!(usage[1].swap_kb, 10);
    }

    #[test]
    fn browser_usage_strips_deleted_suffix_from_exe() {
        let (_dir, proc_root) = fake_proc();
        add_process(&proc_root, 7, "/opt/google/chrome/chrome (deleted)", 42, 3);

        let usage = browser_usage(&proc_root).unwrap();
        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].browser, Browser::Chrome);
        assert_eq!(usage[0].pids, vec![7]);
        assert_eq!(usage[0].pss_kb, 42);
        assert_eq!(usage[0].swap_kb, 3);
    }

    #[test]
    fn browser_usage_sorts_pids() {
        let (_dir, proc_root) = fake_proc();
        add_process(&proc_root, 90, "/usr/bin/chrome", 1, 0);
        add_process(&proc_root, 3, "/usr/bin/chrome", 1, 0);
        add_process(&proc_root, 40, "/usr/bin/chrome", 1, 0);

        let usage = browser_usage(&proc_root).unwrap();
        assert_eq!(usage[0].pids, vec![3, 40, 90]);
    }

    #[test]
    fn browser_usage_skips_vanished_or_unreadable_processes() {
        let (_dir, proc_root) = fake_proc();
        add_process(&proc_root, 1, "/usr/bin/chrome", 10, 1);

        // PID directory without exe or smaps_rollup.
        fs::create_dir_all(proc_root.join("2")).unwrap();

        // Exe present but smaps_rollup missing.
        let pid3 = proc_root.join("3");
        fs::create_dir_all(&pid3).unwrap();
        symlink("/usr/bin/firefox", pid3.join("exe")).unwrap();

        let usage = browser_usage(&proc_root).unwrap();
        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].pids, vec![1]);
    }

    #[test]
    fn browser_usage_ignores_non_numeric_entries() {
        let (_dir, proc_root) = fake_proc();
        write_file(&proc_root.join("meminfo"), "MemTotal: 1 kB\n");
        add_process(&proc_root, 11, "/usr/bin/chromium", 4, 0);

        let usage = browser_usage(&proc_root).unwrap();
        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].browser, Browser::Chrome);
        assert_eq!(usage[0].pids, vec![11]);
    }
}
