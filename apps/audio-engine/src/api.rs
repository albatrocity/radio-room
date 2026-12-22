//! Localhost control API. Every call needs the launch token.

use crate::hal::list_devices;
use crate::host::HostStatus;
use crate::mixer::{SharedMeters, MAX_STRIPS};
use crate::recorder::{Recorder, RecordingRequest, RecordingStatus};
use crate::settings::{Controls, StripSettings};
use arc_swap::ArcSwap;
use axum::extract::{Path, Request, State};
use axum::http::{header::AUTHORIZATION, HeaderMap, StatusCode};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Clone)]
pub struct ApiState {
    pub token: Arc<str>,
    pub controls: Arc<Controls>,
    pub meters: Arc<SharedMeters>,
    pub host: Arc<ArcSwap<HostStatus>>,
    pub recorder: Arc<Recorder>,
}

pub fn router(state: ApiState) -> Router {
    Router::new()
        .route("/api/status", get(get_status))
        .route("/api/devices", get(get_devices))
        .route("/api/meters", get(get_meters))
        .route("/api/config", put(put_config))
        .route("/api/strips/{id}", put(put_strip))
        .route(
            "/api/recording",
            post(start_recording).delete(stop_recording),
        )
        // Covers every path, so a new route cannot be added without the check.
        .layer(from_fn_with_state(state.clone(), require_token))
        .with_state(state)
}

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
    strips: Vec<StripBody>,
    io_cycles: u32,
    meters: MeterBody,
    recording: RecordingStatus,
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
struct MeterBody {
    programme_db: f32,
    voice_db: f32,
    mix_db: f32,
    air_db: f32,
    gain_reduction_db: f32,
    strips: Vec<f32>,
}

fn meters(meters: &SharedMeters) -> MeterBody {
    let m = meters.snapshot();
    MeterBody {
        programme_db: m.programme_db,
        voice_db: m.voice_db,
        mix_db: m.mix_db,
        air_db: m.air_db,
        gain_reduction_db: m.gain_reduction_db,
        strips: m.strip_db.to_vec(),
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
        monitor: settings.monitor,
        mic: settings.mic,
        programme_gain: settings.programme_gain,
        io_cycles: state
            .meters
            .io_cycles
            .load(std::sync::atomic::Ordering::Relaxed),
        meters: meters(&state.meters),
        recording: state.recorder.status(),
        host,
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
}

async fn put_config(
    State(state): State<ApiState>,
    Json(change): Json<ConfigChange>,
) -> Json<StatusBody> {
    state.controls.update(|s| {
        set(&mut s.monitor, change.monitor);
        set(&mut s.mic, change.mic);
        set(&mut s.programme_gain, change.programme_gain);
    });
    Json(status(&state))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StripChange {
    input: Option<u32>,
    gain: Option<f32>,
    mute: Option<bool>,
    mix_into_air: Option<bool>,
    duck_audio: Option<bool>,
    in_monitor: Option<bool>,
}

async fn put_strip(
    State(state): State<ApiState>,
    Path(id): Path<usize>,
    Json(change): Json<StripChange>,
) -> Response {
    if id >= MAX_STRIPS {
        return error(StatusCode::NOT_FOUND, "unknown strip");
    }
    state.controls.update(|s| {
        let strip = &mut s.strips[id];
        set(&mut strip.input, change.input);
        set(&mut strip.gain, change.gain);
        set(&mut strip.mute, change.mute);
        set(&mut strip.mix_into_air, change.mix_into_air);
        set(&mut strip.duck_audio, change.duck_audio);
        set(&mut strip.in_monitor, change.in_monitor);
    });
    Json(status(&state)).into_response()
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
