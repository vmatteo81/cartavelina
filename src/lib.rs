pub mod config;
pub mod host;
pub mod install;
pub mod policy;
pub mod protocol;
pub mod reclaim;
pub mod sysmem;

/// Native messaging host name.
pub const HOST_NAME: &str = "it.cartavelina.host";
/// Derived from the "key" in extension/manifest.json.
pub const CHROME_EXTENSION_ID: &str = "mgjkeakjanblcoijplpndgpkglfkjano";
pub const FIREFOX_EXTENSION_ID: &str = "cartavelina@local";
