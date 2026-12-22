//! Records the post-limiter mix to a CAF file.
//!
//! The audio callback copies the mix into a ring buffer. One thread here empties it and is the only
//! one that touches the disk, so a slow or full disk can never interrupt the mix.
//!
//! A CAF file may say that its audio runs "to the end of the file". A recording cut off by a crash or a
//! power cut therefore plays without repair.

use arc_swap::ArcSwap;
use rtrb::{Consumer, Producer, RingBuffer};
use serde::{Deserialize, Serialize};
use std::ffi::CString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Seek, SeekFrom, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;
use tracing::{info, warn};

/// How long the disk may stall before audio is lost.
const BUFFER_SECONDS: usize = 10;
const TICK: Duration = Duration::from_millis(50);
/// What a power cut can cost. A crash of the engine costs only one tick.
const SYNC: Duration = Duration::from_secs(2);
const SPACE_CHECK: Duration = Duration::from_secs(1);
/// Recording stops here, because a Mac with a full disk misbehaves. The console counts on this too.
const RESERVE_BYTES: u64 = 200_000_000;
/// Only a recording cut off this recently is picked up again. An older one is another day's show.
const RESUME_WITHIN: Duration = Duration::from_secs(120);
const FRAME_BYTES: u64 = 6;
/// Where the audio chunk's size is in the file, and how long the file is before any audio.
const SIZE_AT: u64 = 56;
const HEADER_BYTES: u64 = 68;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub active: bool,
    /// The file being written, or the last one that was.
    pub file: Option<PathBuf>,
    pub seconds: f64,
    /// Why it stopped by itself, or what went wrong while it carried on.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordingRequest {
    pub folder: PathBuf,
    /// File name without the extension.
    pub name: String,
}

/// The audio callback's end of the ring buffer.
pub struct AirFeed {
    producer: Producer<f32>,
    lost: Arc<AtomicBool>,
}

impl AirFeed {
    /// Realtime. Calls `frame` once for each frame, whether or not there is room to keep it.
    #[inline]
    pub fn write(&mut self, frames: usize, mut frame: impl FnMut(usize) -> (f32, f32)) {
        let Ok(mut chunk) = self.producer.write_chunk(frames * 2) else {
            self.lost.store(true, Ordering::Relaxed);
            for i in 0..frames {
                frame(i);
            }
            return;
        };
        let (first, second) = chunk.as_mut_slices();
        let mut samples = first.iter_mut().chain(second);
        for i in 0..frames {
            let (l, r) = frame(i);
            if let (Some(to_l), Some(to_r)) = (samples.next(), samples.next()) {
                *to_l = l;
                *to_r = r;
            }
        }
        chunk.commit_all();
    }
}

struct Source {
    consumer: Consumer<f32>,
    lost: Arc<AtomicBool>,
    rate: f64,
}

enum Message {
    Source(Source),
    Start(RecordingRequest, oneshot::Sender<Result<(), String>>),
    Stop(oneshot::Sender<()>),
    Finish,
}

pub struct Recorder {
    messages: Sender<Message>,
    status: Arc<ArcSwap<RecordingStatus>>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl Recorder {
    /// `marker` names the running recording on disk, so an engine that crashed can carry on.
    pub fn start(marker: Option<PathBuf>) -> io::Result<Self> {
        let (messages, inbox) = channel();
        let status = Arc::new(ArcSwap::from_pointee(RecordingStatus::default()));
        let worker = Worker {
            resume: marker.as_deref().and_then(interrupted),
            status: status.clone(),
            marker,
            source: None,
            take: None,
            problem: None,
            bytes: Vec::new(),
        };
        let thread = thread::Builder::new()
            .name("audio-engine-recorder".into())
            .spawn(move || worker.run(inbox))?;
        Ok(Self {
            messages,
            status,
            thread: Mutex::new(Some(thread)),
        })
    }

    /// A feed for newly opened devices. It replaces the one before it.
    pub fn feed(&self, rate: f64) -> AirFeed {
        let (producer, consumer) = RingBuffer::new(rate as usize * 2 * BUFFER_SECONDS);
        let lost = Arc::new(AtomicBool::new(false));
        let _ = self.messages.send(Message::Source(Source {
            consumer,
            lost: lost.clone(),
            rate,
        }));
        AirFeed { producer, lost }
    }

    pub fn status(&self) -> RecordingStatus {
        RecordingStatus::clone(&self.status.load())
    }

    pub async fn record(&self, request: RecordingRequest) -> Result<(), String> {
        let (reply, answer) = oneshot::channel();
        let _ = self.messages.send(Message::Start(request, reply));
        answer
            .await
            .unwrap_or_else(|_| Err("the recorder is not running".into()))
    }

    /// Returns once the file is complete.
    pub async fn stop(&self) {
        let (reply, answer) = oneshot::channel();
        let _ = self.messages.send(Message::Stop(reply));
        let _ = answer.await;
    }

    /// Complete the file and end the thread.
    pub fn finish(&self) {
        let _ = self.messages.send(Message::Finish);
        if let Some(thread) = self.thread.lock().unwrap().take() {
            let _ = thread.join();
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Marker {
    request: RecordingRequest,
    file: PathBuf,
}

/// The recording a crash cut off moments ago.
fn interrupted(marker: &Path) -> Option<RecordingRequest> {
    let text = fs::read(marker).ok()?;
    let _ = fs::remove_file(marker);
    let marker: Marker = serde_json::from_slice(&text).ok()?;
    let written = fs::metadata(&marker.file).ok()?.modified().ok()?;
    // A clock that moved backwards gives an error, which also means it was just written.
    (written.elapsed().unwrap_or_default() < RESUME_WITHIN).then_some(marker.request)
}

struct Worker {
    status: Arc<ArcSwap<RecordingStatus>>,
    marker: Option<PathBuf>,
    resume: Option<RecordingRequest>,
    source: Option<Source>,
    take: Option<Take>,
    problem: Option<String>,
    bytes: Vec<u8>,
}

impl Worker {
    fn run(mut self, inbox: Receiver<Message>) {
        loop {
            let message = inbox.recv_timeout(TICK);
            self.drain();
            match message {
                Ok(Message::Source(source)) => self.follow(source),
                Ok(Message::Start(request, reply)) => {
                    let begun = self.begin(request);
                    // Before the answer, so whoever asked reads the new state.
                    self.publish();
                    let _ = reply.send(begun);
                }
                Ok(Message::Stop(reply)) => {
                    self.end(None);
                    let _ = reply.send(());
                }
                Ok(Message::Finish) | Err(RecvTimeoutError::Disconnected) => {
                    self.end(None);
                    return;
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            self.publish();
        }
    }

    /// Take the audio from newly opened devices. One file has one sample rate, so a new rate needs a
    /// new file.
    fn follow(&mut self, source: Source) {
        let rate = source.rate;
        self.source = Some(source);
        if let Some(request) = self.resume.take() {
            self.carry_on(request, "The mixer restarted");
        } else if let Some(take) = self.take.as_ref().filter(|t| t.rate != rate) {
            let request = take.request.clone();
            self.end(None);
            self.carry_on(request, "The headphones changed speed");
        }
    }

    fn carry_on(&mut self, request: RecordingRequest, why: &str) {
        self.problem = Some(match self.begin(request) {
            Ok(()) => format!("{why}, so the recording continues in a new file."),
            Err(e) => format!("{why} and the recording could not continue: {e}"),
        });
    }

    fn begin(&mut self, request: RecordingRequest) -> Result<(), String> {
        if self.take.is_some() {
            return Err("already recording".into());
        }
        let Some(source) = &self.source else {
            return Err("the mixer has no audio yet".into());
        };
        // Someone asked for a new recording, so an interrupted one no longer matters.
        self.resume = None;
        source.lost.store(false, Ordering::Relaxed);
        let take = Take::create(request, source.rate)?;
        info!(file = %take.path.display(), "recording");
        if let Some(marker) = &self.marker {
            let body = Marker {
                request: take.request.clone(),
                file: take.path.clone(),
            };
            let saved = serde_json::to_vec(&body).map_err(io::Error::from);
            if let Err(e) = saved.and_then(|body| fs::write(marker, body)) {
                warn!("a crash would not resume this recording: {e}");
            }
        }
        self.problem = None;
        self.take = Some(take);
        Ok(())
    }

    fn end(&mut self, problem: Option<String>) {
        let Some(mut take) = self.take.take() else {
            return;
        };
        if let Err(e) = take.complete() {
            // It still plays: the header says the audio runs to the end of the file.
            warn!("could not write the recording's length: {e}");
        }
        info!(file = %take.path.display(), seconds = take.seconds(), "recording ended");
        if let Some(marker) = &self.marker {
            let _ = fs::remove_file(marker);
        }
        if let Some(problem) = problem {
            warn!("{problem}");
            self.problem = Some(problem);
        }
        self.status.store(Arc::new(RecordingStatus {
            active: false,
            seconds: take.seconds(),
            file: Some(take.path),
            problem: self.problem.clone(),
        }));
    }

    /// Empty the ring, into the file when there is one.
    fn drain(&mut self) {
        let Some(source) = &mut self.source else {
            return;
        };
        let samples = source.consumer.slots();
        if let Ok(chunk) = source.consumer.read_chunk(samples) {
            if self.take.is_some() {
                self.bytes.clear();
                let (first, second) = chunk.as_slices();
                for sample in first.iter().chain(second) {
                    self.bytes.extend_from_slice(&to_24_bit(*sample));
                }
            }
            chunk.commit_all();
        }
        let lost = source.lost.swap(false, Ordering::Relaxed);
        let Some(take) = &mut self.take else {
            return;
        };
        if lost {
            warn!("the disk was too slow; some of the recording is missing");
            self.problem =
                Some("The disk was too slow, so part of the recording is missing.".into());
        }
        if let Err(e) = take.write(&self.bytes) {
            let why = if e.kind() == ErrorKind::StorageFull {
                "The disk is full, so the recording stopped.".to_string()
            } else {
                format!("The recording stopped: {e}")
            };
            self.end(Some(why));
        }
    }

    fn publish(&self) {
        let last = self.status.load();
        let next = match &self.take {
            Some(take) => RecordingStatus {
                active: true,
                file: Some(take.path.clone()),
                seconds: take.seconds(),
                problem: self.problem.clone(),
            },
            None => RecordingStatus {
                problem: self.problem.clone(),
                ..RecordingStatus::clone(&last)
            },
        };
        if next != **last {
            self.status.store(Arc::new(next));
        }
    }
}

fn to_24_bit(sample: f32) -> [u8; 3] {
    // A NaN becomes silence.
    let value = (sample.clamp(-1.0, 1.0) as f64 * 8_388_607.0).round() as i32;
    let [_, a, b, c] = value.to_be_bytes();
    [a, b, c]
}

/// One file.
struct Take {
    request: RecordingRequest,
    path: PathBuf,
    file: File,
    rate: f64,
    audio_bytes: u64,
    synced: Instant,
    space_checked: Instant,
}

impl Take {
    fn create(request: RecordingRequest, rate: f64) -> Result<Self, String> {
        let folder = &request.folder;
        if !folder.is_absolute() || !folder.is_dir() {
            return Err(format!("the folder {} was not found", folder.display()));
        }
        let failed = |e: io::Error| format!("cannot record in {}: {e}", folder.display());
        if free_bytes(folder).map_err(failed)? <= RESERVE_BYTES {
            return Err("the disk is full".into());
        }
        let (path, mut file) = create_file(folder, &file_stem(&request.name)).map_err(failed)?;
        file.write_all(&header(rate)).map_err(failed)?;
        let now = Instant::now();
        Ok(Self {
            path,
            file,
            rate,
            request,
            audio_bytes: 0,
            synced: now,
            space_checked: now,
        })
    }

    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        if self.space_checked.elapsed() > SPACE_CHECK {
            self.space_checked = Instant::now();
            // An error here is no reason to stop. A write that fails is.
            if free_bytes(&self.request.folder).is_ok_and(|free| free <= RESERVE_BYTES) {
                return Err(ErrorKind::StorageFull.into());
            }
        }
        if let Err(e) = self.file.write_all(bytes) {
            // Part of it may have been written. Leave only whole frames.
            let _ = self.file.set_len(HEADER_BYTES + self.audio_bytes);
            return Err(e);
        }
        self.audio_bytes += bytes.len() as u64;
        if self.synced.elapsed() > SYNC {
            self.synced = Instant::now();
            // Rust's own sync also waits for the drive to empty its cache, which can take much longer.
            unsafe { libc::fsync(self.file.as_raw_fd()) };
        }
        Ok(())
    }

    /// Replace "to the end of the file" with the length, which some programs prefer.
    fn complete(&mut self) -> io::Result<()> {
        self.file.seek(SeekFrom::Start(SIZE_AT))?;
        // The chunk starts with a four-byte edit count.
        self.file.write_all(&(self.audio_bytes + 4).to_be_bytes())?;
        self.file.sync_all()
    }

    fn seconds(&self) -> f64 {
        (self.audio_bytes / FRAME_BYTES) as f64 / self.rate
    }
}

/// 24-bit big-endian stereo, with an open-ended audio chunk.
fn header(rate: f64) -> Vec<u8> {
    let mut h = Vec::with_capacity(HEADER_BYTES as usize);
    h.extend_from_slice(b"caff");
    h.extend_from_slice(&[0, 1, 0, 0]);
    h.extend_from_slice(b"desc");
    h.extend_from_slice(&32i64.to_be_bytes());
    h.extend_from_slice(&rate.to_be_bytes());
    h.extend_from_slice(b"lpcm");
    for field in [0, FRAME_BYTES as u32, 1, 2, 24] {
        h.extend_from_slice(&field.to_be_bytes());
    }
    h.extend_from_slice(b"data");
    h.extend_from_slice(&(-1i64).to_be_bytes());
    h.extend_from_slice(&0u32.to_be_bytes());
    h
}

/// A room title can hold anything, so make it one safe file name.
fn file_stem(name: &str) -> String {
    let mut stem = String::new();
    for c in name.trim().trim_start_matches('.').chars() {
        let c = if c == '/' || c == ':' || c.is_control() {
            '-'
        } else {
            c
        };
        // A file name has at most 255 bytes, and needs room for a number and the extension.
        if stem.len() + c.len_utf8() > 200 {
            break;
        }
        stem.push(c);
    }
    if stem.trim().is_empty() {
        "Recording".into()
    } else {
        stem
    }
}

/// Never replaces a file: a name that is taken gets a number.
fn create_file(folder: &Path, stem: &str) -> io::Result<(PathBuf, File)> {
    for n in 1..1000 {
        let name = if n == 1 {
            format!("{stem}.caf")
        } else {
            format!("{stem} {n}.caf")
        };
        let path = folder.join(name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(ErrorKind::AlreadyExists.into())
}

fn free_bytes(folder: &Path) -> io::Result<u64> {
    let path = CString::new(folder.as_os_str().as_bytes())?;
    let mut stats: libc::statfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statfs(path.as_ptr(), &mut stats) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(stats.f_bavail * stats.f_bsize as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("lr-rec-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn request(&self, name: &str) -> RecordingRequest {
            RecordingRequest {
                folder: self.0.clone(),
                name: name.into(),
            }
        }

        fn files(&self) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&self.0)
                .unwrap()
                .map(|f| f.unwrap().file_name().into_string().unwrap())
                .filter(|f| f.ends_with(".caf"))
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn play(feed: &mut AirFeed, blocks: usize, value: f32) {
        for _ in 0..blocks {
            feed.write(128, |_| (value, -value));
        }
    }

    #[tokio::test]
    async fn every_sample_reaches_the_file_in_order() {
        let folder = Folder::new("samples");
        let recorder = Recorder::start(None).unwrap();
        let mut feed = recorder.feed(48_000.0);
        play(&mut feed, 10, 0.9);
        recorder.record(folder.request("Show")).await.unwrap();
        let mut n = 0i32;
        for _ in 0..1000 {
            feed.write(128, |_| {
                n += 1;
                (n as f32 / 8_388_607.0, -n as f32 / 8_388_607.0)
            });
            // Wraps the ring part of the way through.
            if n % 25_600 == 0 {
                thread::sleep(TICK);
            }
        }
        recorder.stop().await;

        let status = recorder.status();
        assert!(!status.active);
        assert_eq!(status.problem, None);
        assert_eq!(status.seconds, 128_000.0 / 48_000.0);
        let file = fs::read(status.file.unwrap()).unwrap();
        assert_eq!(file.len() as u64, HEADER_BYTES + 128_000 * FRAME_BYTES);
        let size = i64::from_be_bytes(file[SIZE_AT as usize..][..8].try_into().unwrap());
        assert_eq!(size, 128_000 * 6 + 4);
        let read = |b: &[u8]| i32::from_be_bytes([b[0], b[1], b[2], 0]) >> 8;
        for (i, frame) in file[HEADER_BYTES as usize..].chunks(6).enumerate() {
            assert_eq!(
                read(frame),
                i as i32 + 1,
                "audio from before Record is left out"
            );
            assert_eq!(read(&frame[3..]), -(i as i32 + 1));
        }
    }

    #[tokio::test]
    async fn new_devices_keep_the_file_unless_the_rate_changes() {
        let folder = Folder::new("rate");
        let recorder = Recorder::start(None).unwrap();
        let mut feed = recorder.feed(48_000.0);
        recorder.record(folder.request("Show")).await.unwrap();
        play(&mut feed, 10, 0.1);
        let mut feed = recorder.feed(48_000.0);
        play(&mut feed, 10, 0.1);
        let mut feed = recorder.feed(24_000.0);
        play(&mut feed, 5, 0.1);
        recorder.stop().await;
        assert_eq!(folder.files(), ["Show 2.caf", "Show.caf"]);
        let bytes = |name| fs::metadata(folder.0.join(name)).unwrap().len() - HEADER_BYTES;
        assert_eq!(bytes("Show.caf"), 20 * 128 * FRAME_BYTES);
        assert_eq!(bytes("Show 2.caf"), 5 * 128 * FRAME_BYTES);
        assert!(recorder.status().problem.unwrap().contains("new file"));
    }

    #[tokio::test]
    async fn a_crash_carries_on_in_a_new_file_and_a_stop_does_not() {
        let folder = Folder::new("crash");
        let marker = folder.0.join("marker.json");
        let crashed = Recorder::start(Some(marker.clone())).unwrap();
        let _feed = crashed.feed(48_000.0);
        crashed.record(folder.request("Show")).await.unwrap();
        // A crash leaves the marker, and nothing completes the file.
        std::mem::forget(crashed);

        let again = Recorder::start(Some(marker.clone())).unwrap();
        let _feed = again.feed(48_000.0);
        again.record(folder.request("Other")).await.unwrap_err();
        assert!(again.status().active);
        assert_eq!(folder.files(), ["Show 2.caf", "Show.caf"]);
        again.finish();

        assert!(!marker.exists());
        let later = Recorder::start(Some(marker)).unwrap();
        let _feed = later.feed(48_000.0);
        later.stop().await;
        assert_eq!(later.status(), RecordingStatus::default());
    }

    #[tokio::test]
    async fn a_recording_that_cannot_start_says_why() {
        let folder = Folder::new("refused");
        let recorder = Recorder::start(None).unwrap();
        let no_audio = recorder.record(folder.request("Show")).await;
        assert!(no_audio.unwrap_err().contains("no audio"));
        let _feed = recorder.feed(48_000.0);
        let mut gone = folder.request("Show");
        gone.folder.push("unplugged");
        assert!(recorder
            .record(gone)
            .await
            .unwrap_err()
            .contains("not found"));
        assert!(!recorder.status().active);
    }

    #[test]
    fn a_full_ring_drops_audio_without_stopping_the_mix() {
        let (producer, _consumer) = RingBuffer::new(256);
        let lost = Arc::new(AtomicBool::new(false));
        let mut feed = AirFeed {
            producer,
            lost: lost.clone(),
        };
        let mut mixed = 0;
        for _ in 0..3 {
            feed.write(128, |_| {
                mixed += 1;
                (0.0, 0.0)
            });
        }
        assert_eq!(mixed, 384);
        assert!(lost.load(Ordering::Relaxed));
    }

    #[test]
    fn any_title_makes_one_safe_file_name() {
        assert_eq!(file_stem("AC/DC: live"), "AC-DC- live");
        assert_eq!(file_stem("../../etc"), "-..-etc");
        assert_eq!(file_stem("  "), "Recording");
        assert!(file_stem(&"é".repeat(300)).len() <= 200);
    }
}
