use super::*;
use crate::air::AirFeed;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::AtomicU32;

const PASSWORD: &str = "not-a-real-password";

/// A Shoutcast 2 server that can refuse, drop, and stall.
#[derive(Default)]
struct Faults {
    /// Accept the login, but do not answer it with OK.
    refuse: AtomicBool,
    /// Close the current connection.
    drop: AtomicBool,
    /// Keep the connection open without reading from it.
    stall: AtomicBool,
    someone_else: AtomicBool,
    /// Say nobody is on air, whatever is connected.
    disown: AtomicBool,
}

struct FakeStation {
    port: u16,
    faults: Arc<Faults>,
    logins: Arc<AtomicU32>,
    connected: Arc<AtomicBool>,
    audio: Arc<Mutex<Vec<u8>>>,
    titles: Arc<Mutex<Vec<String>>>,
}

impl FakeStation {
    fn open() -> Self {
        let (http, source) = (0..100)
            .find_map(|_| {
                let http = TcpListener::bind("127.0.0.1:0").ok()?;
                let port = http.local_addr().ok()?.port();
                let source = TcpListener::bind(("127.0.0.1", port.checked_add(1)?)).ok()?;
                Some((http, source))
            })
            .expect("two ports in a row");
        let station = Self {
            port: http.local_addr().unwrap().port(),
            faults: Arc::default(),
            logins: Arc::default(),
            connected: Arc::default(),
            audio: Arc::default(),
            titles: Arc::default(),
        };
        let (faults, connected) = (station.faults.clone(), station.connected.clone());
        let titles = station.titles.clone();
        thread::spawn(move || {
            for stream in http.incoming().flatten() {
                answer(stream, &faults, &connected, &titles);
            }
        });
        let (faults, connected) = (station.faults.clone(), station.connected.clone());
        let (logins, audio) = (station.logins.clone(), station.audio.clone());
        thread::spawn(move || {
            for stream in source.incoming().flatten() {
                logins.fetch_add(1, Ordering::SeqCst);
                let _ = listen(stream, &faults, &connected, &audio);
                connected.store(false, Ordering::SeqCst);
            }
        });
        station
    }

    fn request(&self) -> BroadcastRequest {
        BroadcastRequest {
            host: "127.0.0.1".into(),
            port: self.port,
            password: PASSWORD.into(),
            name: "Test".into(),
            force: false,
            resume: false,
        }
    }
}

fn answer(
    mut stream: TcpStream,
    faults: &Faults,
    connected: &AtomicBool,
    titles: &Mutex<Vec<String>>,
) {
    let mut line = String::new();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let _ = reader.read_line(&mut line);
    let mut header = String::new();
    while reader.read_line(&mut header).is_ok_and(|n| n > 2) {
        header.clear();
    }
    let path = line.split(' ').nth(1).unwrap_or("");
    let body = if let Some((_, song)) = path.split_once("&song=") {
        assert!(path.contains(&format!("pass={PASSWORD}&")));
        titles.lock().unwrap().push(song.to_string());
        String::new()
    } else {
        let someone_else = faults.someone_else.load(Ordering::SeqCst);
        let ours = connected.load(Ordering::SeqCst) && !faults.disown.load(Ordering::SeqCst);
        format!(
            r#"{{"currentlisteners":4,"streamstatus":{},"songtitle":"{}"}}"#,
            (someone_else || ours) as u8,
            if someone_else { "Their song" } else { "" }
        )
    };
    let _ = write!(stream, "HTTP/1.0 200 OK\r\n\r\n{body}");
}

fn listen(
    mut stream: TcpStream,
    faults: &Faults,
    connected: &AtomicBool,
    audio: &Mutex<Vec<u8>>,
) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    if line.trim_end() != PASSWORD || faults.refuse.load(Ordering::SeqCst) {
        // Some servers repeat what they were sent.
        return write!(stream, "Invalid password {}\r\n", line.trim_end());
    }
    write!(stream, "OK2\r\nicy-caps:11\r\n\r\n")?;
    while reader.read_line(&mut line)? > 2 {}
    connected.store(true, Ordering::SeqCst);
    stream.set_read_timeout(Some(Duration::from_millis(20)))?;
    let mut part = [0u8; 65_536];
    loop {
        if faults.drop.swap(false, Ordering::SeqCst) {
            return Ok(());
        }
        if faults.stall.load(Ordering::SeqCst) {
            thread::sleep(TICK);
            // A real server gives up too, once it reads the reset.
            if !connected.load(Ordering::SeqCst) {
                return Ok(());
            }
            continue;
        }
        match reader.read(&mut part) {
            Ok(0) => return Ok(()),
            Ok(n) => audio.lock().unwrap().extend_from_slice(&part[..n]),
            Err(e) if waits(&e) => {}
            Err(e) => return Err(e),
        }
    }
}

/// Stands in for ffmpeg: passes the raw audio through, so tests can read it back.
struct FakeEncoder(PathBuf);

impl FakeEncoder {
    fn new(script: &str) -> Self {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let n = COUNT.fetch_add(1, Ordering::SeqCst);
        let path = std::env::temp_dir().join(format!("lr-enc-{}-{n}", std::process::id()));
        std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        Self(path)
    }
}

impl Drop for FakeEncoder {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

struct Show {
    station: FakeStation,
    broadcaster: Arc<Broadcaster>,
    _encoder: FakeEncoder,
}

impl Show {
    fn new(script: &str) -> Self {
        let encoder = FakeEncoder::new(script);
        let mut broadcaster = Broadcaster::new(
            encoder.0.clone(),
            Arc::new(Controls::load(None)),
            Arc::default(),
        );
        broadcaster.timing = Timing {
            stalled: Duration::from_millis(800),
            retry: Duration::from_millis(100),
            long_gone: Duration::from_millis(1500),
            slow_retry: Duration::from_millis(200),
            encoder_stuck: Duration::from_millis(1500),
            stats: Duration::from_millis(200),
            ..TIMING
        };
        Self {
            station: FakeStation::open(),
            broadcaster: Arc::new(broadcaster),
            _encoder: encoder,
        }
    }

    fn live() -> Self {
        let show = Self::new("exec cat");
        show.broadcaster.go_live(show.station.request()).unwrap();
        show
    }

    fn state(&self) -> State {
        self.broadcaster.status().state
    }

    fn until(&self, what: &str, done: impl Fn(&BroadcastStatus) -> bool) {
        let start = Instant::now();
        while !done(&self.broadcaster.status()) {
            let status = self.broadcaster.status();
            assert!(
                start.elapsed().as_secs() < 10,
                "waited for {what}: {status:?}"
            );
            thread::sleep(TICK);
        }
    }

    fn hears_more(&self) {
        let heard = || self.station.audio.lock().unwrap().len();
        let before = heard();
        self.until("audio at the station", |_| heard() > before + 50_000);
    }
}

impl Drop for Show {
    fn drop(&mut self) {
        self.broadcaster.stop();
    }
}

#[test]
fn listeners_get_the_mix_the_title_and_an_end() {
    let show = Show::new("exec cat");
    let mut feed = AirFeed([show.broadcaster.feed(48_000.0)]);
    feed.write(480, |_| (0.9, 0.9));
    show.broadcaster.set_title("Beyoncé | A&B | ".into());
    show.broadcaster.go_live(show.station.request()).unwrap();
    // About 0.4 s, sent in real time.
    let mut n = 0;
    for _ in 0..40 {
        feed.write(480, |_| {
            n += 1;
            (n as f32, -n as f32)
        });
        thread::sleep(Duration::from_millis(10));
    }
    show.until("the title and listeners", |s| {
        s.title == "Beyoncé | A&B | " && s.listeners == Some(4)
    });
    assert_eq!(
        *show.station.titles.lock().unwrap(),
        ["Beyonc%C3%A9%20%7C%20A%26B%20%7C%20"],
        "sent once"
    );
    assert!(show.broadcaster.go_live(show.station.request()).is_err());
    assert_eq!(show.broadcaster.status().problems, [""; 0]);
    // A busy Mac can take a second to start the encoder. What it was given waits for it.
    let heard = || -> Vec<f32> {
        let audio = show.station.audio.lock().unwrap();
        // Silence before and after comes from the gap in the feed.
        audio
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
            .filter(|s| *s != 0.0)
            .collect()
    };
    let expected: Vec<f32> = (1..=n).flat_map(|n| [n as f32, -n as f32]).collect();
    show.until("all of the audio", |_| heard().len() >= expected.len());
    show.broadcaster.stop();
    assert_eq!(show.broadcaster.status(), BroadcastStatus::default());
    show.until("the station to notice", |_| {
        !show.station.connected.load(Ordering::SeqCst)
    });

    assert_eq!(heard(), expected, "audio from before Go Live is left out");
}

#[test]
fn a_dropped_connection_comes_back_with_its_title() {
    let show = Show::live();
    show.broadcaster.set_title("Song".into());
    show.until("the title", |s| s.title == "Song");
    show.station.faults.drop.store(true, Ordering::SeqCst);
    show.until("the drop", |s| s.drops == 1);
    show.until("the way back", |s| s.state == State::Live);
    show.hears_more();
    show.until("the title again", |s| s.title == "Song");
    assert_eq!(show.broadcaster.status().problems, [""; 0]);
}

#[test]
fn a_station_that_stops_reading_is_left_and_joined_again() {
    let show = Show::live();
    show.hears_more();
    show.station.faults.stall.store(true, Ordering::SeqCst);
    show.until("the stall to be noticed", |s| s.drops == 1);
    show.station.faults.stall.store(false, Ordering::SeqCst);
    show.station.connected.store(false, Ordering::SeqCst);
    show.until("the way back", |s| s.state == State::Live);
    show.hears_more();
}

#[test]
fn a_station_that_forgot_us_is_joined_again() {
    let show = Show::live();
    show.station.faults.disown.store(true, Ordering::SeqCst);
    show.until("the station to be believed", |s| s.drops == 1);
    show.station.faults.disown.store(false, Ordering::SeqCst);
    show.until("the way back", |s| s.state == State::Live);
}

#[test]
fn refusals_on_the_way_back_are_tried_again() {
    let show = Show::live();
    show.station.faults.refuse.store(true, Ordering::SeqCst);
    show.station.faults.drop.store(true, Ordering::SeqCst);
    show.until("a refusal", |s| {
        s.problems.iter().any(|p| p.contains("refused"))
    });
    assert_eq!(show.state(), State::Reconnecting);
    show.station.faults.refuse.store(false, Ordering::SeqCst);
    show.until("the way back", |s| s.state == State::Live);
}

#[test]
fn someone_who_took_over_after_a_long_drop_is_left_alone() {
    let show = Show::live();
    show.station.faults.refuse.store(true, Ordering::SeqCst);
    show.station
        .faults
        .someone_else
        .store(true, Ordering::SeqCst);
    show.station.faults.drop.store(true, Ordering::SeqCst);
    show.until("the other broadcaster to be seen", |s| {
        s.problems.iter().any(|p| p.contains("Someone else"))
    });
    let logins = show.station.logins.load(Ordering::SeqCst);
    thread::sleep(Duration::from_millis(600));
    assert_eq!(show.station.logins.load(Ordering::SeqCst), logins);
    show.station.faults.refuse.store(false, Ordering::SeqCst);
    show.station
        .faults
        .someone_else
        .store(false, Ordering::SeqCst);
    show.until("our turn", |s| s.state == State::Live);
}

#[test]
fn going_live_over_someone_else_has_to_be_meant() {
    let show = Show::new("exec cat");
    show.station
        .faults
        .someone_else
        .store(true, Ordering::SeqCst);
    let refusal = show
        .broadcaster
        .go_live(show.station.request())
        .unwrap_err();
    assert!(refusal.can_force && refusal.why.contains("Their song"));
    assert_eq!(show.station.logins.load(Ordering::SeqCst), 0);
    assert_eq!(show.state(), State::Off);
    let mut request = show.station.request();
    request.force = true;
    show.broadcaster.go_live(request).unwrap();
    assert_eq!(show.state(), State::Live);
}

#[test]
fn a_refused_login_is_explained_without_the_password() {
    let show = Show::new("exec cat");
    show.station.faults.refuse.store(true, Ordering::SeqCst);
    let refusal = show
        .broadcaster
        .go_live(show.station.request())
        .unwrap_err();
    assert!(refusal.why.contains("Invalid password"), "{}", refusal.why);
    assert!(!refusal.why.contains(PASSWORD));
    assert!(!refusal.can_force);
    assert_eq!(show.state(), State::Off);

    let mut nowhere = show.station.request();
    // Nothing listens on this port.
    nowhere.port = 1;
    assert!(show.broadcaster.go_live(nowhere).unwrap_err().can_force);
}

#[test]
fn checking_the_login_puts_nothing_on_air() {
    let show = Show::new("exec cat");
    let check = || show.broadcaster.check(show.station.request());
    let logins = || show.station.logins.load(Ordering::SeqCst);
    check().unwrap();
    assert_eq!((show.state(), logins()), (State::Off, 1));
    assert!(!show.station.connected.load(Ordering::SeqCst));
    assert!(show.station.audio.lock().unwrap().is_empty());

    show.station.faults.refuse.store(true, Ordering::SeqCst);
    let refusal = check().unwrap_err();
    assert!(refusal.why.contains("Invalid password") && !refusal.why.contains(PASSWORD));
    show.station.faults.refuse.store(false, Ordering::SeqCst);

    // Someone else's show is not touched.
    let before = logins();
    show.station
        .faults
        .someone_else
        .store(true, Ordering::SeqCst);
    assert!(check().unwrap_err().why.contains("Their song"));
    assert_eq!(logins(), before);
    show.station
        .faults
        .someone_else
        .store(false, Ordering::SeqCst);

    // Checked, then live: the station is free again.
    check().unwrap();
    show.broadcaster.go_live(show.station.request()).unwrap();
    assert_eq!(check().unwrap_err().why, "already on air");
}

#[test]
fn a_resumed_broadcast_waits_for_the_station_to_let_go() {
    let show = Show::new("exec cat");
    show.station.faults.refuse.store(true, Ordering::SeqCst);
    let mut request = show.station.request();
    request.resume = true;
    show.broadcaster.go_live(request).unwrap();
    show.until("a refusal", |s| !s.problems.is_empty());
    assert_eq!(show.state(), State::Connecting);
    show.station.faults.refuse.store(false, Ordering::SeqCst);
    show.until("the way back", |s| s.state == State::Live);
}

#[test]
fn an_encoder_that_dies_or_hangs_does_not_drop_the_connection() {
    let show = Show::live();
    show.hears_more();
    let air = show.broadcaster.now.lock().unwrap().clone().unwrap();
    let pid = || air.encoder.lock().unwrap().as_ref().map(|c| c.id() as i32);
    for signal in [libc::SIGKILL, libc::SIGSTOP] {
        let before = pid().unwrap();
        unsafe { libc::kill(before, signal) };
        show.until("another encoder", |_| {
            pid().is_some_and(|now| now != before)
        });
        show.hears_more();
        show.until("the problem to clear", |s| s.problems.is_empty());
    }
    assert_eq!(show.broadcaster.status().drops, 0);
    assert_eq!(show.station.logins.load(Ordering::SeqCst), 1);
}

#[test]
fn an_encoder_that_never_works_is_reported_and_not_started_over_and_over() {
    let show = Show::new("echo x >> \"$0.count\"; exit 1");
    show.broadcaster.go_live(show.station.request()).unwrap();
    show.until("the problem", |s| !s.problems.is_empty());
    thread::sleep(Duration::from_secs(2));
    assert!(!show.broadcaster.status().problems.is_empty());
    let count = show._encoder.0.with_extension("count");
    let starts = std::fs::read_to_string(&count).unwrap().lines().count();
    let _ = std::fs::remove_file(count);
    assert!((2..8).contains(&starts), "{starts}");
}

#[test]
fn stopping_does_not_wait_for_a_station_that_is_gone() {
    let show = Show::live();
    show.station.faults.refuse.store(true, Ordering::SeqCst);
    show.station.faults.drop.store(true, Ordering::SeqCst);
    show.until("the drop", |s| s.drops == 1);
    let start = Instant::now();
    show.broadcaster.stop();
    assert!(start.elapsed() < Duration::from_secs(1));
    show.broadcaster.stop();
    assert_eq!(show.state(), State::Off);
}

#[test]
fn silence_is_noticed() {
    let start = Instant::now();
    let at = |seconds| start + Duration::from_secs(seconds);
    let mut silence = Silence::new(start);
    let mut check = |seconds, air, mic: Option<f32>| {
        let mut mics = [None; MAX_STRIPS];
        mics[1] = mic.map(|level| (2, level));
        silence.check(at(seconds), &TIMING, air, false, mics).len()
    };
    assert_eq!(check(14, -120.0, None), 0);
    assert_eq!(check(16, -120.0, None), 1, "the mix");
    assert_eq!(check(17, -20.0, Some(-120.0)), 0);
    assert_eq!(
        check(70, -20.0, Some(-120.0)),
        0,
        "on for less than a minute"
    );
    assert_eq!(check(78, -20.0, Some(-120.0)), 1, "the mic");
    assert_eq!(check(79, -20.0, Some(-30.0)), 0);
    assert_eq!(check(500, -20.0, Some(-120.0)), 0, "heard once is enough");
    check(501, -20.0, None);
    assert_eq!(
        check(502, -20.0, Some(-120.0)),
        0,
        "starts over after a mute"
    );
    assert_eq!(check(563, -20.0, Some(-120.0)), 1);
}
