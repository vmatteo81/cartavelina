# Cartavelina: design

Goal: reduce the RAM Chrome and Firefox use on Linux without losing the user's work.

Two mechanisms:
1. **Tab discard.** A thin extension sends tab snapshots to the Rust host over native
   messaging; the host decides, the extension calls `tabs.discard`.
2. **Cgroup reclaim.** `cartavelina reclaim` writes to the browser scope's `memory.reclaim`,
   moving cold pages to swap. No root, no extension, manual only.

Rules:
- Never discard active, pinned, audible or whitelisted tabs, or non-http(s) pages.
- Right before a discard the extension re-checks the tab and looks for edited form fields.
  If it finds any, or cannot check within 1.5 s, the tab is left alone.
- Only the hostname leaves the extension, and only to the local host. No network access.
- The browser starts and stops the host, so there is no daemon.

Rejected: remote debugging (Chrome blocks it on the default profile); killing renderers
(shows crashed tabs); `process_madvise` on browser processes (needs ptrace rights).

The host sends `request_snapshot` at start and every `check_interval_secs`; the extension
answers `snapshot`; the host may answer `discard`; the extension reports `discard_result`.
