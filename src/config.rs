//! User configuration, ~/.config/cartavelina/config.toml. Owner: Codex.
use anyhow::{anyhow, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    pub inactive_minutes: u64,
    /// Threshold used while memory is under pressure.
    pub pressure_inactive_minutes: u64,
    /// Under pressure when available memory drops below this percentage...
    pub pressure_available_percent: u64,
    /// ...or when PSI memory "some avg10" exceeds this.
    pub pressure_psi_avg10: f64,
    pub check_interval_secs: u64,
    /// Never drop below this many loaded tabs.
    pub min_loaded_tabs: usize,
    /// "example.com" also covers its subdomains.
    pub whitelist: Vec<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            inactive_minutes: 30,
            pressure_inactive_minutes: 5,
            pressure_available_percent: 15,
            pressure_psi_avg10: 10.0,
            check_interval_secs: 60,
            min_loaded_tabs: 3,
            whitelist: Vec::new(),
        }
    }
}

/// $XDG_CONFIG_HOME/cartavelina/config.toml, falling back to ~/.config.
pub fn default_path() -> Result<PathBuf> {
    let config_dir = env::var_os("XDG_CONFIG_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("HOME")
                .filter(|value| !value.is_empty())
                .map(|home| PathBuf::from(home).join(".config"))
        })
        .ok_or_else(|| anyhow!("XDG_CONFIG_HOME and HOME are unset or empty"))?;
    Ok(config_dir.join("cartavelina").join("config.toml"))
}

/// Missing file => defaults. Invalid file or check_interval_secs == 0 => error naming the path.
pub fn load(path: &Path) -> Result<Config> {
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Config::default()),
        Err(error) => return Err(error).with_context(|| format!("reading {}", path.display())),
    };
    let config: Config =
        toml::from_str(&contents).with_context(|| format!("parsing {}", path.display()))?;
    ensure!(
        config.check_interval_secs != 0,
        "{}: check_interval_secs must be greater than zero",
        path.display()
    );
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn missing_file_and_omitted_fields_use_defaults() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        assert_eq!(load(&path).unwrap(), Config::default());

        fs::write(&path, "inactive_minutes = 12\nwhitelist = ['example.com']").unwrap();
        assert_eq!(
            load(&path).unwrap(),
            Config {
                inactive_minutes: 12,
                whitelist: vec!["example.com".into()],
                ..Config::default()
            }
        );
    }

    #[test]
    fn invalid_config_and_read_errors_name_the_path() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        for contents in ["[", "unknown = 1", "check_interval_secs = 0"] {
            fs::write(&path, contents).unwrap();
            assert!(load(&path)
                .unwrap_err()
                .to_string()
                .contains(path.to_str().unwrap()));
        }
        let path = directory.path();
        assert!(load(path)
            .unwrap_err()
            .to_string()
            .contains(path.to_str().unwrap()));
    }
}
