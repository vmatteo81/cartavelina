//! Moves cold browser pages to swap through cgroup v2 memory.reclaim. Owner: Cursor.
use crate::sysmem::BrowserUsage;
use anyhow::{bail, Context, Result};
use std::collections::BTreeSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope {
    pub path: PathBuf,
    pub current_bytes: u64,
}

/// Cgroups holding the browser's processes. A cgroup qualifies only if at least 80% of
/// its processes belong to the browser, so a terminal or session scope is never touched.
pub fn find_scopes(
    proc_root: &Path,
    cgroup_root: &Path,
    usage: &BrowserUsage,
) -> Result<Vec<Scope>> {
    let mut rel_paths = BTreeSet::new();
    for pid in &usage.pids {
        let cgroup_file = proc_root.join(pid.to_string()).join("cgroup");
        let Ok(text) = fs::read_to_string(&cgroup_file) else {
            continue;
        };
        let Some(rel) = unified_cgroup_path(&text) else {
            continue;
        };
        rel_paths.insert(rel.to_string());
    }

    let browser_pids: BTreeSet<u32> = usage.pids.iter().copied().collect();
    let mut scopes = Vec::new();
    for rel in rel_paths {
        let path = join_cgroup(cgroup_root, &rel)?;
        let members = match read_cgroup_procs(&path.join("cgroup.procs")) {
            Ok(members) => members,
            Err(_) => continue,
        };
        if members.is_empty() {
            continue;
        }
        let owned = members
            .iter()
            .filter(|pid| browser_pids.contains(pid))
            .count();
        if owned * 5 < members.len() * 4 {
            continue;
        }
        let current_bytes = match read_u64_file(&path.join("memory.current")) {
            Ok(v) => v,
            Err(_) => continue,
        };
        scopes.push(Scope {
            path,
            current_bytes,
        });
    }
    Ok(scopes)
}

fn unified_cgroup_path(text: &str) -> Option<&str> {
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("0::") {
            return Some(rest);
        }
    }
    None
}

fn join_cgroup(cgroup_root: &Path, rel: &str) -> Result<PathBuf> {
    let trimmed = rel.trim_start_matches('/');
    for component in Path::new(trimmed).components() {
        match component {
            Component::ParentDir => {
                bail!("cgroup path contains '..' component: {rel}");
            }
            Component::RootDir | Component::Prefix(_) => {
                bail!("cgroup path is not relative after stripping: {rel}");
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    Ok(cgroup_root.join(trimmed))
}

fn read_cgroup_procs(path: &Path) -> Result<Vec<u32>> {
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    let mut pids = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Ok(pid) = line.parse::<u32>() {
            pids.push(pid);
        }
    }
    Ok(pids)
}

fn read_u64_file(path: &Path) -> Result<u64> {
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    text.trim()
        .parse()
        .with_context(|| format!("parsing {}", path.display()))
}

/// Asks the kernel to reclaim `bytes`; returns the bytes actually freed (memory.current
/// before minus after, saturating). EAGAIN means a partial reclaim and is not an error.
pub fn reclaim(scope: &Scope, bytes: u64) -> Result<u64> {
    let current_path = scope.path.join("memory.current");
    let reclaim_path = scope.path.join("memory.reclaim");
    let before = read_u64_file(&current_path)?;
    write_reclaim(&reclaim_path, bytes)?;
    let after = read_u64_file(&current_path)?;
    Ok(before.saturating_sub(after))
}

fn write_reclaim(path: &Path, bytes: u64) -> Result<()> {
    let payload = format!("{bytes}\n");
    let mut file = match OpenOptions::new().write(true).open(path) {
        Ok(file) => file,
        Err(err) if is_partial_reclaim(&err) => return Ok(()),
        Err(err) => {
            return Err(err).with_context(|| format!("opening {} for reclaim", path.display()));
        }
    };
    match file.write(payload.as_bytes()) {
        Ok(n) if n == payload.len() => Ok(()),
        Ok(_) => bail!("short write to {}", path.display()),
        Err(err) if is_partial_reclaim(&err) => Ok(()),
        Err(err) => Err(err).with_context(|| format!("writing {} to {}", bytes, path.display())),
    }
}

fn is_partial_reclaim(err: &std::io::Error) -> bool {
    err.raw_os_error() == Some(11)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sysmem::Browser;
    use std::fs;
    use std::io::{self, ErrorKind};
    use tempfile::TempDir;

    fn write_file(path: &Path, contents: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, contents).unwrap();
    }

    fn usage(pids: Vec<u32>) -> BrowserUsage {
        BrowserUsage {
            browser: Browser::Chrome,
            pids,
            pss_kb: 0,
            swap_kb: 0,
        }
    }

    struct FakeTree {
        _proc: TempDir,
        _cgroup: TempDir,
        proc_root: PathBuf,
        cgroup_root: PathBuf,
    }

    fn fake_tree() -> FakeTree {
        let proc = tempfile::tempdir().unwrap();
        let cgroup = tempfile::tempdir().unwrap();
        FakeTree {
            proc_root: proc.path().to_path_buf(),
            cgroup_root: cgroup.path().to_path_buf(),
            _proc: proc,
            _cgroup: cgroup,
        }
    }

    fn add_pid_cgroup(proc_root: &Path, pid: u32, cgroup_path: &str) {
        write_file(
            &proc_root.join(pid.to_string()).join("cgroup"),
            &format!("0::{cgroup_path}\n"),
        );
    }

    fn add_scope(cgroup_root: &Path, rel: &str, procs: &[u32], current: u64) -> PathBuf {
        let path = cgroup_root.join(rel.trim_start_matches('/'));
        let proc_list = procs
            .iter()
            .map(|p| p.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        write_file(&path.join("cgroup.procs"), &format!("{proc_list}\n"));
        write_file(&path.join("memory.current"), &format!("{current}\n"));
        write_file(&path.join("memory.reclaim"), "");
        path
    }

    #[test]
    fn find_scopes_reads_unified_cgroup_line_and_deduplicates() {
        let tree = fake_tree();
        add_pid_cgroup(&tree.proc_root, 10, "/user.slice/chrome.scope");
        add_pid_cgroup(&tree.proc_root, 11, "/user.slice/chrome.scope");
        add_scope(
            &tree.cgroup_root,
            "/user.slice/chrome.scope",
            &[10, 11],
            4096,
        );

        let scopes = find_scopes(&tree.proc_root, &tree.cgroup_root, &usage(vec![10, 11])).unwrap();
        assert_eq!(scopes.len(), 1);
        assert_eq!(
            scopes[0].path,
            tree.cgroup_root.join("user.slice/chrome.scope")
        );
        assert_eq!(scopes[0].current_bytes, 4096);
    }

    #[test]
    fn find_scopes_rejects_session_scope_below_eighty_percent() {
        let tree = fake_tree();
        add_pid_cgroup(&tree.proc_root, 10, "/user.slice/session.scope");
        add_pid_cgroup(&tree.proc_root, 11, "/user.slice/session.scope");
        // Two browser processes out of ten in the session.
        add_scope(
            &tree.cgroup_root,
            "/user.slice/session.scope",
            &[1, 2, 3, 4, 5, 6, 7, 8, 10, 11],
            9999,
        );

        let scopes = find_scopes(&tree.proc_root, &tree.cgroup_root, &usage(vec![10, 11])).unwrap();
        assert!(scopes.is_empty());
    }

    #[test]
    fn find_scopes_accepts_exactly_eighty_percent() {
        let tree = fake_tree();
        add_pid_cgroup(&tree.proc_root, 1, "/app/chrome.scope");
        add_scope(
            &tree.cgroup_root,
            "/app/chrome.scope",
            &[1, 2, 3, 4, 5],
            100,
        );

        let scopes =
            find_scopes(&tree.proc_root, &tree.cgroup_root, &usage(vec![1, 2, 3, 4])).unwrap();
        assert_eq!(scopes.len(), 1);
    }

    #[test]
    fn find_scopes_rejects_dot_dot_components() {
        let tree = fake_tree();
        add_pid_cgroup(&tree.proc_root, 10, "/user.slice/../escape.scope");
        add_scope(&tree.cgroup_root, "/escape.scope", &[10], 50);

        let err = find_scopes(&tree.proc_root, &tree.cgroup_root, &usage(vec![10])).unwrap_err();
        let msg = format!("{err:#}");
        assert!(
            msg.contains("..") || msg.to_lowercase().contains("cgroup"),
            "error should mention the unsafe path: {msg}"
        );
    }

    #[test]
    fn reclaim_writes_byte_count_and_reports_freed() {
        let dir = tempfile::tempdir().unwrap();
        let scope_dir = dir.path().join("chrome.scope");
        fs::create_dir_all(&scope_dir).unwrap();
        write_file(&scope_dir.join("memory.current"), "1000\n");
        write_file(&scope_dir.join("memory.reclaim"), "");

        let scope = Scope {
            path: scope_dir.clone(),
            current_bytes: 1000,
        };
        // Fake cgroup: writing reclaim does not change memory.current, so freed is 0.
        let freed = reclaim(&scope, 256).unwrap();
        assert_eq!(freed, 0);
        let written = fs::read_to_string(scope_dir.join("memory.reclaim")).unwrap();
        assert_eq!(written.trim(), "256");
    }

    #[test]
    fn reclaim_treats_eagain_as_partial_success() {
        // Build an io::Error with raw OS error 11 and ensure the helper classifies it.
        // The production path must treat this as partial success rather than failure.
        let err = io::Error::from_raw_os_error(11);
        assert_eq!(err.kind(), ErrorKind::WouldBlock);
        assert!(is_partial_reclaim(&err));
    }

    #[test]
    fn reclaim_other_errors_include_context() {
        let dir = tempfile::tempdir().unwrap();
        let scope_dir = dir.path().join("missing.scope");
        fs::create_dir_all(&scope_dir).unwrap();
        write_file(&scope_dir.join("memory.current"), "1000\n");
        // memory.reclaim is absent, so the write fails.

        let scope = Scope {
            path: scope_dir,
            current_bytes: 1000,
        };
        let err = reclaim(&scope, 64).unwrap_err();
        let msg = format!("{err:#}");
        assert!(
            msg.contains("memory.reclaim") || msg.contains("reclaim"),
            "error should carry context: {msg}"
        );
    }
}
