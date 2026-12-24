mod air;
mod api;
mod board;
mod bridge;
mod broadcast;
mod clips;
mod hal;
mod host;
mod http;
mod live;
mod mixer;
mod music;
mod recorder;
mod remote;
mod send;
mod settings;
mod station;
mod tools;

use crate::api::{router, ApiState};
use crate::broadcast::Broadcaster;
use crate::clips::Clips;
use crate::host::{HostStatus, TapTargets};
use crate::mixer::{mix_offline, MixerParams, SharedMeters, ENGINE_RATE};
use crate::recorder::Recorder;
use crate::remote::Remote;
use crate::settings::Controls;
use anyhow::{bail, Context, Result};
use arc_swap::ArcSwap;
use std::env;
use std::fs;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::signal::unix::{signal, SignalKind};
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

const DEFAULT_LISTEN: &str = "127.0.0.1:18767";
const DEFAULT_BRIDGE: &str = "http://127.0.0.1:18766";
/// Every address, so other devices can reach it. Nothing listens here until the co-host turns it on.
const DEFAULT_REMOTE: &str = "0.0.0.0:9877";
const USAGE: &str = "\
audio-engine --token-file PATH [--state-file PATH] [--listen 127.0.0.1:18767] [--remote-listen 0.0.0.0:9877] [--bridge URL] [--mpv PATH] [--ffmpeg PATH]
audio-engine --offline --programme FILE --voice FILE --out FILE";

struct Args {
    listen: String,
    remote_listen: String,
    token_file: Option<String>,
    state_file: Option<PathBuf>,
    bridge: String,
    mpv: Option<PathBuf>,
    ffmpeg: Option<PathBuf>,
    offline: bool,
    programme: Option<String>,
    voice: Option<String>,
    out: Option<String>,
}

fn parse_args() -> Result<Args> {
    let mut args = Args {
        listen: DEFAULT_LISTEN.into(),
        remote_listen: DEFAULT_REMOTE.into(),
        token_file: None,
        state_file: None,
        bridge: DEFAULT_BRIDGE.into(),
        mpv: None,
        ffmpeg: None,
        offline: false,
        programme: None,
        voice: None,
        out: None,
    };
    let mut raw = env::args().skip(1);
    while let Some(flag) = raw.next() {
        let mut take = || raw.next().with_context(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--listen" => args.listen = take()?,
            "--remote-listen" => args.remote_listen = take()?,
            "--token-file" => args.token_file = Some(take()?),
            "--state-file" => args.state_file = Some(take()?.into()),
            "--bridge" => args.bridge = take()?,
            "--mpv" => args.mpv = Some(take()?.into()),
            "--ffmpeg" => args.ffmpeg = Some(take()?.into()),
            "--offline" => args.offline = true,
            "--programme" => args.programme = Some(take()?),
            "--voice" => args.voice = Some(take()?),
            "--out" => args.out = Some(take()?),
            "--help" | "-h" => {
                println!("{USAGE}");
                std::process::exit(0);
            }
            other => bail!("unknown argument {other}\n{USAGE}"),
        }
    }
    Ok(args)
}

fn read_f32_file(path: &str) -> Result<Vec<f32>> {
    let bytes = fs::read(path)?;
    if bytes.len() % 4 != 0 {
        bail!("{path} is not raw little-endian f32");
    }
    Ok(bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect())
}

fn write_stereo(path: &str, frames: &[(f32, f32)]) -> Result<()> {
    let mut bytes = Vec::with_capacity(frames.len() * 8);
    for (l, r) in frames {
        bytes.extend_from_slice(&l.to_le_bytes());
        bytes.extend_from_slice(&r.to_le_bytes());
    }
    fs::write(path, bytes)?;
    Ok(())
}

fn run_offline(args: &Args) -> Result<()> {
    let programme_path = args.programme.as_deref().context("--programme")?;
    let voice_path = args.voice.as_deref().context("--voice")?;
    let out_path = args.out.as_deref().context("--out")?;
    let prog = read_f32_file(programme_path)?;
    if prog.len() % 2 != 0 {
        bail!("programme file must be interleaved stereo");
    }
    let programme: Vec<(f32, f32)> = prog.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let voice = read_f32_file(voice_path)?;
    let (monitor, _) = mix_offline(&programme, &voice, &MixerParams::default());
    write_stereo(out_path, &monitor)?;
    info!(
        frames = monitor.len(),
        rate = ENGINE_RATE,
        "wrote offline monitor mix"
    );
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_ansi(false)
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();

    let args = parse_args()?;
    if args.offline {
        return run_offline(&args);
    }
    // Read from a file, because every program on the Mac can see another's arguments.
    let token_file = args.token_file.context("--token-file is required")?;
    let token = fs::read_to_string(&token_file)
        .with_context(|| format!("read token file {token_file}"))?
        .trim()
        .to_string();
    if token.is_empty() {
        bail!("the token file is empty");
    }
    let addr: SocketAddr = args.listen.parse().context("listen address")?;
    if !addr.ip().is_loopback() {
        bail!("the engine listens on this Mac only");
    }
    let remote_addr = args
        .remote_listen
        .parse()
        .context("remote listen address")?;
    // Before any audio starts, so a second engine cannot take the players from the first.
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("listen on {addr}"))?;
    info!(%addr, "audio engine listening");

    let marker = args
        .state_file
        .as_ref()
        .map(|file| file.with_extension("recording"));
    let tiles = args
        .state_file
        .as_ref()
        .map(|file| file.with_file_name("Soundboard"));
    let recorder = Arc::new(Recorder::start(marker)?);
    let controls = Arc::new(Controls::load(args.state_file));
    let clips = Clips::start(args.mpv, tiles)?;
    let meters = Arc::new(SharedMeters::default());
    let ffmpeg = args.ffmpeg.unwrap_or_else(|| tools::find("ffmpeg"));
    let broadcaster = Arc::new(Broadcaster::new(ffmpeg, controls.clone(), meters.clone()));
    let targets = Arc::new(ArcSwap::from_pointee(TapTargets::default()));
    let status = Arc::new(ArcSwap::from_pointee(HostStatus::default()));
    let host = host::start(
        controls.clone(),
        clips.clone(),
        recorder.clone(),
        broadcaster.clone(),
        meters.clone(),
        targets.clone(),
        status.clone(),
    )?;
    tokio::spawn(follow_bridge(args.bridge, targets, broadcaster.clone()));

    let remote = Arc::new(Remote::new(remote_addr, controls.settings().board_remote));
    let state = ApiState {
        token: token.into(),
        controls,
        clips: clips.clone(),
        meters,
        host: status,
        recorder: recorder.clone(),
        broadcaster: broadcaster.clone(),
        remote,
    };
    tokio::spawn(remote::serve(state.clone()));
    let app = router(state);
    // Open connections are dropped on the way out. Waiting for them could hold up quitting.
    tokio::select! {
        served = axum::serve(listener, app) => served?,
        stopped = asked_to_stop() => stopped?,
    }
    info!("stopping");
    clips.stop_all();
    broadcaster.stop();
    drop(host);
    // After the last audio, so the end of a recording is kept.
    recorder.finish();
    Ok(())
}

async fn asked_to_stop() -> std::io::Result<()> {
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut terminate = signal(SignalKind::terminate())?;
    tokio::select! {
        _ = interrupt.recv() => {}
        _ = terminate.recv() => {}
    }
    Ok(())
}

/// Bridge gives each player a new process ID when it restarts one.
async fn follow_bridge(
    bridge: String,
    targets: Arc<ArcSwap<TapTargets>>,
    broadcaster: Arc<Broadcaster>,
) {
    let mut last_error = String::new();
    loop {
        let base = bridge.clone();
        let asked = tokio::task::spawn_blocking(move || bridge::ask(&base)).await;
        let error = match asked {
            Ok(Ok(report)) => {
                if report.players != **targets.load() {
                    targets.store(Arc::new(report.players));
                }
                // Between tracks the last title stays, as it does with Audio Hijack.
                if let Some(title) = report.title {
                    broadcaster.set_title(title);
                }
                String::new()
            }
            Ok(Err(e)) => format!("{e:#}"),
            Err(e) => e.to_string(),
        };
        // Bridge can be down for hours, so only log a change.
        if error != last_error {
            if error.is_empty() {
                info!("reading players from Bridge");
            } else {
                warn!("cannot read players from Bridge: {error}");
            }
            last_error = error;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}
