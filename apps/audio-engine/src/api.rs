//! Localhost control API. Every call needs the launch token.

use crate::board::{BoardState, NewTile, SetChange, TileChange};
use crate::broadcast::{BroadcastRequest, BroadcastStatus, Broadcaster, Refusal, State as OnAir};
use crate::clips::{ClipState, Clips, PlayRequest, PlayState, PLAYERS};
use crate::hal::list_devices;
use crate::host::HostStatus;
use crate::mixer::{SharedMeters, MAX_STRIPS};
use crate::recorder::{Recorder, RecordingRequest, RecordingStatus};
use crate::remote::{Remote, RemoteState};
use crate::settings::{Controls, Ducking, Loudness, Settings, StripSettings};
use arc_swap::ArcSwap;
use axum::extract::{Path, Request, State};
use axum::http::{header::AUTHORIZATION, HeaderMap, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

#[derive(Clone)]
pub struct ApiState {
    pub token: Arc<str>,
    pub controls: Arc<Controls>,
    pub clips: Arc<Clips>,
    pub meters: Arc<SharedMeters>,
    pub host: Arc<ArcSwap<HostStatus>>,
    pub recorder: Arc<Recorder>,
    pub broadcaster: Arc<Broadcaster>,
    pub remote: Arc<Remote>,
}

pub fn router(state: ApiState) -> Router {
    Router::new()
        .route("/api/status", get(get_status))
        .route("/api/devices", get(get_devices))
        .route("/api/meters", get(get_meters))
        .route("/api/config", put(put_config))
        .route("/api/ducking", put(put_ducking))
        .route("/api/loudness", put(put_loudness))
        .route("/api/strips/{id}", put(put_strip))
        .route("/api/clips/{player}", get(get_clip).post(play_clip))
        .route("/api/clips/{player}/{action}", post(move_clip))
        .route("/api/soundboard", get(get_board))
        .route("/api/soundboard/cells", put(arrange_tiles))
        .route("/api/soundboard/sets", post(add_set))
        .route(
            "/api/soundboard/sets/{id}",
            put(change_set).delete(remove_set),
        )
        .route("/api/soundboard/remote", put(put_remote))
        .route("/api/soundboard/playing", delete(stop_tiles))
        .route("/api/soundboard/tiles", post(add_tile))
        .route(
            "/api/soundboard/tiles/{file}",
            put(change_tile).delete(remove_tile),
        )
        .route("/api/soundboard/tiles/{file}/{action}", post(fire_tile))
        .route(
            "/api/recording",
            post(start_recording).delete(stop_recording),
        )
        .route(
            "/api/broadcast",
            post(start_broadcast).delete(stop_broadcast),
        )
        .route("/api/broadcast/check", post(check_broadcast))
        // Covers every path, so a new route cannot be added without the check.
        .layer(from_fn_with_state(state.clone(), require_token))
        .with_state(state)
}

/// The soundboard's strip, among the clip players.
const BOARD: &str = "soundboard";

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({ "error": message }))).into_response()
}

fn authorized(token: &str, headers: &HeaderMap) -> bool {
    let given = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    let differences = given
        .bytes()
        .zip(token.bytes())
        .fold(0u8, |acc, (a, b)| acc | (a ^ b));
    given.len() == token.len() && differences == 0
}

async fn require_token(State(state): State<ApiState>, request: Request, next: Next) -> Response {
    if authorized(&state.token, request.headers()) {
        next.run(request).await
    } else {
        error(StatusCode::UNAUTHORIZED, "missing or wrong engine token")
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusBody {
    #[serde(flatten)]
    host: HostStatus,
    /// What was chosen, which may be missing right now. Empty means the Mac's default.
    monitor: String,
    mic: String,
    programme_gain: f32,
    programme_mute: bool,
    ducking: Ducking,
    loudness: Loudness,
    buffer_frames: u32,
    desk: bool,
    desk_interface: String,
    desk_output: u32,
    desk_return: u32,
    send: String,
    strips: Vec<StripBody>,
    clips: BTreeMap<&'static str, ClipBody>,
    io_cycles: u32,
    meters: MeterBody,
    recording: RecordingStatus,
    broadcast: BroadcastStatus,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StripBody {
    #[serde(flatten)]
    settings: StripSettings,
    /// The input exists on the mic that is open. A strip with an input and no signal path is a fault.
    present: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipBody {
    gain: f32,
    mute: bool,
    mix_into_air: bool,
    duck_audio: bool,
    in_monitor: bool,
    #[serde(flatten)]
    playing: ClipState,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MeterBody {
    programme_db: f32,
    voice_db: f32,
    mix_db: f32,
    air_db: f32,
    gain_reduction_db: f32,
    /// How far the limiter turns air down.
    limited_db: f32,
    /// Over the last 3 seconds.
    air_lufs: f32,
    strips: Vec<f32>,
    clips: BTreeMap<&'static str, f32>,
}

fn meters(meters: &SharedMeters) -> MeterBody {
    let m = meters.snapshot();
    MeterBody {
        programme_db: m.programme_db,
        voice_db: m.voice_db,
        mix_db: m.mix_db,
        air_db: m.air_db,
        gain_reduction_db: m.gain_reduction_db,
        limited_db: m.limited_db,
        air_lufs: m.air_lufs,
        strips: m.strip_db.to_vec(),
        clips: PLAYERS
            .into_iter()
            .zip(m.clip_db)
            // Two sources, for tiles that duck the music and tiles that do not.
            .chain([(
                BOARD,
                m.clip_db[PLAYERS.len()..]
                    .iter()
                    .fold(-120.0, |a: f32, b| a.max(*b)),
            )])
            .collect(),
    }
}

fn status(state: &ApiState) -> StatusBody {
    let settings = state.controls.settings();
    let host = HostStatus::clone(&state.host.load());
    StatusBody {
        strips: settings
            .strips
            .into_iter()
            .map(|strip| StripBody {
                present: (1..=host.mic_channels).contains(&(strip.input as usize)),
                settings: strip,
            })
            .collect(),
        clips: PLAYERS
            .into_iter()
            .zip(settings.clips)
            .enumerate()
            .map(|(i, (name, strip))| (name, strip, state.clips.state(i)))
            .chain([(BOARD, settings.board, board_playing(state))])
            .map(|(name, strip, playing)| {
                let body = ClipBody {
                    gain: strip.gain,
                    mute: strip.mute,
                    mix_into_air: strip.mix_into_air,
                    duck_audio: strip.duck_audio,
                    in_monitor: strip.in_monitor,
                    playing,
                };
                (name, body)
            })
            .collect(),
        monitor: settings.monitor,
        mic: settings.mic,
        programme_gain: settings.programme_gain,
        programme_mute: settings.programme_mute,
        ducking: settings.ducking,
        loudness: settings.loudness,
        buffer_frames: settings.buffer_frames,
        desk: settings.desk,
        desk_interface: settings.desk_interface,
        desk_output: settings.desk_output,
        desk_return: settings.desk_return,
        send: settings.send,
        io_cycles: state
            .meters
            .io_cycles
            .load(std::sync::atomic::Ordering::Relaxed),
        meters: meters(&state.meters),
        recording: state.recorder.status(),
        broadcast: state.broadcaster.status(),
        host,
    }
}

fn board_playing(state: &ApiState) -> ClipState {
    ClipState {
        state: if state.clips.board.playing() {
            PlayState::Playing
        } else {
            PlayState::Stopped
        },
        ..ClipState::default()
    }
}

async fn get_status(State(state): State<ApiState>) -> Json<StatusBody> {
    Json(status(&state))
}

async fn get_meters(State(state): State<ApiState>) -> Json<MeterBody> {
    Json(meters(&state.meters))
}

async fn get_devices() -> Json<serde_json::Value> {
    let devices: Vec<_> = list_devices()
        .into_iter()
        .map(|d| {
            serde_json::json!({
                "inputChannels": d.mic_channels(),
                "outputChannels": d.output_channels,
                "name": d.name,
                "uid": d.uid,
            })
        })
        .collect();
    Json(serde_json::json!({ "devices": devices }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConfigChange {
    monitor: Option<String>,
    mic: Option<String>,
    programme_gain: Option<f32>,
    programme_mute: Option<bool>,
    buffer_frames: Option<u32>,
    desk: Option<bool>,
    desk_interface: Option<String>,
    desk_output: Option<u32>,
    desk_return: Option<u32>,
    send: Option<String>,
}

/// Answers with the new status, or 409 and the reason.
fn update(state: &ApiState, change: impl FnOnce(&mut Settings)) -> Response {
    let busy = state.broadcaster.status().state != OnAir::Off || state.recorder.status().active;
    match state.controls.update(busy, change) {
        Ok(()) => Json(status(state)).into_response(),
        Err(why) => error(StatusCode::CONFLICT, &why),
    }
}

async fn put_config(State(state): State<ApiState>, Json(change): Json<ConfigChange>) -> Response {
    update(&state, |s| {
        set(&mut s.monitor, change.monitor);
        set(&mut s.mic, change.mic);
        set(&mut s.programme_gain, change.programme_gain);
        set(&mut s.programme_mute, change.programme_mute);
        set(&mut s.buffer_frames, change.buffer_frames);
        set(&mut s.desk, change.desk);
        set(&mut s.desk_interface, change.desk_interface);
        set(&mut s.desk_output, change.desk_output);
        set(&mut s.desk_return, change.desk_return);
        set(&mut s.send, change.send);
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DuckingChange {
    /// Back to the defaults first.
    #[serde(default)]
    reset: bool,
    enabled: Option<bool>,
    threshold_db: Option<f32>,
    max_reduction_db: Option<f32>,
    release_ms: Option<f32>,
    attack_ms: Option<f32>,
    ratio: Option<f32>,
    knee_db: Option<f32>,
    low_cut_hz: Option<f32>,
}

async fn put_ducking(State(state): State<ApiState>, Json(change): Json<DuckingChange>) -> Response {
    update(&state, |s| {
        let ducking = &mut s.ducking;
        if change.reset {
            *ducking = Ducking::default();
        }
        set(&mut ducking.enabled, change.enabled);
        set(&mut ducking.threshold_db, change.threshold_db);
        set(&mut ducking.max_reduction_db, change.max_reduction_db);
        set(&mut ducking.release_ms, change.release_ms);
        set(&mut ducking.attack_ms, change.attack_ms);
        set(&mut ducking.ratio, change.ratio);
        set(&mut ducking.knee_db, change.knee_db);
        set(&mut ducking.low_cut_hz, change.low_cut_hz);
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LoudnessChange {
    maximize: Option<bool>,
    threshold_db: Option<f32>,
    ceiling_db: Option<f32>,
}

async fn put_loudness(
    State(state): State<ApiState>,
    Json(change): Json<LoudnessChange>,
) -> Response {
    update(&state, |s| {
        set(&mut s.loudness.maximize, change.maximize);
        set(&mut s.loudness.threshold_db, change.threshold_db);
        set(&mut s.loudness.ceiling_db, change.ceiling_db);
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StripChange {
    /// Only mics have one.
    name: Option<String>,
    input: Option<u32>,
    gain: Option<f32>,
    mute: Option<bool>,
    mix_into_air: Option<bool>,
    duck_audio: Option<bool>,
    in_monitor: Option<bool>,
}

async fn put_strip(
    State(state): State<ApiState>,
    Path(id): Path<String>,
    Json(change): Json<StripChange>,
) -> Response {
    let clip = player(&id);
    let mic = id.parse::<usize>().ok().filter(|id| *id < MAX_STRIPS);
    let board = id == BOARD;
    if clip.is_none() && mic.is_none() && !board {
        return error(StatusCode::NOT_FOUND, "unknown strip");
    }
    update(&state, |s| {
        let strip = match (mic, clip) {
            (Some(id), _) => &mut s.strips[id],
            (None, Some(id)) => &mut s.clips[id],
            (None, None) => &mut s.board,
        };
        if mic.is_some() {
            set(&mut strip.input, change.input);
            set(&mut strip.name, change.name);
        }
        set(&mut strip.gain, change.gain);
        set(&mut strip.mute, change.mute);
        set(&mut strip.mix_into_air, change.mix_into_air);
        set(&mut strip.duck_audio, change.duck_audio);
        set(&mut strip.in_monitor, change.in_monitor);
    })
}

fn player(name: &str) -> Option<usize> {
    PLAYERS.iter().position(|p| *p == name)
}

#[derive(Serialize)]
struct ClipAnswer {
    /// False while no audio device is running, when a clip would be refused.
    ready: bool,
    #[serde(flatten)]
    playing: ClipState,
}

async fn get_clip(State(state): State<ApiState>, Path(name): Path<String>) -> Response {
    match player(&name) {
        Some(player) => Json(ClipAnswer {
            ready: state.host.load().running,
            playing: state.clips.state(player),
        })
        .into_response(),
        None => error(StatusCode::NOT_FOUND, "unknown player"),
    }
}

/// Refused while no audio device is running. A theme that could not move would hold the room's music.
async fn play_clip(
    State(state): State<ApiState>,
    Path(name): Path<String>,
    Json(request): Json<PlayRequest>,
) -> Response {
    let Some(player) = player(&name) else {
        return error(StatusCode::NOT_FOUND, "unknown player");
    };
    if !state.host.load().running {
        return error(StatusCode::CONFLICT, "The mixer has no audio device");
    }
    match state.clips.play(player, request) {
        Ok(()) => Json(state.clips.state(player)).into_response(),
        Err(why) => error(StatusCode::CONFLICT, &why),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Seek {
    position_ms: u64,
}

async fn move_clip(
    State(state): State<ApiState>,
    Path((name, action)): Path<(String, String)>,
    seek: Option<Json<Seek>>,
) -> Response {
    let Some(player) = player(&name) else {
        return error(StatusCode::NOT_FOUND, "unknown player");
    };
    match (action.as_str(), seek) {
        ("pause", _) => state.clips.pause(player),
        ("resume", _) => state.clips.resume(player),
        ("stop", _) => state.clips.stop(player),
        ("seek", Some(Json(to))) => state.clips.seek(player, to.position_ms),
        ("seek", None) => return error(StatusCode::BAD_REQUEST, "positionMs is required"),
        _ => return error(StatusCode::NOT_FOUND, "unknown action"),
    }
    Json(state.clips.state(player)).into_response()
}

#[derive(Serialize)]
struct BoardBody {
    #[serde(flatten)]
    board: BoardState,
    remote: RemoteState,
}

async fn get_board(State(state): State<ApiState>) -> Json<BoardBody> {
    Json(BoardBody {
        board: state.clips.board.state(),
        remote: state.remote.state(),
    })
}

#[derive(Deserialize)]
struct RemoteChange {
    on: bool,
}

async fn put_remote(state: State<ApiState>, Json(change): Json<RemoteChange>) -> Response {
    // Allowed on air, because it changes nothing that listeners hear.
    if let Err(why) = state.controls.update(false, |s| s.board_remote = change.on) {
        return error(StatusCode::CONFLICT, &why);
    }
    state.remote.set(change.on);
    get_board(state).await.into_response()
}

async fn board(state: ApiState, done: Result<(), String>) -> Response {
    match done {
        Ok(()) => get_board(State(state)).await.into_response(),
        Err(why) => error(StatusCode::CONFLICT, &why),
    }
}

async fn add_tile(State(state): State<ApiState>, Json(new): Json<NewTile>) -> Response {
    let done = state.clips.board.add(new);
    board(state, done).await
}

#[derive(Deserialize)]
struct NewSet {
    name: String,
}

async fn add_set(State(state): State<ApiState>, Json(new): Json<NewSet>) -> Response {
    let done = state.clips.board.add_set(&new.name);
    board(state, done).await
}

async fn change_set(
    State(state): State<ApiState>,
    Path(id): Path<u32>,
    Json(change): Json<SetChange>,
) -> Response {
    let done = state.clips.board.change_set(id, change);
    board(state, done).await
}

async fn remove_set(State(state): State<ApiState>, Path(id): Path<u32>) -> Response {
    let done = state.clips.board.remove_set(id);
    board(state, done).await
}

async fn change_tile(
    State(state): State<ApiState>,
    Path(file): Path<String>,
    Json(change): Json<TileChange>,
) -> Response {
    let done = state.clips.board.change(&file, change);
    board(state, done).await
}

/// The new square of each tile that moves, by file.
async fn arrange_tiles(
    State(state): State<ApiState>,
    Json(cells): Json<HashMap<String, usize>>,
) -> Response {
    let done = state.clips.board.arrange(&cells);
    board(state, done).await
}

async fn remove_tile(State(state): State<ApiState>, Path(file): Path<String>) -> Response {
    let done = state.clips.board.remove(&file);
    board(state, done).await
}

async fn fire_tile(
    State(state): State<ApiState>,
    Path((file, action)): Path<(String, String)>,
) -> Response {
    let tiles = &state.clips.board;
    match action.as_str() {
        "press" if !state.host.load().running => {
            error(StatusCode::CONFLICT, "The mixer has no audio device")
        }
        "press" => {
            let done = tiles.press(&file);
            board(state, done).await
        }
        "stop" => {
            let done = tiles.stop(&file);
            board(state, done).await
        }
        _ => error(StatusCode::NOT_FOUND, "unknown action"),
    }
}

async fn stop_tiles(state: State<ApiState>) -> Json<BoardBody> {
    state.clips.board.stop_all();
    get_board(state).await
}

async fn start_recording(
    State(state): State<ApiState>,
    Json(request): Json<RecordingRequest>,
) -> Response {
    match state.recorder.record(request).await {
        Ok(()) => Json(status(&state)).into_response(),
        Err(why) => error(StatusCode::CONFLICT, &why),
    }
}

/// Answers once the file is complete.
async fn stop_recording(State(state): State<ApiState>) -> Json<StatusBody> {
    state.recorder.stop().await;
    Json(status(&state))
}

/// Answers once the station has accepted the login. `canForce` means someone may already be on air, and
/// the co-host has to say that they want to try anyway.
async fn start_broadcast(
    State(state): State<ApiState>,
    Json(request): Json<BroadcastRequest>,
) -> Response {
    let broadcaster = state.broadcaster.clone();
    match tokio::task::spawn_blocking(move || broadcaster.go_live(request)).await {
        Ok(Ok(())) => Json(status(&state)).into_response(),
        Ok(Err(refusal)) => refused(refusal),
        Err(e) => error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

/// Tries the login without going on air.
async fn check_broadcast(
    State(state): State<ApiState>,
    Json(request): Json<BroadcastRequest>,
) -> Response {
    let broadcaster = state.broadcaster.clone();
    match tokio::task::spawn_blocking(move || broadcaster.check(request)).await {
        Ok(Ok(())) => Json(status(&state)).into_response(),
        Ok(Err(refusal)) => refused(refusal),
        Err(e) => error(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    }
}

fn refused(refusal: Refusal) -> Response {
    let body = serde_json::json!({ "error": refusal.why, "canForce": refusal.can_force });
    (StatusCode::CONFLICT, Json(body)).into_response()
}

async fn stop_broadcast(State(state): State<ApiState>) -> Json<StatusBody> {
    let broadcaster = state.broadcaster.clone();
    let _ = tokio::task::spawn_blocking(move || broadcaster.stop()).await;
    Json(status(&state))
}

fn set<T>(to: &mut T, from: Option<T>) {
    if let Some(value) = from {
        *to = value;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_exact_token_is_accepted() {
        let with = |value: &str| {
            let mut headers = HeaderMap::new();
            headers.insert(AUTHORIZATION, value.parse().unwrap());
            authorized("secret", &headers)
        };
        assert!(with("Bearer secret"));
        for wrong in ["Bearer secre", "Bearer secret2", "Bearer ", "secret"] {
            assert!(!with(wrong), "{wrong}");
        }
        assert!(!authorized("secret", &HeaderMap::new()));
    }
}
