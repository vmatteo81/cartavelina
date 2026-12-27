//! Pure decision logic. Owner: Codex.
use crate::{config::Config, protocol::TabInfo, sysmem::MemInfo};

pub fn under_pressure(cfg: &Config, mem: &MemInfo, psi_some_avg10: Option<f64>) -> bool {
    (mem.total_kb != 0
        && u128::from(mem.available_kb) * 100
            < u128::from(mem.total_kb) * u128::from(cfg.pressure_available_percent))
        || psi_some_avg10.is_some_and(|avg10| avg10 > cfg.pressure_psi_avg10)
}

pub(crate) fn inactivity_minutes(cfg: &Config, pressure: bool) -> u64 {
    if pressure {
        cfg.inactive_minutes.min(cfg.pressure_inactive_minutes)
    } else {
        cfg.inactive_minutes
    }
}

/// Tab ids to discard, least recently used first.
/// Never active, pinned, audible, already discarded or whitelisted tabs, nor tabs with an empty host.
/// Keeps at least cfg.min_loaded_tabs non-discarded tabs overall.
/// `force` skips only the inactivity threshold.
pub fn select_tabs(
    cfg: &Config,
    tabs: &[TabInfo],
    now_ms: u64,
    pressure: bool,
    force: bool,
) -> Vec<i64> {
    let discard_limit = tabs
        .iter()
        .filter(|tab| !tab.discarded)
        .count()
        .saturating_sub(cfg.min_loaded_tabs);
    if discard_limit == 0 {
        return Vec::new();
    }

    let threshold_ms = inactivity_minutes(cfg, pressure).saturating_mul(60_000);
    let whitelist: Vec<_> = cfg
        .whitelist
        .iter()
        .filter(|domain| !domain.is_empty())
        .map(|domain| domain.to_ascii_lowercase())
        .collect();
    let mut candidates: Vec<_> = tabs
        .iter()
        .filter(|tab| {
            !tab.active
                && !tab.pinned
                && !tab.audible
                && !tab.discarded
                && !tab.host.is_empty()
                && (force || now_ms.saturating_sub(tab.last_accessed_ms) >= threshold_ms)
        })
        .filter(|tab| {
            let host = tab.host.to_ascii_lowercase();
            !whitelist.iter().any(|domain| {
                host.strip_suffix(domain)
                    .is_some_and(|prefix| prefix.is_empty() || prefix.ends_with('.'))
            })
        })
        .collect();
    candidates.sort_by_key(|tab| tab.last_accessed_ms);
    candidates
        .into_iter()
        .take(discard_limit)
        .map(|tab| tab.id)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(id: i64, host: &str, last_accessed_ms: u64) -> TabInfo {
        TabInfo {
            id,
            active: false,
            pinned: false,
            audible: false,
            discarded: false,
            host: host.into(),
            last_accessed_ms,
        }
    }

    #[test]
    fn pressure_uses_strict_boundaries_and_accepts_psi_without_a_memory_total() {
        let cfg = Config::default();
        let mut mem = MemInfo {
            total_kb: 100,
            available_kb: 15,
            ..MemInfo::default()
        };
        assert!(!under_pressure(&cfg, &mem, Some(10.0)));
        mem.available_kb = 14;
        assert!(under_pressure(&cfg, &mem, None));
        mem.total_kb = 0;
        assert!(!under_pressure(&cfg, &mem, None));
        assert!(under_pressure(&cfg, &mem, Some(10.1)));
        mem.total_kb = u64::MAX;
        mem.available_kb = u64::MAX;
        assert!(!under_pressure(&cfg, &mem, None));
    }

    #[test]
    fn force_preserves_protections_and_loaded_floor() {
        let mut cfg = Config {
            min_loaded_tabs: 0,
            whitelist: vec!["ExAmPlE.CoM".into()],
            ..Config::default()
        };
        let tabs = [
            tab(1, "notexample.com", 200),
            tab(2, "other.test", 100),
            tab(3, "EXAMPLE.COM", 0),
            tab(4, "Sub.example.COM", 0),
            tab(5, "", 0),
            TabInfo {
                active: true,
                ..tab(6, "other.test", 0)
            },
            TabInfo {
                pinned: true,
                ..tab(7, "other.test", 0)
            },
            TabInfo {
                audible: true,
                ..tab(8, "other.test", 0)
            },
            TabInfo {
                discarded: true,
                ..tab(9, "other.test", 0)
            },
        ];
        assert_eq!(select_tabs(&cfg, &tabs, 100, false, true), vec![2, 1]);
        cfg.min_loaded_tabs = 7;
        assert_eq!(select_tabs(&cfg, &tabs, 100, false, true), vec![2]);
    }

    #[test]
    fn pressure_can_only_shorten_inactivity_and_the_boundary_is_inclusive() {
        let mut cfg = Config {
            inactive_minutes: 2,
            pressure_inactive_minutes: 3,
            min_loaded_tabs: 0,
            ..Config::default()
        };
        let tabs = [
            tab(1, "other.test", 0),
            tab(2, "other.test", 60_000),
            tab(3, "other.test", 120_001),
        ];
        assert_eq!(select_tabs(&cfg, &tabs, 120_000, false, false), vec![1]);
        assert_eq!(select_tabs(&cfg, &tabs, 120_000, true, false), vec![1]);
        cfg.pressure_inactive_minutes = 1;
        assert_eq!(select_tabs(&cfg, &tabs, 120_000, true, false), vec![1, 2]);
        cfg.inactive_minutes = u64::MAX;
        assert_eq!(select_tabs(&cfg, &tabs, u64::MAX, false, false), vec![1]);
    }
}
