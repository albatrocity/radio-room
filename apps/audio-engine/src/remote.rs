//! The soundboard for phones and other computers on the network, off until the co-host turns it on.
//!
//! Anyone who can reach the port can play tiles, as with the soundboard page of `local-remote`. Nothing
//! else is served here: changing tiles and the rest of the mixer need the token, on this Mac.

use crate::api::ApiState;
use crate::board::{Mode, Set};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::watch;
use tokio::time::timeout;
use tracing::{info, warn};

const PAGE: &str = include_str!("../ui/soundboard.html");
const MAX_DEVICES: usize = 32;
/// How soon a tile that starts elsewhere shows up.
const LOOK: Duration = Duration::from_millis(50);
const PING: Duration = Duration::from_secs(1);
/// A device this quiet has left the network. A tile it was holding must not play on.
const GONE: Duration = Duration::from_secs(4);

pub struct Remote {
    listen: SocketAddr,
    on: watch::Sender<bool>,
    problem: Mutex<Option<String>>,
    devices: AtomicUsize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteState {
    pub on: bool,
    pub port: u16,
    /// How many have the page open.
    pub devices: usize,
    /// Why it cannot be reached.
    pub problem: Option<String>,
}

impl Remote {
    pub fn new(listen: SocketAddr, on: bool) -> Self {
        Self {
            listen,
            on: watch::Sender::new(on),
            problem: Mutex::default(),
            devices: AtomicUsize::new(0),
        }
    }

    pub fn set(&self, on: bool) {
        self.on.send_replace(on);
    }

    pub fn state(&self) -> RemoteState {
        let on = *self.on.borrow();
        RemoteState {
            on,
            port: self.listen.port(),
            devices: self.devices.load(Ordering::Relaxed),
            problem: self.problem.lock().unwrap().clone().filter(|_| on),
        }
    }
}

/// Serves the page whenever it is turned on, until the engine quits.
pub async fn serve(state: ApiState) {
    let remote = state.remote.clone();
    let mut on = remote.on.subscribe();
    while on.wait_for(|on| *on).await.is_ok() {
        match tokio::net::TcpListener::bind(remote.listen).await {
            Ok(listener) => {
                *remote.problem.lock().unwrap() = None;
                info!(addr = %remote.listen, "remote soundboard on");
                tokio::select! {
                    served = axum::serve(listener, router(state.clone())) => {
                        if let Err(e) = served { warn!("remote soundboard: {e}"); }
                    }
                    _ = on.wait_for(|on| !on) => info!("remote soundboard off"),
                }
            }
            Err(e) => {
                let why = format!("Port {} cannot be used: {e}", remote.listen.port());
                if remote.problem.lock().unwrap().replace(why.clone()).as_ref() != Some(&why) {
                    warn!("remote soundboard: {why}");
                }
                let _ = timeout(Duration::from_secs(3), on.wait_for(|on| !on)).await;
            }
        }
    }
}

fn router(state: ApiState) -> Router {
    Router::new()
        .route("/", get(page))
        .route("/soundboard", get(page))
        .route("/api/soundboard/ws", get(connect))
        .with_state(state)
}

async fn page() -> Response {
    let headers = [
        (header::CACHE_CONTROL, "no-store"),
        (header::CONTENT_SECURITY_POLICY, "frame-ancestors 'none'"),
    ];
    (headers, Html(PAGE)).into_response()
}

/// Browsers let any website connect to any address and say which site it was. Only this page may, under a
/// name that no website can have.
fn is_own_page(headers: &HeaderMap) -> bool {
    let text = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let Some(host) = text(header::HOST) else {
        return false;
    };
    let Some(name) = host.parse::<Uri>().ok().and_then(|uri| {
        let name = uri.host()?;
        Some(name.trim_end_matches('.').to_ascii_lowercase())
    }) else {
        return false;
    };
    let is_local = name.parse::<IpAddr>().is_ok()
        || !name.contains('.')
        || [".local", ".lan", ".home.arpa", ".internal"]
            .iter()
            .any(|end| name.ends_with(end));
    is_local && text(header::ORIGIN).is_none_or(|origin| origin == format!("http://{host}"))
}

async fn connect(
    State(state): State<ApiState>,
    headers: HeaderMap,
    socket: WebSocketUpgrade,
) -> Response {
    // A browser can keep a connection from before it was turned off.
    if !is_own_page(&headers) || !*state.remote.on.borrow() {
        return StatusCode::FORBIDDEN.into_response();
    }
    socket
        .max_message_size(4096)
        .on_upgrade(|socket| async move {
            if state.remote.devices.fetch_add(1, Ordering::Relaxed) < MAX_DEVICES {
                let mut held = HashSet::new();
                follow(socket, &state, &mut held).await;
                for file in held {
                    let _ = state.clips.board.stop(&file);
                }
            }
            state.remote.devices.fetch_sub(1, Ordering::Relaxed);
        })
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Command {
    Press(String),
    /// Lets go of a held tile, or stops any other.
    Stop(String),
    StopAll,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    /// False while no audio device is running, when a press would be refused.
    ready: bool,
    sets: Vec<Set>,
    tiles: Vec<TileView>,
}

/// Without where the files are, which is nobody else's business.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TileView {
    file: String,
    name: String,
    color: String,
    emoji: String,
    set: u32,
    cell: usize,
    mode: Mode,
    playing: bool,
    problem: Option<String>,
}

fn view(state: &ApiState) -> String {
    let board = state.clips.board.state();
    let tiles = board.tiles.into_iter().map(|tile| {
        let settings = tile.settings;
        TileView {
            file: settings.file,
            name: settings.name,
            color: settings.color,
            emoji: settings.emoji,
            set: settings.set,
            cell: settings.cell.unwrap_or(0),
            mode: settings.mode,
            playing: tile.playing,
            problem: tile.problem,
        }
    });
    let view = View {
        ready: state.host.load().running,
        sets: board.sets,
        tiles: tiles.collect(),
    };
    serde_json::to_string(&view).unwrap_or_default()
}

/// Until the device leaves or the remote is turned off. `held` is what it is still holding.
async fn follow(mut socket: WebSocket, state: &ApiState, held: &mut HashSet<String>) {
    let mut on = state.remote.on.subscribe();
    let mut look = tokio::time::interval(LOOK);
    let mut shown = String::new();
    let mut heard = Instant::now();
    let mut pinged = Instant::now();
    loop {
        let mut send = Vec::new();
        tokio::select! {
            _ = on.wait_for(|on| !on) => return,
            message = socket.recv() => {
                heard = Instant::now();
                match message {
                    Some(Ok(Message::Text(text))) => {
                        if let Err(why) = run(&text, state, held) {
                            send.push(serde_json::json!({ "error": why }).to_string().into());
                        }
                    }
                    Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                    _ => {}
                }
            }
            _ = look.tick() => {}
        }
        if heard.elapsed() > GONE {
            return;
        }
        if pinged.elapsed() > PING {
            pinged = Instant::now();
            send.push(Message::Ping(Default::default()));
        }
        let now = view(state);
        if now != shown {
            send.push(now.clone().into());
            shown = now;
        }
        for message in send {
            if !matches!(timeout(GONE, socket.send(message)).await, Ok(Ok(()))) {
                return;
            }
        }
    }
}

fn run(text: &str, state: &ApiState, held: &mut HashSet<String>) -> Result<(), String> {
    let board = &state.clips.board;
    match serde_json::from_str(text).map_err(|_| "This page is out of date. Reload it")? {
        Command::Press(_) if !state.host.load().running => {
            Err("The mixer has no audio device".into())
        }
        Command::Press(file) => {
            board.press(&file)?;
            if board.is_held(&file) {
                held.insert(file);
            }
            Ok(())
        }
        Command::Stop(file) => {
            held.remove(&file);
            board.stop(&file)
        }
        Command::StopAll => {
            board.stop_all();
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_its_own_page_may_connect() {
        let may = |host: &str, origin: Option<&str>| {
            let mut headers = HeaderMap::new();
            headers.insert(header::HOST, host.parse().unwrap());
            if let Some(origin) = origin {
                headers.insert(header::ORIGIN, origin.parse().unwrap());
            }
            is_own_page(&headers)
        };
        for host in [
            "192.168.1.20:9877",
            "dj-mac.local:9877",
            "DJ-Mac.local.:9877",
            "dj-mac:9877",
            "dj-mac.lan:9877",
            "localhost:9877",
        ] {
            assert!(may(host, Some(&format!("http://{host}"))), "{host}");
        }
        let mac = "192.168.1.20:9877";
        for site in ["https://evil.example", "null", "http://192.168.1.20:3000"] {
            assert!(!may(mac, Some(site)), "{site}");
        }
        // A website whose name has been pointed at this Mac.
        assert!(!may("evil.example:9877", Some("http://evil.example:9877")));
        assert!(!is_own_page(&HeaderMap::new()));
    }

    #[test]
    fn commands_are_read() {
        let read = |text| serde_json::from_str::<Command>(text).ok();
        assert_eq!(
            read(r#"{"press":"a.wav"}"#),
            Some(Command::Press("a.wav".into()))
        );
        assert_eq!(
            read(r#"{"stop":"a.wav"}"#),
            Some(Command::Stop("a.wav".into()))
        );
        assert_eq!(read(r#""stopAll""#), Some(Command::StopAll));
        assert_eq!(read(r#"{"remove":"a.wav"}"#), None);
    }
}
