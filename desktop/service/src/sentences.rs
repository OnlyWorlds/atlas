//! The sentences an AI reads (spec §8.6), letter for letter. Each has a name, used as `data.code`
//! on `ow/read`. For a tool call each is a tool result marked as an error holding the text and
//! nothing else; for a resource read, a JSON-RPC error `-32000` with the text as its message.

use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum S {
    Asking,
    NotNow,
    Reading,
    Missing,
    Unreadable,
    NameAWorld,
    NodeEnded,
    Deadline,
    Disconnected,
    Stopped,
    NotRunning,
    Starting,
    Lost,
    NotOurs,
    TooLarge,
    /// Bundle job §8.3: a bridge of an older version than the service it found (made by the bridge).
    Updated,
}

impl S {
    pub fn code(self) -> &'static str {
        match self {
            S::Asking => "asking",
            S::NotNow => "not_now",
            S::Reading => "reading",
            S::Missing => "missing",
            S::Unreadable => "unreadable",
            S::NameAWorld => "name_a_world",
            S::NodeEnded => "node_ended",
            S::Deadline => "deadline",
            S::Disconnected => "disconnected",
            S::Stopped => "stopped",
            S::NotRunning => "not_running",
            S::Starting => "starting",
            S::Lost => "lost",
            S::NotOurs => "not_ours",
            S::TooLarge => "too_large",
            S::Updated => "updated",
        }
    }

    /// The text. `shown` is the AI app's shown name, `world` the world's name, where the sentence has them.
    pub fn text(self, shown: &str, world: &str) -> String {
        match self {
            S::Asking => format!("OnlyWorlds is asking the person at this computer whether {shown} may read {world}. Nothing was read. Ask them to answer the question OnlyWorlds is showing, then try again."),
            S::NotNow => format!("The person answered Not now: {shown} may not read {world} in this session. Nothing was read."),
            S::Reading => format!("OnlyWorlds is still reading the folder of {world}. Nothing was read. Try again in a moment."),
            S::Missing => format!("The folder of {world} is not there right now, so nothing was read."),
            S::Unreadable => format!("The folder of {world} cannot be read as a world right now, so nothing was read."),
            S::NameAWorld => "OnlyWorlds holds more than one world on this computer, and not all of them can be read right now. A tool call can name the world to read as world (list_worlds shows the ones that can be read); an address cannot. Nothing was read.".into(),
            S::NodeEnded => "OnlyWorlds could not finish this read. Nothing was returned. Try again.".into(),
            S::Deadline => "OnlyWorlds did not finish this read in time. Nothing was returned. Try again in a moment.".into(),
            S::Disconnected => format!("The person disconnected {shown} from OnlyWorlds during this read. Nothing was returned."),
            S::Stopped => "OnlyWorlds is stopped on this computer, so nothing was read. The person can start it again from the OnlyWorlds icon near the clock.".into(),
            S::NotRunning => "OnlyWorlds is not running on this computer, so nothing was read. The person can open OnlyWorlds to start it.".into(),
            S::Starting => "OnlyWorlds is still starting on this computer. Nothing was read. Try again in a moment.".into(),
            S::Lost => "OnlyWorlds stopped answering during this read. Nothing was returned. Try again.".into(),
            S::NotOurs => "Another program is in the place of OnlyWorlds on this computer, so nothing was read.".into(),
            S::TooLarge => "This request is too large for OnlyWorlds on this computer. Nothing was read.".into(),
            S::Updated => "OnlyWorlds was updated on this computer, so nothing was read. The person can close this AI app and open it again to use the new version.".into(),
        }
    }
}

/// A tool result marked as an error, holding the text and nothing else.
pub fn tool_error(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

/// The JSON-RPC error for a resource read: `-32000`, the text as its message, `data.code` its name.
pub fn read_error(s: S, text: &str) -> Value {
    json!({ "code": -32000, "message": text, "data": { "code": s.code() } })
}

/// The sentence for a lone surrogate (§2c).
pub fn surrogate(what: &str) -> String {
    format!("Could not pass on {what}: it holds half of a character (an unpaired surrogate). Remove it and send again.")
}
