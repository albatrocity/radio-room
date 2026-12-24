//! Sends the finished mix to the station.
//!
//! Four threads run while on air. `encode` passes the mix to ffmpeg, and one more per ffmpeg collects
//! the MP3. `send` holds the connection and reconnects. `look_after` sends titles and watches for what
//! would otherwise go unnoticed. They share a short queue of MP3, so an encoder that restarts does not
//! drop the connection, and a lost connection does not stop the encoder.

use crate::air::{ring, AirSource, AirWriter};
use crate::mixer::{SharedMeters, ENGINE_RATE, MAX_STRIPS};
use crate::settings::Controls;
use crate::station::{self, LoginError, Station, BITRATE};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tracing::{info, warn};

/// An encoder that ran this long is working, so a crash after it is a new problem.
const ENCODER_OK: Duration = Duration::from_secs(2);
const TICK: Duration = Duration::from_millis(20);
/// The devices take about half a second to reopen. Silence fills longer gaps than this, so the station
/// does not think the source is gone.
const NO_AUDIO: Duration = Duration::from_millis(200);
/// Audio older than this is dropped while the connection is slow.
const MAX_BEHIND: Duration = Duration::from_secs(3);
/// Audio kept from before a new connection. More would leave every listener that far behind.
const HEAD_START: Duration = Duration::from_secs(1);
/// Below this a mix or a mic counts as silent.
const SILENT_DB: f32 = -70.0;

struct Timing {
    /// The server has confirmed nothing for this long.
    stalled: Duration,
    retry: Duration,
    /// After this long off air, retry less often and check that nobody else has taken over.
    long_gone: Duration,
    slow_retry: Duration,
    /// ffmpeg has produced nothing for this long.
    encoder_stuck: Duration,
    stats: Duration,
    silent_mix: Duration,
    silent_mic: Duration,
}

const TIMING: Timing = Timing {
    stalled: Duration::from_secs(5),
    retry: Duration::from_secs(2),
    long_gone: Duration::from_secs(60),
    slow_retry: Duration::from_secs(10),
    encoder_stuck: Duration::from_secs(3),
    stats: Duration::from_secs(5),
    silent_mix: Duration::from_secs(15),
    silent_mic: Duration::from_secs(60),
};

// No Debug, so the password cannot reach a log by accident.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BroadcastRequest {
    host: String,
    port: u16,
    password: String,
    name: String,
    /// The co-host was told that the station looks busy, and chose to try anyway.
    #[serde(default)]
    force: bool,
    /// The engine crashed on air. Keep trying, because the station may still hold the old connection.
    #[serde(default)]
    resume: bool,
}

#[derive(Debug, PartialEq)]
pub struct Refusal {
    pub why: String,
    /// Asking again with `force` may work.
    pub can_force: bool,
}

impl Refusal {
    fn new(why: impl Into<String>) -> Self {
        Self {
            why: why.into(),
            can_force: false,
        }
    }
}

impl From<LoginError> for Refusal {
    fn from(e: LoginError) -> Self {
        Self::new(match e {
            LoginError::Unreachable(why) => format!("the station did not answer: {why}"),
            LoginError::Refused(why) => format!(
                "the station refused the login (“{why}”). Check the password, and that nobody else is on air"
            ),
        })
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    #[default]
    Off,
    Connecting,
    Live,
    Reconnecting,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BroadcastStatus {
    pub state: State,
    /// Since Go Live, including time spent reconnecting.
    pub seconds: f64,
    /// Times the connection was lost.
    pub drops: u32,
    /// None while the station's stats page does not answer.
    pub listeners: Option<u32>,
    /// The last title the station accepted.
    pub title: String,
    /// What needs attention now.
    pub problems: Vec<String>,
}

pub struct Broadcaster {
    ffmpeg: PathBuf,
    timing: Timing,
    controls: Arc<Controls>,
    meters: Arc<SharedMeters>,
    source: Arc<Mutex<Option<AirSource>>>,
    title: Arc<Mutex<String>>,
    /// Held by whoever is going live or stopping, so the two cannot overlap.
    session: Mutex<Option<Session>>,
    /// The running session's, readable while `session` is held.
    now: Mutex<Option<Arc<Air>>>,
}

struct Session {
    air: Arc<Air>,
    threads: Vec<JoinHandle<()>>,
}

impl Broadcaster {
    pub fn new(ffmpeg: PathBuf, controls: Arc<Controls>, meters: Arc<SharedMeters>) -> Self {
        Self {
            ffmpeg,
            timing: TIMING,
            controls,
            meters,
            source: Arc::default(),
            title: Arc::default(),
            session: Mutex::new(None),
            now: Mutex::new(None),
        }
    }

    /// A feed for newly opened devices. It replaces the one before it.
    pub fn feed(&self, rate: f64) -> AirWriter {
        let (writer, source) = ring(rate);
        *self.source.lock().unwrap() = Some(source);
        writer
    }

    /// Kept while off air too, so the first listener sees the right title.
    pub fn set_title(&self, title: String) {
        *self.title.lock().unwrap() = title;
    }

    pub fn status(&self) -> BroadcastStatus {
        let now = self.now.lock().unwrap().clone();
        now.map(|air| air.status()).unwrap_or_default()
    }

    /// Blocking. Returns once the station has accepted the login, or says why it is not on air.
    pub fn go_live(&self, request: BroadcastRequest) -> Result<(), Refusal> {
        let mut session = self.session.lock().unwrap();
        if session.is_some() {
            return Err(Refusal::new("already on air"));
        }
        let station = Station::new(
            &request.host,
            request.port,
            &request.password,
            &request.name,
        )
        .map_err(Refusal::new)?;
        let air = Arc::new(Air::new(station, self));
        *self.now.lock().unwrap() = Some(air.clone());
        match self.connect(&request, &air) {
            Ok(threads) => {
                info!(host = %air.station.host, "on air");
                *session = Some(Session { air, threads });
                Ok(())
            }
            Err(refusal) => {
                warn!("not on air: {}", refusal.why);
                air.stop();
                *self.now.lock().unwrap() = None;
                Err(refusal)
            }
        }
    }

    fn connect(
        &self,
        request: &BroadcastRequest,
        air: &Arc<Air>,
    ) -> Result<Vec<JoinHandle<()>>, Refusal> {
        let mut stream = None;
        if !request.resume {
            if !request.force {
                nobody_on_air(&air.station)?;
            }
            stream = Some(air.station.log_in()?);
        }
        let encoder = Encoder::start(air, ENGINE_RATE as f64)
            .map_err(|e| Refusal::new(format!("ffmpeg did not start: {e}")))?;
        let spawn = |name: &str, work: Box<dyn FnOnce() + Send>| {
            thread::Builder::new()
                .name(format!("audio-engine-{name}"))
                .spawn(work)
                .map_err(|e| Refusal::new(e.to_string()))
        };
        // Audio from before Go Live is not for listeners.
        if let Some(source) = &mut *self.source.lock().unwrap() {
            source.take(|_| {});
        }
        if stream.is_some() {
            air.connected();
        }
        let (a, b, c) = (air.clone(), air.clone(), air.clone());
        let source = self.source.clone();
        Ok(vec![
            spawn("encode", Box::new(move || a.encode(encoder, &source)))?,
            spawn("send", Box::new(move || b.send(stream)))?,
            spawn("look-after", Box::new(move || c.look_after()))?,
        ])
    }

    /// Blocking. Whether Go Live would be let in, without going on air. It never logs in while someone
    /// else is on, so it cannot interrupt them.
    pub fn check(&self, request: BroadcastRequest) -> Result<(), Refusal> {
        let session = self.session.lock().unwrap();
        if session.is_some() {
            return Err(Refusal::new("already on air"));
        }
        let station = Station::new(
            &request.host,
            request.port,
            &request.password,
            &request.name,
        )
        .map_err(Refusal::new)?;
        nobody_on_air(&station)?;
        Ok(station.check_login()?)
    }

    /// Blocking. Safe to call when off air.
    pub fn stop(&self) {
        // First, so an attempt to connect that is still running ends too.
        if let Some(air) = self.now.lock().unwrap().as_ref() {
            air.stop();
        }
        if let Some(session) = self.session.lock().unwrap().take() {
            session.air.stop();
            for thread in session.threads {
                let _ = thread.join();
            }
            *self.now.lock().unwrap() = None;
            info!("off air");
        }
    }
}

/// One broadcaster at a time: two would fight over the station.
fn nobody_on_air(station: &Station) -> Result<(), Refusal> {
    let why = match station.stats() {
        Ok(stats) if !stats.on_air => return Ok(()),
        Ok(stats) if stats.title.is_empty() => "someone is already on air on this station".into(),
        Ok(stats) => format!(
            "someone is already on air on this station, playing “{}”",
            stats.title
        ),
        Err(e) => format!("could not check whether someone is already on air: {e}"),
    };
    Err(Refusal {
        why,
        can_force: true,
    })
}

/// Everything the threads of one broadcast share.
struct Air {
    station: Station,
    ffmpeg: PathBuf,
    timing: Timing,
    controls: Arc<Controls>,
    meters: Arc<SharedMeters>,
    wanted_title: Arc<Mutex<String>>,
    started: Instant,
    stopping: AtomicBool,
    /// The stats page says nobody is on air, although we are connected.
    disowned: AtomicBool,
    /// Encoded audio waiting to be sent, with when it was made.
    queue: Mutex<VecDeque<(Instant, Vec<u8>)>>,
    arrived: Condvar,
    encoder: Mutex<Option<Child>>,
    encoded_at: Mutex<Instant>,
    live: Mutex<LiveState>,
}

struct LiveState {
    status: BroadcastStatus,
    connected_at: Option<Instant>,
    connection: Option<String>,
    encoder: Option<String>,
    sound: Vec<String>,
}

impl Air {
    fn new(station: Station, from: &Broadcaster) -> Self {
        Self {
            station,
            ffmpeg: from.ffmpeg.clone(),
            timing: Timing { ..from.timing },
            controls: from.controls.clone(),
            meters: from.meters.clone(),
            wanted_title: from.title.clone(),
            started: Instant::now(),
            stopping: AtomicBool::new(false),
            disowned: AtomicBool::new(false),
            queue: Mutex::default(),
            arrived: Condvar::new(),
            encoder: Mutex::new(None),
            encoded_at: Mutex::new(Instant::now()),
            live: Mutex::new(LiveState {
                status: BroadcastStatus {
                    state: State::Connecting,
                    ..BroadcastStatus::default()
                },
                connected_at: None,
                connection: None,
                encoder: None,
                sound: Vec::new(),
            }),
        }
    }

    fn status(&self) -> BroadcastStatus {
        let live = self.live.lock().unwrap();
        let mut status = live.status.clone();
        status.seconds = self.started.elapsed().as_secs_f64();
        status.problems = live
            .connection
            .iter()
            .chain(&live.encoder)
            .chain(&live.sound)
            .cloned()
            .collect();
        status
    }

    fn stopped(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.arrived.notify_all();
        self.kill_encoder();
    }

    /// Waits, but not past a stop.
    fn pause(&self, time: Duration) {
        let until = Instant::now() + time;
        while !self.stopped() && Instant::now() < until {
            thread::sleep(TICK.min(time));
        }
    }

    // Encoding

    fn encode(self: &Arc<Self>, first: Encoder, source: &Mutex<Option<AirSource>>) {
        let mut encoder = Some(first);
        let mut bytes: Vec<u8> = Vec::new();
        let mut heard = Instant::now();
        let mut failures = 0u32;
        while !self.stopped() {
            thread::sleep(TICK);
            bytes.clear();
            let mut rate = encoder.as_ref().map_or(ENGINE_RATE as f64, |e| e.rate);
            if let Some(source) = &mut *source.lock().unwrap() {
                source.take(|s| bytes.extend_from_slice(&s.to_le_bytes()));
                if !bytes.is_empty() {
                    rate = source.rate;
                }
            }
            if !bytes.is_empty() {
                heard = Instant::now();
            } else if heard.elapsed() > NO_AUDIO {
                let frames = (heard.elapsed().as_secs_f64() * rate) as usize;
                heard = Instant::now();
                bytes.resize(frames * 8, 0);
            }
            if encoder.as_ref().is_some_and(|e| e.rate != rate) {
                self.kill_encoder();
                encoder = None;
            }
            let mut problem = "The encoder stopped. Starting it again.".to_string();
            if encoder.is_none() {
                match Encoder::start(self, rate) {
                    Ok(next) => encoder = Some(next),
                    Err(e) => problem = format!("The encoder did not start: {e}"),
                }
            }
            // An error means ffmpeg is gone. Losing this moment is better than sending it late.
            let written = encoder.as_mut().map(|e| e.input.write_all(&bytes));
            if let Some(Ok(())) = written {
                let working = encoder
                    .as_ref()
                    .is_some_and(|e| e.started.elapsed() > ENCODER_OK);
                if failures > 0 && working {
                    failures = 0;
                    self.live.lock().unwrap().encoder = None;
                }
                continue;
            }
            if self.stopped() {
                return;
            }
            failures += 1;
            warn!(failures, "{problem}");
            self.live.lock().unwrap().encoder = Some(problem);
            self.kill_encoder();
            encoder = None;
            // At once the first time.
            if failures > 1 {
                self.pause(Duration::from_secs(1));
            }
        }
    }

    fn kill_encoder(&self) {
        if let Some(mut child) = self.encoder.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Ends with the encoder it reads from.
    fn collect(&self, mut output: ChildStdout) {
        let mut part = [0u8; 4096];
        while let Ok(n @ 1..) = output.read(&mut part) {
            let now = Instant::now();
            *self.encoded_at.lock().unwrap() = now;
            let mut queue = self.queue.lock().unwrap();
            queue.push_back((now, part[..n].to_vec()));
            drop_older(&mut queue, MAX_BEHIND);
            drop(queue);
            self.arrived.notify_all();
        }
    }

    // Sending

    fn send(&self, first: Option<TcpStream>) {
        let mut next = first;
        let mut lost_at = Instant::now();
        while !self.stopped() {
            if let Some(stream) = next.take() {
                let why = self.stream(stream);
                if self.stopped() {
                    break;
                }
                lost_at = Instant::now();
                self.lost(&why);
            }
            match self.reconnect(lost_at.elapsed()) {
                Ok(stream) => {
                    self.connected();
                    next = Some(stream);
                }
                Err(why) => {
                    self.live.lock().unwrap().connection = Some(why);
                    let gone = lost_at.elapsed() > self.timing.long_gone;
                    self.pause(if gone {
                        self.timing.slow_retry
                    } else {
                        self.timing.retry
                    });
                }
            }
        }
    }

    fn reconnect(&self, gone: Duration) -> Result<TcpStream, String> {
        if gone > self.timing.long_gone {
            self.station.look_up_again();
            // By now the station has let go of our old connection, so a source there is someone else.
            if self.station.stats().is_ok_and(|s| s.on_air) {
                return Err(
                    "Someone else is on air on this station. Waiting for them to finish.".into(),
                );
            }
        }
        self.station.log_in().map_err(|e| match e {
            LoginError::Unreachable(why) => {
                format!("The station does not answer ({why}). Trying again.")
            }
            LoginError::Refused(why) => {
                format!("The station refused the login (“{why}”). Trying again.")
            }
        })
    }

    fn connected(&self) {
        drop_older(&mut self.queue.lock().unwrap(), HEAD_START);
        self.disowned.store(false, Ordering::SeqCst);
        let mut live = self.live.lock().unwrap();
        live.connected_at = Some(Instant::now());
        live.connection = None;
        live.status.state = State::Live;
        if live.status.drops > 0 {
            info!("back on air");
        }
    }

    fn lost(&self, why: &str) {
        warn!("lost the station: {why}");
        let mut live = self.live.lock().unwrap();
        live.connected_at = None;
        live.connection = Some(format!("Off air: {why}. Reconnecting."));
        live.status.state = State::Reconnecting;
        live.status.drops += 1;
        live.status.listeners = None;
        live.status.title.clear();
    }

    /// Sends until the connection is lost, and says why. Never blocks for long.
    fn stream(&self, mut stream: TcpStream) -> String {
        if let Err(e) = stream.set_nonblocking(true) {
            return e.to_string();
        }
        let mut sending: Vec<u8> = Vec::new();
        let mut at = 0;
        let (mut sent, mut confirmed) = (0usize, 0usize);
        let mut progress = Instant::now();
        let why = loop {
            if self.stopped() {
                // A normal close, so what is already queued still goes out.
                return String::new();
            }
            if self.disowned.load(Ordering::SeqCst) {
                break "the station says nobody is on air".into();
            }
            match stream.read(&mut [0u8; 256]) {
                Ok(0) => break "the station closed the connection".into(),
                Err(e) if !waits(&e) => break e.to_string(),
                _ => {}
            }
            if at == sending.len() {
                sending = self.next_audio();
                at = 0;
            }
            match stream.write(&sending[at..]) {
                Ok(n) => {
                    at += n;
                    sent += n;
                }
                Err(e) if waits(&e) => thread::sleep(TICK),
                Err(e) => break e.to_string(),
            }
            let waiting = station::unconfirmed(&stream);
            let arrived = sent.saturating_sub(waiting);
            if waiting == 0 || arrived > confirmed {
                progress = Instant::now();
            }
            confirmed = arrived;
            if progress.elapsed() > self.timing.stalled {
                break "the station stopped answering".into();
            }
        };
        station::abandon(stream);
        why
    }

    /// Empty when nothing arrives for a moment.
    fn next_audio(&self) -> Vec<u8> {
        let queue = self.queue.lock().unwrap();
        let (mut queue, _) = self
            .arrived
            .wait_timeout_while(queue, TICK * 2, |q| q.is_empty() && !self.stopped())
            .unwrap();
        queue
            .pop_front()
            .map(|(_, bytes)| bytes)
            .unwrap_or_default()
    }

    // Looking after

    fn look_after(&self) {
        let mut titled: Option<(Instant, String)> = None;
        let mut next_title = Instant::now();
        let mut next_stats = Instant::now() + self.timing.stats;
        let mut denied = 0;
        let mut silence = Silence::new(Instant::now());
        while !self.stopped() {
            self.pause(Duration::from_millis(100));
            self.check_sound(&mut silence);
            let encoded = self.encoded_at.lock().unwrap().elapsed();
            if encoded > self.timing.encoder_stuck {
                // It may be alive but stuck. Killing it makes `encode` start another.
                warn!("the encoder sends nothing");
                *self.encoded_at.lock().unwrap() = Instant::now();
                self.kill_encoder();
            }

            let connected_at = self.live.lock().unwrap().connected_at;
            let Some(connected_at) = connected_at else {
                denied = 0;
                continue;
            };
            let title = self.wanted_title.lock().unwrap().clone();
            // A new connection starts without a title. The station needs a moment before it takes one.
            let current = (connected_at, title);
            if titled.as_ref() != Some(&current)
                && !current.1.is_empty()
                && Instant::now() >= next_title
                && connected_at.elapsed() > Duration::from_secs(1)
            {
                match self.station.send_title(&current.1) {
                    Ok(()) => {
                        self.live.lock().unwrap().status.title = current.1.clone();
                        titled = Some(current);
                    }
                    Err(e) => {
                        warn!("the station did not take the title: {e}");
                        next_title = Instant::now() + self.timing.retry;
                    }
                }
            }
            if Instant::now() < next_stats {
                continue;
            }
            next_stats = Instant::now() + self.timing.stats;
            let stats = self.station.stats().ok();
            // One answer could be from just before the login, so it takes three in a row.
            denied = match &stats {
                Some(s) if !s.on_air => denied + 1,
                _ => 0,
            };
            if denied >= 3 {
                denied = 0;
                self.disowned.store(true, Ordering::SeqCst);
            }
            let mut live = self.live.lock().unwrap();
            if live.connected_at == Some(connected_at) {
                live.status.listeners = stats.filter(|s| s.on_air).map(|s| s.listeners);
            }
        }
    }

    fn check_sound(&self, silence: &mut Silence) {
        let levels = self.meters.snapshot();
        let settings = self.controls.settings();
        let mics = std::array::from_fn(|i| {
            let strip = settings.strips.get(i)?;
            let on = strip.input > 0 && !strip.mute && strip.gain > 0.0 && strip.mix_into_air;
            on.then_some((strip.input, levels.strip_db[i]))
        });
        let sound = silence.check(
            Instant::now(),
            &self.timing,
            levels.air_db,
            settings.desk,
            mics,
        );
        let mut live = self.live.lock().unwrap();
        if live.sound != sound {
            sound.iter().for_each(|problem| warn!("{problem}"));
            live.sound = sound;
        }
    }
}

fn waits(e: &std::io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted)
}

fn drop_older(queue: &mut VecDeque<(Instant, Vec<u8>)>, limit: Duration) {
    while queue.front().is_some_and(|(at, _)| at.elapsed() > limit) {
        queue.pop_front();
    }
}

/// Finds a mix with no sound, and mics that are on but have not been heard since.
struct Silence {
    mix_since: Instant,
    /// When each mic was turned on, until it is heard.
    unheard: [Option<Instant>; MAX_STRIPS],
    was_on: [bool; MAX_STRIPS],
}

impl Silence {
    fn new(now: Instant) -> Self {
        Self {
            mix_since: now,
            unheard: [None; MAX_STRIPS],
            was_on: [false; MAX_STRIPS],
        }
    }

    /// `mics` has the input number and level of each mic that is on.
    fn check(
        &mut self,
        now: Instant,
        timing: &Timing,
        air_db: f32,
        desk: bool,
        mics: [Option<(u32, f32)>; MAX_STRIPS],
    ) -> Vec<String> {
        let mut found = Vec::new();
        if air_db > SILENT_DB {
            self.mix_since = now;
        } else if now - self.mix_since > timing.silent_mix {
            let why = if desk {
                "Nothing is coming back from the hardware mixer."
            } else {
                "The mix is silent."
            };
            found.push(format!("Listeners hear nothing. {why}"));
        }
        for (i, mic) in mics.into_iter().enumerate() {
            let Some((input, level)) = mic else {
                self.was_on[i] = false;
                self.unheard[i] = None;
                continue;
            };
            if !self.was_on[i] {
                self.was_on[i] = true;
                self.unheard[i] = Some(now);
            }
            if level > SILENT_DB {
                self.unheard[i] = None;
            }
            if self.unheard[i].is_some_and(|since| now - since > timing.silent_mic) {
                found.push(format!("Mic {input} is on but has made no sound."));
            }
        }
        found
    }
}

/// ffmpeg, turning raw audio on its input into MP3 on its output.
struct Encoder {
    input: ChildStdin,
    rate: f64,
    started: Instant,
}

impl Encoder {
    fn start(air: &Arc<Air>, rate: f64) -> std::io::Result<Self> {
        let mut child = command(&air.ffmpeg, rate).spawn()?;
        let input = child.stdin.take().expect("stdin is piped");
        let output = child.stdout.take().expect("stdout is piped");
        *air.encoder.lock().unwrap() = Some(child);
        *air.encoded_at.lock().unwrap() = Instant::now();
        if air.stopped() {
            air.kill_encoder();
        }
        let collector = air.clone();
        thread::Builder::new()
            .name("audio-engine-mp3".into())
            .spawn(move || collector.collect(output))?;
        Ok(Self {
            input,
            rate,
            started: Instant::now(),
        })
    }
}

/// 48 kHz stereo at a variable rate around 256 kbps, as Audio Hijack sends.
fn command(ffmpeg: &Path, rate: f64) -> Command {
    let mut command = Command::new(ffmpeg);
    command
        .args(["-loglevel", "error", "-f", "f32le", "-ac", "2"])
        .args(["-ar", &rate.to_string(), "-i", "pipe:0"])
        .args(["-c:a", "libmp3lame", "-ar", &ENGINE_RATE.to_string()])
        .args(["-abr", "1", "-b:a", &format!("{BITRATE}k")])
        // A live stream has no start, so it has no file headers.
        .args(["-write_xing", "0", "-id3v2_version", "0"])
        .args(["-flush_packets", "1", "-f", "mp3", "pipe:1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    command
}

#[cfg(test)]
#[path = "broadcast_tests.rs"]
mod tests;
