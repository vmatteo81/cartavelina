//! Registers the native messaging host. Owner: Cursor.
use crate::{CHROME_EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME};
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

const DESCRIPTION: &str = "Native messaging host for Cartavelina";

#[derive(Serialize)]
struct ChromeManifest {
    name: &'static str,
    description: &'static str,
    path: String,
    #[serde(rename = "type")]
    ty: &'static str,
    allowed_origins: Vec<String>,
}

#[derive(Serialize)]
struct FirefoxManifest {
    name: &'static str,
    description: &'static str,
    path: String,
    #[serde(rename = "type")]
    ty: &'static str,
    allowed_extensions: Vec<String>,
}

fn manifest_filename() -> String {
    format!("{HOST_NAME}.json")
}

/// Writes it.cartavelina.host.json for Chrome (.config/google-chrome/NativeMessagingHosts),
/// Chromium (.config/chromium/NativeMessagingHosts) and Firefox
/// (.mozilla/native-messaging-hosts), pointing at `binary` (absolute path). Chrome and
/// Chromium use "allowed_origins", Firefox "allowed_extensions". Browsers whose profile
/// directory (.config/google-chrome, .config/chromium; .mozilla or snap/firefox) does not
/// exist are skipped. Returns the files written.
pub fn install(home: &Path, binary: &Path) -> Result<Vec<PathBuf>> {
    if !binary.is_absolute() {
        bail!("binary path must be absolute: {}", binary.display());
    }
    let path = binary
        .to_str()
        .context("binary path is not valid UTF-8")?
        .to_string();

    let mut written = Vec::new();

    let chrome_profile = home.join(".config/google-chrome");
    if chrome_profile.is_dir() {
        written.push(write_chrome_manifest(
            &chrome_profile.join("NativeMessagingHosts"),
            &path,
        )?);
    }

    let chromium_profile = home.join(".config/chromium");
    if chromium_profile.is_dir() {
        written.push(write_chrome_manifest(
            &chromium_profile.join("NativeMessagingHosts"),
            &path,
        )?);
    }

    let mozilla = home.join(".mozilla");
    let snap_firefox = home.join("snap/firefox");
    if mozilla.is_dir() || snap_firefox.is_dir() {
        written.push(write_firefox_manifest(
            &mozilla.join("native-messaging-hosts"),
            &path,
        )?);
    }

    Ok(written)
}

fn write_chrome_manifest(dir: &Path, binary_path: &str) -> Result<PathBuf> {
    fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let file = dir.join(manifest_filename());
    let manifest = ChromeManifest {
        name: HOST_NAME,
        description: DESCRIPTION,
        path: binary_path.to_string(),
        ty: "stdio",
        allowed_origins: vec![format!("chrome-extension://{CHROME_EXTENSION_ID}/")],
    };
    write_json(&file, &manifest)?;
    Ok(file)
}

fn write_firefox_manifest(dir: &Path, binary_path: &str) -> Result<PathBuf> {
    fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let file = dir.join(manifest_filename());
    let manifest = FirefoxManifest {
        name: HOST_NAME,
        description: DESCRIPTION,
        path: binary_path.to_string(),
        ty: "stdio",
        allowed_extensions: vec![FIREFOX_EXTENSION_ID.to_string()],
    };
    write_json(&file, &manifest)?;
    Ok(file)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let mut json = serde_json::to_string_pretty(value).context("serializing host manifest")?;
    json.push('\n');
    fs::write(path, json).with_context(|| format!("writing {}", path.display()))
}

fn manifest_paths(home: &Path) -> [PathBuf; 3] {
    [
        home.join(".config/google-chrome/NativeMessagingHosts")
            .join(manifest_filename()),
        home.join(".config/chromium/NativeMessagingHosts")
            .join(manifest_filename()),
        home.join(".mozilla/native-messaging-hosts")
            .join(manifest_filename()),
    ]
}

/// Removes only our own manifests. Returns the files removed.
pub fn uninstall(home: &Path) -> Result<Vec<PathBuf>> {
    let mut removed = Vec::new();
    for path in manifest_paths(home) {
        match fs::remove_file(&path) {
            Ok(()) => removed.push(path),
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => {
                return Err(err).with_context(|| format!("removing {}", path.display()));
            }
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CHROME_EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME};
    use serde_json::Value;
    use std::fs;
    use tempfile::TempDir;

    fn home_with_profiles(chrome: bool, chromium: bool, mozilla: bool, snap: bool) -> TempDir {
        let home = tempfile::tempdir().unwrap();
        if chrome {
            fs::create_dir_all(home.path().join(".config/google-chrome")).unwrap();
        }
        if chromium {
            fs::create_dir_all(home.path().join(".config/chromium")).unwrap();
        }
        if mozilla {
            fs::create_dir_all(home.path().join(".mozilla")).unwrap();
        }
        if snap {
            fs::create_dir_all(home.path().join("snap/firefox")).unwrap();
        }
        home
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn install_rejects_relative_binary_path() {
        let home = home_with_profiles(true, false, false, false);
        let err = install(home.path(), Path::new("cartavelina")).unwrap_err();
        let msg = format!("{err:#}").to_lowercase();
        assert!(
            msg.contains("absolute"),
            "expected absolute-path error, got {msg}"
        );
    }

    #[test]
    fn install_writes_chrome_and_chromium_manifests() {
        let home = home_with_profiles(true, true, false, false);
        let binary = Path::new("/opt/cartavelina/cartavelina");
        let written = install(home.path(), binary).unwrap();

        let chrome = home
            .path()
            .join(".config/google-chrome/NativeMessagingHosts")
            .join(format!("{HOST_NAME}.json"));
        let chromium = home
            .path()
            .join(".config/chromium/NativeMessagingHosts")
            .join(format!("{HOST_NAME}.json"));
        assert!(written.contains(&chrome));
        assert!(written.contains(&chromium));
        assert_eq!(written.len(), 2);

        let origin = format!("chrome-extension://{CHROME_EXTENSION_ID}/");
        for path in [&chrome, &chromium] {
            let v = read_json(path);
            assert_eq!(v["name"], HOST_NAME);
            assert!(!v["description"].as_str().unwrap().is_empty());
            assert_eq!(v["path"], binary.to_str().unwrap());
            assert_eq!(v["type"], "stdio");
            assert_eq!(v["allowed_origins"], serde_json::json!([origin]));
            assert!(v.get("allowed_extensions").is_none());
        }
    }

    #[test]
    fn install_writes_firefox_manifest_when_mozilla_exists() {
        let home = home_with_profiles(false, false, true, false);
        let binary = Path::new("/usr/local/bin/cartavelina");
        let written = install(home.path(), binary).unwrap();

        let firefox = home
            .path()
            .join(".mozilla/native-messaging-hosts")
            .join(format!("{HOST_NAME}.json"));
        assert_eq!(written, vec![firefox.clone()]);

        let v = read_json(&firefox);
        assert_eq!(v["name"], HOST_NAME);
        assert_eq!(v["path"], binary.to_str().unwrap());
        assert_eq!(v["type"], "stdio");
        assert_eq!(
            v["allowed_extensions"],
            serde_json::json!([FIREFOX_EXTENSION_ID])
        );
        assert!(v.get("allowed_origins").is_none());
    }

    #[test]
    fn install_treats_snap_firefox_as_firefox_profile() {
        let home = home_with_profiles(false, false, false, true);
        let written = install(home.path(), Path::new("/usr/bin/cartavelina")).unwrap();
        assert_eq!(written.len(), 1);
        assert!(written[0].ends_with(format!("{HOST_NAME}.json")));
        let v = read_json(&written[0]);
        assert_eq!(
            v["allowed_extensions"],
            serde_json::json!([FIREFOX_EXTENSION_ID])
        );
    }

    #[test]
    fn install_skips_browsers_without_profile_directories() {
        let home = home_with_profiles(false, false, false, false);
        let written = install(home.path(), Path::new("/usr/bin/cartavelina")).unwrap();
        assert!(written.is_empty());
    }

    #[test]
    fn uninstall_removes_only_our_manifests() {
        let home = home_with_profiles(true, true, true, false);
        let binary = Path::new("/usr/bin/cartavelina");
        install(home.path(), binary).unwrap();

        let other = home
            .path()
            .join(".config/google-chrome/NativeMessagingHosts/other.host.json");
        fs::write(&other, "{}").unwrap();

        let removed = uninstall(home.path()).unwrap();
        assert_eq!(removed.len(), 3);
        assert!(other.exists());
        for path in &removed {
            assert!(!path.exists());
            assert!(path
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .starts_with(HOST_NAME));
        }
    }

    #[test]
    fn uninstall_ignores_missing_files() {
        let home = home_with_profiles(true, false, false, false);
        let removed = uninstall(home.path()).unwrap();
        assert!(removed.is_empty());
    }
}
