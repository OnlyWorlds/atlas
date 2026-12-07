//! The test build's switches (spec §8.3). The shipped build never reads them: every getter
//! answers the default there, whatever the environment holds.

use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ask {
    Allow,
    Always,
    NotNow,
    Wait,
}

#[derive(Clone, Debug, Default)]
pub struct Switches {
    pub data_dir: Option<PathBuf>,
    pub pipe_suffix: Option<String>,
    pub no_tray: bool,
    pub ask: Option<Ask>,
    pub client_home: Option<PathBuf>,
    pub client_path: Option<PathBuf>,
    pub hold_open_ms: Option<u64>,
    pub slow_snapshot_ms: Option<u64>,
    /// Gate 3, G3-M1: the task of every other files snapshot of a world (the first, the third, ...)
    /// waits this long when it starts, so a later snapshot's task can run before it.
    pub snapshot_delay_ms: Option<u64>,
    /// Gate 4, G3-S2 (a): the task of every whole read waits this long after its request is sent,
    /// so a files snapshot chained on it can answer first.
    pub whole_delay_ms: Option<u64>,
    /// The owner's runs, O-M1: with no tray, the tray's window is still made (no icon, no menu, no
    /// dialog), and after each Stop the menu's Start command is posted to its window procedure.
    pub tray_start: bool,
    /// Job 2's §2j: the tray's `Open the window` command posted to the tray's own window, once, as
    /// soon as it is made (with no tray, the window is made with no icon, and no Start follows a Stop).
    pub tray_open: bool,
    /// The owner's runs, O-S1: a plain thread panics on purpose once the service is up.
    pub panic: bool,
    pub pause: Vec<String>,
}

/// Every switch's name, for passing them on (a service the bridge starts gets them, §8.3).
pub const NAMES: &[&str] = &[
    "OW_SERVICE_DATA_DIR",
    "OW_SERVICE_PIPE",
    "OW_SERVICE_NO_TRAY",
    "OW_SERVICE_ASK",
    "OW_SERVICE_CLIENT_HOME",
    "OW_SERVICE_CLIENT_PATH",
    "OW_SERVICE_HOLD_OPEN_MS",
    "OW_SERVICE_SLOW_SNAPSHOT_MS",
    "OW_SERVICE_SNAPSHOT_DELAY_MS",
    "OW_SERVICE_WHOLE_DELAY_MS",
    "OW_SERVICE_TRAY_START",
    "OW_SERVICE_TRAY_OPEN",
    "OW_SERVICE_PANIC",
    "OW_SERVICE_PAUSE",
];

pub const PAUSE_POINTS: &[&str] =
    &["service-start", "token-written", "state-temp-written", "state-swapped", "settings-before-swap"];

pub const TEST_BUILD: bool = cfg!(feature = "test-build");

/// Reads the switches; `Err(name)` for a value the program cannot take (`bad switch <name>`, §8.8).
pub fn read() -> Result<Switches, String> {
    if !TEST_BUILD {
        return Ok(Switches::default());
    }
    let get = |n: &str| std::env::var_os(n).map(|v| v.to_string_lossy().into_owned());
    let mut s = Switches::default();
    if let Some(v) = get("OW_SERVICE_DATA_DIR") {
        if v.is_empty() || !std::path::Path::new(&v).is_absolute() {
            return Err("OW_SERVICE_DATA_DIR".into());
        }
        s.data_dir = Some(PathBuf::from(v));
    }
    if let Some(v) = get("OW_SERVICE_PIPE") {
        let ok = !v.is_empty()
            && v.len() <= 32
            && v.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !ok {
            return Err("OW_SERVICE_PIPE".into());
        }
        s.pipe_suffix = Some(v);
    }
    if let Some(v) = get("OW_SERVICE_NO_TRAY") {
        match v.as_str() {
            "1" => s.no_tray = true,
            "0" | "" => {}
            _ => return Err("OW_SERVICE_NO_TRAY".into()),
        }
    }
    let flag = |n: &str| -> Result<bool, String> {
        match get(n).as_deref() {
            None | Some("0") | Some("") => Ok(false),
            Some("1") => Ok(true),
            Some(_) => Err(n.to_string()),
        }
    };
    s.tray_start = flag("OW_SERVICE_TRAY_START")?;
    s.tray_open = flag("OW_SERVICE_TRAY_OPEN")?;
    s.panic = flag("OW_SERVICE_PANIC")?;
    if let Some(v) = get("OW_SERVICE_ASK") {
        s.ask = Some(match v.as_str() {
            "allow" => Ask::Allow,
            "always" => Ask::Always,
            "not_now" => Ask::NotNow,
            "wait" => Ask::Wait,
            _ => return Err("OW_SERVICE_ASK".into()),
        });
    }
    if let Some(v) = get("OW_SERVICE_CLIENT_HOME") {
        if v.is_empty() || !std::path::Path::new(&v).is_absolute() {
            return Err("OW_SERVICE_CLIENT_HOME".into());
        }
        s.client_home = Some(PathBuf::from(v));
    }
    if let Some(v) = get("OW_SERVICE_CLIENT_PATH") {
        if v.is_empty() || !std::path::Path::new(&v).is_absolute() {
            return Err("OW_SERVICE_CLIENT_PATH".into());
        }
        s.client_path = Some(PathBuf::from(v));
    }
    let ms = |n: &str| -> Result<Option<u64>, String> {
        match get(n) {
            None => Ok(None),
            Some(v) => v.parse::<u64>().map(Some).map_err(|_| n.to_string()),
        }
    };
    s.hold_open_ms = ms("OW_SERVICE_HOLD_OPEN_MS")?;
    s.slow_snapshot_ms = ms("OW_SERVICE_SLOW_SNAPSHOT_MS")?;
    s.snapshot_delay_ms = ms("OW_SERVICE_SNAPSHOT_DELAY_MS")?;
    s.whole_delay_ms = ms("OW_SERVICE_WHOLE_DELAY_MS")?;
    if let Some(v) = get("OW_SERVICE_PAUSE") {
        for p in v.split(',').map(str::trim).filter(|p| !p.is_empty()) {
            if !PAUSE_POINTS.contains(&p) {
                return Err("OW_SERVICE_PAUSE".into());
            }
            s.pause.push(p.to_string());
        }
    }
    Ok(s)
}

impl Switches {
    /// The answer to a question when no control client shows them (§8.3): unset with no tray, `wait`.
    pub fn ask_default(&self) -> Option<Ask> {
        match self.ask {
            Some(a) => Some(a),
            None if self.no_tray => Some(Ask::Wait),
            None => None,
        }
    }
}
