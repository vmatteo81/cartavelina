//! Native messaging host. Owner: Codex.
use crate::{
    config::Config,
    policy,
    protocol::{ExtMessage, HostMessage},
    sysmem::{self, MemInfo},
};
use anyhow::{ensure, Context, Result};
use std::{
    io::{self, ErrorKind, Read, Write},
    path::Path,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const MAX_INCOMING_BYTES: usize = 64 * 1024 * 1024;
const MAX_OUTGOING_BYTES: usize = 1024 * 1024;

/// Reads one frame (u32 native-endian length + JSON). Ok(None) on clean EOF.
/// Rejects frames over 64 MiB before allocating.
pub fn read_frame<R: Read>(r: &mut R) -> Result<Option<Vec<u8>>> {
    let mut length = [0; 4];
    match r.read_exact(&mut length[..1]) {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error).context("reading frame length"),
    }
    r.read_exact(&mut length[1..])
        .context("reading frame length")?;
    let length = u32::from_ne_bytes(length) as usize;
    ensure!(
        length <= MAX_INCOMING_BYTES,
        "incoming frame exceeds 64 MiB"
    );
    let mut payload = vec![0; length];
    r.read_exact(&mut payload)
        .context("reading frame payload")?;
    Ok(Some(payload))
}

/// Writes one frame and flushes. Errors above Chrome's 1 MiB host->browser limit.
pub fn write_frame<W: Write>(w: &mut W, payload: &[u8]) -> Result<()> {
    ensure!(
        payload.len() <= MAX_OUTGOING_BYTES,
        "outgoing frame exceeds 1 MiB"
    );
    w.write_all(&(payload.len() as u32).to_ne_bytes())
        .context("writing frame length")?;
    w.write_all(payload).context("writing frame payload")?;
    w.flush().context("flushing frame")
}

/// Serves stdin/stdout until the browser closes the pipe.
pub fn run(cfg: Config) -> Result<()> {
    ensure!(
        cfg.check_interval_secs != 0,
        "check_interval_secs must be greater than zero"
    );
    let interval = Duration::from_secs(cfg.check_interval_secs);
    let (sender, receiver) = mpsc::channel();
    thread::Builder::new()
        .name("native-messaging-reader".into())
        .spawn(move || read_messages(&mut io::stdin().lock(), sender))
        .context("starting native messaging reader")?;

    let mut output = io::stdout().lock();
    let mut state = HostState::default();
    let mut last_deadline = Instant::now();
    send(&mut output, &HostMessage::RequestSnapshot)?;

    loop {
        let now = Instant::now();
        let elapsed = now.duration_since(last_deadline);
        if elapsed >= interval {
            // Advance to the latest scheduled deadline, skipping any missed intervals.
            let remainder = Duration::new(
                elapsed.as_secs() % cfg.check_interval_secs,
                elapsed.subsec_nanos(),
            );
            last_deadline = now - remainder;
            send(&mut output, &HostMessage::RequestSnapshot)?;
        }

        let message = match receiver.recv_timeout(interval.saturating_sub(last_deadline.elapsed()))
        {
            Ok(message) => message?,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        };
        let readings = read_proc(&message).unwrap_or_else(|error| {
            eprintln!("cartavelina: {error:#}");
            Readings::default()
        });
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let now_ms = u64::try_from(now_ms).unwrap_or(u64::MAX);
        if let Some(reply) = state.handle(&cfg, message, &readings, now_ms) {
            send(&mut output, &reply)?;
        }
    }
}

fn read_messages(input: &mut impl Read, sender: mpsc::Sender<Result<ExtMessage>>) {
    loop {
        match read_frame(input) {
            Ok(Some(payload)) => match serde_json::from_slice(&payload) {
                Ok(message) => {
                    if sender.send(Ok(message)).is_err() {
                        return;
                    }
                }
                // Deserialize errors can include input values, including tab hostnames.
                Err(_) => eprintln!("cartavelina: skipping malformed JSON message"),
            },
            Ok(None) => return,
            Err(error) => {
                let _ = sender.send(Err(error));
                return;
            }
        }
    }
}

fn send(output: &mut impl Write, message: &HostMessage) -> Result<()> {
    write_frame(output, &serde_json::to_vec(message)?)
}

#[derive(Default)]
struct Readings {
    mem: MemInfo,
    psi_some_avg10: Option<f64>,
    browser_pss_kb: u64,
}

fn read_proc(message: &ExtMessage) -> Result<Readings> {
    let proc_root = Path::new("/proc");
    let browser_pss_kb = match message {
        ExtMessage::GetStatus => sysmem::browser_usage(proc_root)
            .context("reading browser memory usage")?
            .iter()
            .fold(0_u64, |total, browser| total.saturating_add(browser.pss_kb)),
        ExtMessage::Snapshot { .. } => 0,
        _ => return Ok(Readings::default()),
    };
    Ok(Readings {
        mem: sysmem::read_meminfo(proc_root).context("reading system memory")?,
        psi_some_avg10: sysmem::read_psi_some_avg10(proc_root),
        browser_pss_kb,
    })
}

#[derive(Default)]
struct HostState {
    discarded_total: u64,
}

impl HostState {
    fn handle(
        &mut self,
        cfg: &Config,
        message: ExtMessage,
        readings: &Readings,
        now_ms: u64,
    ) -> Option<HostMessage> {
        let pressure = policy::under_pressure(cfg, &readings.mem, readings.psi_some_avg10);
        let force = matches!(message, ExtMessage::DiscardNow { .. });
        match message {
            ExtMessage::Snapshot { tabs } | ExtMessage::DiscardNow { tabs } => {
                let tab_ids = policy::select_tabs(cfg, &tabs, now_ms, pressure, force);
                (!tab_ids.is_empty()).then_some(HostMessage::Discard { tab_ids })
            }
            ExtMessage::DiscardResult { ok, .. } => {
                self.discarded_total = self.discarded_total.saturating_add(ok.len() as u64);
                None
            }
            ExtMessage::GetStatus => Some(HostMessage::Status {
                mem_total_kb: readings.mem.total_kb,
                mem_available_kb: readings.mem.available_kb,
                browser_pss_kb: readings.browser_pss_kb,
                under_pressure: pressure,
                inactive_minutes: policy::inactivity_minutes(cfg, pressure),
                discarded_total: self.discarded_total,
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::TabInfo;

    #[test]
    fn frames_round_trip_and_distinguish_truncation_from_eof() {
        let payload = br#"{"type":"get_status"}"#;
        let mut frame = Vec::new();
        write_frame(&mut frame, payload).unwrap();
        assert_eq!(&frame[..4], &(payload.len() as u32).to_ne_bytes());
        assert_eq!(read_frame(&mut frame.as_slice()).unwrap().unwrap(), payload);
        assert!(read_frame(&mut &[][..]).unwrap().is_none());
        assert!(read_frame(&mut &frame[..3]).is_err());
        frame.pop();
        assert!(read_frame(&mut frame.as_slice()).is_err());
    }

    #[test]
    fn oversized_frames_are_rejected() {
        let prefix = (64_u32 * 1024 * 1024 + 1).to_ne_bytes();
        assert!(read_frame(&mut prefix.as_slice()).is_err());
        let mut output = Vec::new();
        assert!(write_frame(&mut output, &vec![0; 1024 * 1024 + 1]).is_err());
        assert!(output.is_empty());
    }

    #[test]
    fn reader_skips_malformed_json_and_reports_framing_errors() {
        let mut input = Vec::new();
        write_frame(&mut input, b"{").unwrap();
        write_frame(&mut input, br#"{"type":"get_status"}"#).unwrap();
        input.push(1);
        let (sender, receiver) = mpsc::channel();
        read_messages(&mut input.as_slice(), sender);
        assert_eq!(receiver.recv().unwrap().unwrap(), ExtMessage::GetStatus);
        assert!(receiver.recv().unwrap().is_err());
        assert!(receiver.recv().is_err());
    }

    #[test]
    fn message_handling_forces_only_on_request_and_counts_successful_discards() {
        let cfg = Config {
            min_loaded_tabs: 0,
            ..Config::default()
        };
        let readings = Readings {
            mem: MemInfo {
                total_kb: 100,
                available_kb: 10,
                ..MemInfo::default()
            },
            psi_some_avg10: None,
            browser_pss_kb: 25,
        };
        let tabs = vec![TabInfo {
            id: 8,
            active: false,
            pinned: false,
            audible: false,
            discarded: false,
            host: "example.com".into(),
            last_accessed_ms: 0,
        }];
        let mut state = HostState::default();
        assert_eq!(
            state.handle(
                &cfg,
                ExtMessage::Snapshot { tabs: tabs.clone() },
                &readings,
                0
            ),
            None
        );
        assert_eq!(
            state.handle(
                &cfg,
                ExtMessage::Snapshot { tabs: tabs.clone() },
                &readings,
                cfg.pressure_inactive_minutes * 60_000,
            ),
            Some(HostMessage::Discard { tab_ids: vec![8] })
        );
        assert_eq!(
            state.handle(&cfg, ExtMessage::DiscardNow { tabs }, &readings, 0),
            Some(HostMessage::Discard { tab_ids: vec![8] })
        );
        assert_eq!(
            state.handle(
                &cfg,
                ExtMessage::DiscardResult {
                    ok: vec![8],
                    failed: vec![9]
                },
                &readings,
                0,
            ),
            None
        );
        assert_eq!(
            state.handle(&cfg, ExtMessage::GetStatus, &readings, 0),
            Some(HostMessage::Status {
                mem_total_kb: 100,
                mem_available_kb: 10,
                browser_pss_kb: 25,
                under_pressure: true,
                inactive_minutes: cfg.pressure_inactive_minutes,
                discarded_total: 1,
            })
        );
        assert_eq!(
            state.handle(&cfg, ExtMessage::GetStatus, &Readings::default(), 0),
            Some(HostMessage::Status {
                mem_total_kb: 0,
                mem_available_kb: 0,
                browser_pss_kb: 0,
                under_pressure: false,
                inactive_minutes: cfg.inactive_minutes,
                discarded_total: 1,
            })
        );
    }
}
