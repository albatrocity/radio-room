//! Plays speech, voicemail, and segment themes. `board` plays soundboard tiles with the same parts.
//!
//! mpv decodes each clip to memory and the audio callback reads it from there. The answers match
//! Bridge's own mpv players (ADR 0212), because the server waits on them to bring the music back.

use crate::board::{Board, BoardFeed};
use crate::live::Live;
use crate::mixer::ENGINE_RATE;
use crate::tools;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tracing::{info, warn};

/// In the order of `MixerParams::clips`.
/// `ducked` plays voicemail and themes. `dry` is for clips that asked not to duck the music.
pub const PLAYERS: [&str; 3] = ["speech", "ducked", "dry"];
/// What reaches the mixer: every player, then the tiles that leave the music alone and those that duck it.
pub const SOURCES: usize = PLAYERS.len() + 2;

pub const RATE: usize = ENGINE_RATE as usize;
/// A tenth of a second.
const CHUNK: usize = RATE / 10;
/// About 230 MB. Only what a clip uses is allocated.
const MAX_CHUNKS: usize = 10 * 60 * 10;
/// Longer clips are cut off here.
pub const MAX_SECONDS: usize = MAX_CHUNKS * CHUNK / RATE;
/// Audio to have ready before starting, so a slow download does not stutter.
const PREBUFFER: usize = RATE / 4;
/// The same limit as Bridge's own players.
const MAX_QUEUED: usize = 8;
const TICK: Duration = Duration::from_millis(10);
/// A clip that should be playing but has not moved. The audio devices are gone.
pub const STUCK: Duration = Duration::from_secs(5);
/// Fade out over a few milliseconds when a clip is cut off, so it does not click.
const TAIL: f32 = 0.985;
const RAMP: f32 = 1.0 / 240.0;

pub type Frame = [f32; 2];

/// Audio in memory, or on its way there.
pub struct Sound {
    source: String,
    /// Filled in order by the decoder and never changed after, so the callback can read without locks.
    chunks: Box<[OnceLock<Box<[Frame]>>]>,
    decoded: AtomicUsize,
    complete: AtomicBool,
    decoder: Mutex<Option<Child>>,
    /// Not wanted any more, so there is no use in decoding the rest.
    dropped: AtomicBool,
}

impl Sound {
    pub fn new(source: &str) -> Self {
        Self {
            source: source.into(),
            chunks: (0..MAX_CHUNKS).map(|_| OnceLock::new()).collect(),
            decoded: AtomicUsize::new(0),
            complete: AtomicBool::new(false),
            decoder: Mutex::new(None),
            dropped: AtomicBool::new(false),
        }
    }

    /// Stop decoding.
    pub fn cancel(&self) {
        self.dropped.store(true, Ordering::SeqCst);
        self.stop_decoder();
    }

    pub fn failed(&self) -> bool {
        self.ready() == (0, true)
    }

    /// Already in memory, for tests.
    #[cfg(test)]
    pub fn of(frames: &[Frame]) -> Self {
        let sound = Self::new("/test.wav");
        frames.chunks(CHUNK).for_each(|c| sound.push(c.into()));
        sound.complete.store(true, Ordering::Release);
        sound
    }

    fn push(&self, frames: Box<[Frame]>) {
        let at = self.decoded.load(Ordering::Relaxed);
        let len = frames.len();
        if self.chunks[at / CHUNK].set(frames).is_ok() {
            self.decoded.store(at + len, Ordering::Release);
        }
    }

    fn frame(&self, at: usize) -> Frame {
        self.chunks
            .get(at / CHUNK)
            .and_then(OnceLock::get)
            .and_then(|chunk| chunk.get(at % CHUNK))
            .copied()
            .unwrap_or_default()
    }

    /// Frames ready, and whether that is all of them.
    pub fn ready(&self) -> (usize, bool) {
        // Read first. The other way round could miss the last frames.
        let complete = self.complete.load(Ordering::Acquire);
        (self.decoded.load(Ordering::Acquire), complete)
    }

    /// Blocks until the whole clip is in memory.
    pub fn decode(&self, mpv: &Path) {
        if let Err(e) = self.try_decode(mpv) {
            warn!(source = self.name(), "could not decode a clip: {e}");
        }
        self.complete.store(true, Ordering::Release);
    }

    fn try_decode(&self, mpv: &Path) -> std::io::Result<()> {
        let mut child = Command::new(mpv)
            .args(["--no-config", "--no-video", "--no-terminal"])
            .args(["--ao=pcm", "--ao-pcm-waveheader=no"])
            .args(["--ao-pcm-file=/dev/stdout", "--audio-format=float"])
            .arg(format!("--audio-samplerate={RATE}"))
            .args(["--audio-channels=stereo", "--network-timeout=15"])
            .arg("--")
            .arg(&self.source)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let mut audio = child.stdout.take().expect("stdout is piped");
        // Handed over before reading, so a replaced clip can stop its download.
        *self.decoder.lock().unwrap() = Some(child);
        if self.dropped.load(Ordering::SeqCst) {
            self.stop_decoder();
        }

        let mut bytes = vec![0u8; CHUNK * 8];
        for n in 0..=MAX_CHUNKS {
            let len = read_full(&mut audio, &mut bytes)?;
            if n == MAX_CHUNKS && len > 0 {
                warn!(source = self.name(), "only the first 10 minutes will play");
                break;
            }
            if len >= 8 {
                self.push(bytes[..len].chunks_exact(8).map(frame).collect());
            }
            if len < bytes.len() {
                break;
            }
        }
        self.stop_decoder();
        Ok(())
    }

    fn stop_decoder(&self) {
        if let Some(mut child) = self.decoder.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// For logs and the console. A voicemail link carries a signature that opens the file.
    pub fn name(&self) -> &str {
        let path = self.source.split(['?', '#']).next().unwrap_or("");
        path.rsplit('/').next().unwrap_or("")
    }
}

/// One playing of a sound.
pub struct Clip {
    id: u64,
    pub sound: Arc<Sound>,
    pub position: AtomicUsize,
    /// Frame to move to, or -1.
    seek: AtomicI64,
    paused: AtomicBool,
}

impl Clip {
    pub fn new(sound: Arc<Sound>) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        Self {
            id: NEXT.fetch_add(1, Ordering::Relaxed),
            sound,
            position: AtomicUsize::new(0),
            seek: AtomicI64::new(-1),
            paused: AtomicBool::new(false),
        }
    }

    pub fn at_end(&self) -> bool {
        let (decoded, complete) = self.sound.ready();
        complete
            && self.seek.load(Ordering::Acquire) < 0
            && self.position.load(Ordering::Acquire) >= decoded
    }
}

fn read_full(from: &mut impl Read, bytes: &mut [u8]) -> std::io::Result<usize> {
    let mut len = 0;
    while len < bytes.len() {
        match from.read(&mut bytes[len..]) {
            Ok(0) => break,
            Ok(n) => len += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(len)
}

fn frame(bytes: &[u8]) -> Frame {
    let sample = |at: usize| {
        let x = f32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
        // One bad sample would stay in the ducking and limiter for good.
        if x.is_finite() {
            x
        } else {
            0.0
        }
    };
    [sample(0), sample(4)]
}

/// The same shape as a driver's state in Bridge.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipState {
    pub state: PlayState,
    pub progress_ms: Option<u64>,
    /// Unknown until the whole clip has been decoded.
    pub duration_ms: Option<u64>,
    /// False until the first clip. The web app then plays voicemail in the browser instead.
    pub observed: bool,
    /// Why the last clip did not play.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PlayState {
    #[default]
    Stopped,
    Playing,
    /// Also at the end of a clip, which is held there so it can be replayed.
    Paused,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlayRequest {
    /// An https URL or an absolute file path.
    pub source: String,
    /// Wait for the clips before it, instead of replacing them.
    #[serde(default)]
    pub enqueue: bool,
}

#[derive(Default)]
struct Control {
    clip: Option<Arc<Clip>>,
    queue: VecDeque<String>,
    used: bool,
    problem: Option<String>,
    /// Where the clip was, and when it got there.
    seen: (usize, Option<Instant>),
}

struct Player {
    mpv: PathBuf,
    control: Mutex<Control>,
    live: Live<Option<Arc<Clip>>>,
}

impl Player {
    fn new(mpv: PathBuf) -> Self {
        Self {
            mpv,
            control: Mutex::default(),
            live: Live::new(None),
        }
    }

    fn play(&self, request: PlayRequest) -> Result<(), String> {
        let source = request.source;
        if !source.starts_with("https://") && !source.starts_with('/') {
            return Err("only https URLs and local files can be played".into());
        }
        let mut control = self.control.lock().unwrap();
        if request.enqueue && control.clip.as_ref().is_some_and(|c| !c.at_end()) {
            if control.queue.len() >= MAX_QUEUED {
                return Err(format!("enqueue queue is full (max {MAX_QUEUED})"));
            }
            control.queue.push_back(source);
            return Ok(());
        }
        if !request.enqueue {
            control.queue.clear();
        }
        control.problem = None;
        self.load(&mut control, &source);
        Ok(())
    }

    fn load(&self, control: &mut Control, source: &str) {
        let clip = Arc::new(Clip::new(Arc::new(Sound::new(source))));
        info!(clip = clip.sound.name(), "playing a clip");
        self.swap(control, Some(clip.clone()));
        control.used = true;
        let mpv = self.mpv.clone();
        thread::spawn(move || clip.sound.decode(&mpv));
    }

    fn swap(&self, control: &mut Control, clip: Option<Arc<Clip>>) {
        self.live.store(clip.clone());
        if let Some(old) = std::mem::replace(&mut control.clip, clip) {
            old.sound.cancel();
        }
        control.seen = (0, None);
    }

    fn stop(&self) {
        let mut control = self.control.lock().unwrap();
        control.queue.clear();
        self.swap(&mut control, None);
    }

    fn pause(&self) {
        if let Some(clip) = &self.control.lock().unwrap().clip {
            clip.paused.store(true, Ordering::Release);
        }
    }

    /// Starts again from the beginning when the clip is held at its end.
    fn resume(&self) {
        if let Some(clip) = &self.control.lock().unwrap().clip {
            if clip.at_end() {
                clip.seek.store(0, Ordering::Release);
            }
            clip.paused.store(false, Ordering::Release);
        }
    }

    fn seek(&self, ms: u64) {
        if let Some(clip) = &self.control.lock().unwrap().clip {
            let frame = ms.saturating_mul(RATE as u64) / 1000;
            let last = (MAX_CHUNKS * CHUNK) as u64;
            clip.seek.store(frame.min(last) as i64, Ordering::Release);
        }
    }

    fn state(&self) -> ClipState {
        let control = self.control.lock().unwrap();
        let mut state = ClipState {
            observed: control.used,
            problem: control.problem.clone(),
            ..ClipState::default()
        };
        if let Some(clip) = &control.clip {
            let (decoded, complete) = clip.sound.ready();
            let seek = clip.seek.load(Ordering::Acquire);
            let position = usize::try_from(seek).unwrap_or(clip.position.load(Ordering::Acquire));
            let ms = |frames: usize| (frames * 1000 / RATE) as u64;
            state.state = if clip.paused.load(Ordering::Acquire) {
                PlayState::Paused
            } else {
                PlayState::Playing
            };
            state.progress_ms = Some(ms(if complete {
                position.min(decoded)
            } else {
                position
            }));
            state.duration_ms = complete.then(|| ms(decoded));
        }
        state
    }

    /// Notices the end of a clip, off the audio thread.
    fn tick(&self) {
        self.live.free_replaced();
        let mut control = self.control.lock().unwrap();
        let Some(clip) = control.clip.clone() else {
            return;
        };
        let (decoded, complete) = clip.sound.ready();
        let failed = complete && decoded == 0;
        if failed {
            control.problem = Some(format!("{} could not be played.", clip.sound.name()));
        } else if self.is_stuck(&mut control, &clip, decoded) {
            warn!("a clip stopped moving");
            control.problem = Some("The mixer stopped during a clip.".into());
            control.queue.clear();
            return self.swap(&mut control, None);
        } else if !clip.at_end() {
            return;
        }
        if let Some(next) = control.queue.pop_front() {
            self.load(&mut control, &next);
        } else if failed {
            self.swap(&mut control, None);
        } else {
            clip.paused.store(true, Ordering::Release);
        }
    }

    /// Playing, with audio ready, and not moving. Left alone, a theme would hold the room's music.
    fn is_stuck(&self, control: &mut Control, clip: &Clip, decoded: usize) -> bool {
        let position = clip.position.load(Ordering::Acquire);
        let waiting = clip.paused.load(Ordering::Acquire)
            || clip.at_end()
            || decoded < position + PREBUFFER && !clip.sound.complete.load(Ordering::Acquire);
        let (last, since) = control.seen;
        if waiting || since.is_none() || last != position {
            control.seen = (position, Some(Instant::now()));
            return false;
        }
        since.is_some_and(|t| t.elapsed() > STUCK)
    }
}

pub struct Clips {
    players: [Player; PLAYERS.len()],
    pub board: Board,
}

impl Clips {
    /// `board` is the folder that keeps the soundboard's tiles.
    pub fn start(mpv: Option<PathBuf>, board: Option<PathBuf>) -> std::io::Result<Arc<Self>> {
        let mpv = mpv.unwrap_or_else(|| tools::find("mpv"));
        info!(mpv = %mpv.display(), "clip decoder");
        let clips = Arc::new(Self {
            players: std::array::from_fn(|_| Player::new(mpv.clone())),
            board: Board::load(mpv, board),
        });
        let watched = Arc::downgrade(&clips);
        thread::Builder::new()
            .name("audio-engine-clips".into())
            .spawn(move || {
                while let Some(clips) = watched.upgrade() {
                    clips.players.iter().for_each(Player::tick);
                    clips.board.tick();
                    drop(clips);
                    thread::sleep(TICK);
                }
            })?;
        Ok(clips)
    }

    pub fn play(&self, player: usize, request: PlayRequest) -> Result<(), String> {
        self.players[player].play(request)
    }

    pub fn pause(&self, player: usize) {
        self.players[player].pause();
    }

    pub fn resume(&self, player: usize) {
        self.players[player].resume();
    }

    pub fn stop(&self, player: usize) {
        self.players[player].stop();
    }

    pub fn seek(&self, player: usize, ms: u64) {
        self.players[player].seek(ms);
    }

    pub fn state(&self, player: usize) -> ClipState {
        self.players[player].state()
    }

    /// Stops the downloads too, which would otherwise outlive the engine.
    pub fn stop_all(&self) {
        self.players.iter().for_each(Player::stop);
        self.board.close();
    }
}

/// The audio callback's side. Nothing here allocates, locks, or frees.
pub struct ClipFeed {
    clips: Arc<Clips>,
    voices: [Voice; PLAYERS.len()],
    board: BoardFeed,
}

impl ClipFeed {
    pub fn new(clips: Arc<Clips>, sample_rate: f64) -> Self {
        Self {
            clips,
            voices: std::array::from_fn(|_| Voice::new(sample_rate)),
            board: BoardFeed::new(sample_rate),
        }
    }

    /// Calls `mix` with the samples of a block, one from each source.
    pub fn block(&mut self, frames: usize, mix: impl FnOnce(&mut dyn FnMut() -> [Frame; SOURCES])) {
        // Held for the block, so the writer cannot free a clip that is being read.
        let clips: [_; PLAYERS.len()] = std::array::from_fn(|i| self.clips.players[i].live.load());
        for (voice, clip) in self.voices.iter_mut().zip(&clips) {
            voice.begin((***clip).as_deref(), frames);
        }
        let sounding = self.clips.board.sounding();
        self.board.begin(&sounding, frames);
        let (voices, board) = (&mut self.voices, &mut self.board);
        mix(&mut || {
            let mut out = [[0.0; 2]; SOURCES];
            for ((out, voice), clip) in out.iter_mut().zip(voices.iter_mut()).zip(&clips) {
                *out = voice.next((***clip).as_deref());
            }
            [out[PLAYERS.len()], out[PLAYERS.len() + 1]] = board.next(&sounding);
            out
        });
        self.board.end(&sounding);
        for (voice, clip) in self.voices.iter_mut().zip(&clips) {
            voice.end((***clip).as_deref());
        }
    }
}

/// Reads one clip.
pub struct Voice {
    clip: u64,
    at: f64,
    /// Clip frames for each device frame. Not 1 only when the headphones cannot run at 48 kHz.
    step: f64,
    sounding: bool,
    ready: usize,
    complete: bool,
    last: Frame,
    tail: Frame,
    ramp: f32,
    /// Start again at the end, without a gap.
    pub looping: bool,
}

impl Voice {
    pub fn new(sample_rate: f64) -> Self {
        Self {
            clip: 0,
            at: 0.0,
            step: RATE as f64 / sample_rate,
            sounding: false,
            ready: 0,
            complete: false,
            last: [0.0; 2],
            tail: [0.0; 2],
            ramp: 1.0,
            looping: false,
        }
    }

    /// Cut the sound here and let what was heard last die away.
    fn cut(&mut self) {
        if self.sounding {
            self.tail = self.last;
            self.sounding = false;
        }
    }

    /// Nothing is playing or dying away.
    pub fn silent(&self) -> bool {
        !self.sounding && self.tail == [0.0; 2]
    }

    pub fn begin(&mut self, clip: Option<&Clip>, frames: usize) {
        // Too quiet to hear. Numbers this small only shrink into ones that are slow to work with.
        if self.tail.iter().all(|x| x.abs() < 1.0e-6) {
            self.tail = [0.0; 2];
        }
        let Some(clip) = clip else {
            return self.cut();
        };
        if clip.id != self.clip {
            self.cut();
            self.clip = clip.id;
            self.at = clip.position.load(Ordering::Relaxed) as f64;
        }
        (self.ready, self.complete) = clip.sound.ready();
        let seek = clip.seek.load(Ordering::Acquire);
        if let Ok(to) = usize::try_from(seek) {
            self.cut();
            if to > self.ready && !self.complete {
                return; // Not decoded that far yet.
            }
            let to = to.min(self.ready);
            self.at = to as f64;
            clip.position.store(to, Ordering::Release);
            // Fails when another seek arrived, which the next block takes.
            let _ = clip
                .seek
                .compare_exchange(seek, -1, Ordering::AcqRel, Ordering::Relaxed);
        }
        let left = self.ready as f64 - self.at;
        let needed = match (self.complete, self.sounding) {
            (true, _) => 1.0,
            (false, true) => frames as f64 * self.step + 2.0,
            (false, false) => PREBUFFER as f64,
        };
        if clip.paused.load(Ordering::Acquire) || left < needed {
            return self.cut();
        }
        if !self.sounding {
            self.sounding = true;
            // The start of a clip is kept as it is. Anywhere else would begin with a click.
            self.ramp = if self.at == 0.0 { 1.0 } else { 0.0 };
        }
    }

    #[inline]
    pub fn next(&mut self, clip: Option<&Clip>) -> Frame {
        let mut out = self.tail;
        self.tail = self.tail.map(|x| x * TAIL);
        if let Some(clip) = clip.filter(|_| self.sounding) {
            let whole = self.at as usize;
            let part = (self.at - whole as f64) as f32;
            let now = clip.sound.frame(whole);
            let then = if part > 0.0 && whole + 1 < self.ready {
                clip.sound.frame(whole + 1)
            } else {
                now
            };
            self.ramp = (self.ramp + RAMP).min(1.0);
            for ch in 0..2 {
                self.last[ch] = (now[ch] + (then[ch] - now[ch]) * part) * self.ramp;
                out[ch] += self.last[ch];
            }
            self.at += self.step;
            if self.at >= self.ready as f64 {
                if self.looping && self.complete {
                    self.at -= self.ready as f64;
                    return out;
                }
                self.at = self.ready as f64;
                self.cut();
            }
        }
        out
    }

    pub fn end(&mut self, clip: Option<&Clip>) {
        if let Some(clip) = clip.filter(|c| c.id == self.clip) {
            clip.position.store(self.at as usize, Ordering::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A player whose clips are filled by the test instead of mpv.
    fn clips() -> Arc<Clips> {
        Arc::new(Clips {
            players: std::array::from_fn(|_| Player::new("/usr/bin/true".into())),
            board: Board::load("/usr/bin/true".into(), None),
        })
    }

    fn load(clips: &Clips, frames: usize, complete: bool) -> Arc<Clip> {
        let clip = Arc::new(Clip::new(Arc::new(Sound::new(
            "https://x.test/a/theme.mp3?sig=secret",
        ))));
        let all: Vec<Frame> = (0..frames).map(|i| [i as f32 + 1.0, -1.0]).collect();
        all.chunks(CHUNK).for_each(|c| clip.sound.push(c.into()));
        clip.sound.complete.store(complete, Ordering::Release);
        let mut control = clips.players[1].control.lock().unwrap();
        clips.players[1].swap(&mut control, Some(clip.clone()));
        control.used = true;
        clip
    }

    fn run(feed: &mut ClipFeed, frames: usize) -> Vec<Frame> {
        let mut out = Vec::new();
        for _ in 0..frames.div_ceil(128) {
            feed.block(128, |next| out.extend((0..128).map(|_| next()[1])));
        }
        out
    }

    #[test]
    fn every_sample_is_played_once_and_the_clip_is_held_at_its_end() {
        let clips = clips();
        load(&clips, CHUNK + 1000, true);
        let mut feed = ClipFeed::new(clips.clone(), 48_000.0);
        let out = run(&mut feed, CHUNK + 1000);
        assert!((0..CHUNK + 1000).all(|i| out[i] == [i as f32 + 1.0, -1.0]));
        clips.players[1].tick();
        let state = clips.state(1);
        assert_eq!(state.state, PlayState::Paused);
        assert_eq!(state.progress_ms, state.duration_ms);
        assert_eq!(state.duration_ms, Some(120));

        clips.resume(1);
        assert_eq!(clips.state(1).progress_ms, Some(0));
        run(&mut feed, 1280);
        assert_eq!(clips.state(1).state, PlayState::Playing);
        assert!(clips.state(1).progress_ms.unwrap() > 0);
    }

    #[test]
    fn a_clip_waits_for_audio_then_reports_playing_the_whole_time() {
        let clips = clips();
        load(&clips, PREBUFFER / 2 / CHUNK * CHUNK, false);
        let mut feed = ClipFeed::new(clips.clone(), 48_000.0);
        assert!(run(&mut feed, 1280).iter().all(|f| *f == [0.0; 2]));
        let state = clips.state(1);
        assert_eq!(
            (state.state, state.progress_ms),
            (PlayState::Playing, Some(0))
        );
        assert_eq!(state.duration_ms, None);
    }

    #[test]
    fn pause_seek_and_stop_do_not_click() {
        let clips = clips();
        let clip = Arc::new(Clip::new(Arc::new(Sound::new("/a.wav"))));
        clip.sound.push(vec![[0.5; 2]; CHUNK].into());
        clip.sound.push(vec![[0.5; 2]; CHUNK].into());
        clip.sound.complete.store(true, Ordering::Release);
        clips.players[1].swap(&mut clips.players[1].control.lock().unwrap(), Some(clip));
        let mut feed = ClipFeed::new(clips.clone(), 48_000.0);
        let mut out = run(&mut feed, 1280);
        clips.pause(1);
        out.extend(run(&mut feed, 1280));
        assert!(out.last().unwrap()[0].abs() < 1e-3);
        let held = clips.state(1).progress_ms;
        clips.resume(1);
        out.extend(run(&mut feed, 1280));
        assert!(clips.state(1).progress_ms > held);
        clips.seek(1, 50);
        out.extend(run(&mut feed, 1280));
        clips.stop(1);
        out.extend(run(&mut feed, 1280));
        // The first frame is the clip's own start.
        let jump = out[1..].windows(2).map(|w| (w[1][0] - w[0][0]).abs());
        assert!(jump.fold(0.0, f32::max) < 0.02);
        assert_eq!(clips.state(1).state, PlayState::Stopped);
        assert!(clips.state(1).progress_ms.is_none());
    }

    #[test]
    fn a_slower_device_plays_at_the_right_speed() {
        let clips = clips();
        load(&clips, CHUNK, true);
        let mut feed = ClipFeed::new(clips.clone(), 24_000.0);
        let out = run(&mut feed, CHUNK / 2);
        assert_eq!(out[100][0], 201.0);
        assert!(clips.players[1]
            .control
            .lock()
            .unwrap()
            .clip
            .as_ref()
            .unwrap()
            .at_end());
    }

    #[test]
    fn a_failed_clip_stops_and_the_next_one_starts() {
        let clips = clips();
        load(&clips, 0, true);
        clips.players[1].tick();
        let state = clips.state(1);
        assert_eq!((state.state, state.observed), (PlayState::Stopped, true));
        assert_eq!(
            state.problem.as_deref(),
            Some("theme.mp3 could not be played.")
        );

        load(&clips, 0, true);
        clips.players[1]
            .control
            .lock()
            .unwrap()
            .queue
            .push_back("/next.wav".into());
        clips.players[1].tick();
        let control = clips.players[1].control.lock().unwrap();
        assert_eq!(control.clip.as_ref().unwrap().sound.source, "/next.wav");
    }

    #[test]
    fn enqueue_waits_only_while_something_plays_and_has_a_limit() {
        let clips = clips();
        let ask = |enqueue| {
            clips.play(
                1,
                PlayRequest {
                    source: "/b.wav".into(),
                    enqueue,
                },
            )
        };
        let clip = load(&clips, 100, true);
        for _ in 0..MAX_QUEUED {
            ask(true).unwrap();
        }
        assert!(ask(true).unwrap_err().contains("queue is full"));
        clip.position.store(100, Ordering::Release);
        ask(false).unwrap();
        let control = clips.players[1].control.lock().unwrap();
        assert!(control.queue.is_empty());
        assert_eq!(control.clip.as_ref().unwrap().sound.source, "/b.wav");
    }

    #[test]
    fn a_clip_that_cannot_move_is_let_go() {
        let clips = clips();
        load(&clips, 1000, true);
        clips.players[1].tick();
        assert_eq!(clips.state(1).state, PlayState::Playing);
        clips.players[1].control.lock().unwrap().seen.1 = Instant::now().checked_sub(STUCK * 2);
        clips.players[1].tick();
        assert_eq!(clips.state(1).state, PlayState::Stopped);
        assert!(clips.state(1).problem.is_some());
    }

    #[test]
    fn only_https_and_files_are_played() {
        let clips = clips();
        for source in ["http://x.test/a", "--script=x", "file:///a", ""] {
            let request = PlayRequest {
                source: source.into(),
                enqueue: false,
            };
            assert!(clips.play(0, request).is_err(), "{source}");
        }
        assert!(!clips.state(0).observed);
    }
}
