//! JSON messages exchanged with the browser extension.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TabInfo {
    pub id: i64,
    pub active: bool,
    pub pinned: bool,
    pub audible: bool,
    pub discarded: bool,
    /// Hostname only, never the full URL. Empty for non-http(s) pages.
    pub host: String,
    /// Milliseconds since the Unix epoch.
    pub last_accessed_ms: u64,
}

/// Extension -> host.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ExtMessage {
    Snapshot { tabs: Vec<TabInfo> },
    DiscardResult { ok: Vec<i64>, failed: Vec<i64> },
    GetStatus,
    /// User pressed "suspend now": ignore the inactivity threshold.
    DiscardNow { tabs: Vec<TabInfo> },
}

/// Host -> extension.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum HostMessage {
    RequestSnapshot,
    Discard { tab_ids: Vec<i64> },
    Status {
        mem_total_kb: u64,
        mem_available_kb: u64,
        /// PSS of all browser processes.
        browser_pss_kb: u64,
        under_pressure: bool,
        inactive_minutes: u64,
        discarded_total: u64,
    },
}
