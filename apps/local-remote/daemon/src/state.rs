use crate::bridge_supervisor::{BridgeSupervisor, BridgeSupervisorSnapshot};
use crate::config::Config;
use crate::ducking::DuckingSupervisor;
use crate::farrago::{FarragoBoard, FarragoBoardSnapshot};
use rosc::OscType;
use std::sync::{Arc, RwLock};
use tokio::sync::{broadcast, Notify};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingSnapshot {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub last_updated_at_ms: Option<u128>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct StatusSnapshot {
    pub last_farrago_ping_at_ms: Option<u128>,
    /// Last OSC message received from Farrago. A ping only proves that a datagram was sent.
    pub last_farrago_message_at_ms: Option<u128>,
    pub now_playing: NowPlayingSnapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bridge: Option<BridgeSupervisorSnapshot>,
}

pub struct AppState {
    pub config: RwLock<Config>,
    pub last_farrago_ping_at_ms: RwLock<Option<u128>>,
    pub last_farrago_message_at_ms: RwLock<Option<u128>>,
    pub farrago_board: RwLock<FarragoBoard>,
    pub reconnect: Notify,
    /// Wake bridge supervisor after config changes (enable/disable/paths).
    pub bridge_apply: Notify,
    pub bridge_supervisor: Arc<BridgeSupervisor>,
    /// Wake ducking supervisor after config changes.
    pub ducking_apply: Notify,
    pub ducking_supervisor: Arc<DuckingSupervisor>,
    /// Fires whenever the Farrago board state changes. WebSocket clients subscribe to this.
    pub board_changed: broadcast::Sender<()>,
    /// Wakes the play-state monitor when a tile play command is sent.
    pub play_started: Notify,
    // Now Playing state
    pub now_playing_title: RwLock<Option<String>>,
    pub now_playing_artist: RwLock<Option<String>>,
    pub now_playing_album: RwLock<Option<String>>,
    pub now_playing_updated_at_ms: RwLock<Option<u128>>,
}

impl AppState {
    pub fn new(cfg: Config) -> Self {
        let (board_tx, _) = broadcast::channel(64);
        Self {
            config: RwLock::new(cfg),
            last_farrago_ping_at_ms: RwLock::new(None),
            last_farrago_message_at_ms: RwLock::new(None),
            farrago_board: RwLock::new(FarragoBoard::default()),
            reconnect: Notify::new(),
            bridge_apply: Notify::new(),
            bridge_supervisor: BridgeSupervisor::new(),
            ducking_apply: Notify::new(),
            ducking_supervisor: DuckingSupervisor::new(),
            board_changed: board_tx,
            play_started: Notify::new(),
            now_playing_title: RwLock::new(None),
            now_playing_artist: RwLock::new(None),
            now_playing_album: RwLock::new(None),
            now_playing_updated_at_ms: RwLock::new(None),
        }
    }

    pub fn snapshot(&self) -> StatusSnapshot {
        StatusSnapshot {
            last_farrago_ping_at_ms: self
                .last_farrago_ping_at_ms
                .read()
                .ok()
                .and_then(|g| *g),
            last_farrago_message_at_ms: self
                .last_farrago_message_at_ms
                .read()
                .ok()
                .and_then(|g| *g),
            now_playing: NowPlayingSnapshot {
                title: self.now_playing_title.read().ok().and_then(|g| g.clone()),
                artist: self.now_playing_artist.read().ok().and_then(|g| g.clone()),
                album: self.now_playing_album.read().ok().and_then(|g| g.clone()),
                last_updated_at_ms: self.now_playing_updated_at_ms.read().ok().and_then(|g| *g),
            },
            bridge: None,
        }
    }

    pub async fn snapshot_with_bridge(&self) -> StatusSnapshot {
        let mut snap = self.snapshot();
        let Some(cfg) = self.config.read().ok().map(|c| c.clone()) else {
            return snap;
        };
        snap.bridge = Some(self.bridge_supervisor.snapshot(&cfg).await);
        snap
    }

    /// Apply one OSC message to the Farrago board model and notify WS clients.
    pub fn apply_farrago_osc(&self, addr: &str, args: &[OscType]) {
        if let Ok(mut w) = self.farrago_board.write() {
            w.apply_message(addr, args);
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        if let Ok(mut w) = self.last_farrago_message_at_ms.write() {
            *w = Some(now);
        }
        let _ = self.board_changed.send(());
    }

    pub fn farrago_snapshot(&self) -> FarragoBoardSnapshot {
        self.farrago_board
            .read()
            .ok()
            .map(|g| g.snapshot())
            .unwrap_or_default()
    }

    pub fn has_any_playing(&self) -> bool {
        self.farrago_board
            .read()
            .ok()
            .map(|b| b.has_any_playing())
            .unwrap_or(false)
    }

    pub fn record_now_playing(&self, title: Option<String>, artist: Option<String>, album: Option<String>) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        if let Ok(mut w) = self.now_playing_title.write() { *w = title; }
        if let Ok(mut w) = self.now_playing_artist.write() { *w = artist; }
        if let Ok(mut w) = self.now_playing_album.write() { *w = album; }
        if let Ok(mut w) = self.now_playing_updated_at_ms.write() { *w = Some(now); }
    }

    pub fn record_farrago_ping(&self) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        if let Ok(mut w) = self.last_farrago_ping_at_ms.write() {
            *w = Some(now);
        }
    }
}

pub type SharedState = Arc<AppState>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_received_message_counts_as_hearing_from_farrago() {
        let state = AppState::new(Config::default());
        state.record_farrago_ping();
        assert!(state.snapshot().last_farrago_message_at_ms.is_none());
        state.apply_farrago_osc("/set/0/tile/0/0/title", &[]);
        assert!(state.snapshot().last_farrago_message_at_ms.is_some());
    }
}
