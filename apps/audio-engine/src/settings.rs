//! What the co-host chose, kept on disk so a restarted engine does not reopen a muted mic.

use crate::clips::PLAYERS;
use crate::live::Live;
use crate::mixer::{MixerParams, StripParams, MAX_STRIPS, SAFE_CEILING_DB};
use audio_dsp::DuckingParams;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tracing::warn;

/// +12 dB. The monitor is taken before the limiter, so a runaway gain would reach the headphones.
const MAX_GAIN: f32 = 4.0;
/// Frames in one audio callback. Smaller means less delay and more risk of dropouts.
pub const BUFFER_SIZES: [u32; 4] = [32, 64, 128, 256];
const DEFAULT_BUFFER: u32 = 128;
/// More channels than any interface has.
const MAX_CHANNEL: u32 = 512;
const MAX_NAME: usize = 40;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StripSettings {
    /// What the co-host calls it. Empty shows the input's number.
    pub name: String,
    /// Input on the mic device, counted from 1 as printed on the interface. 0 leaves the strip unused.
    pub input: u32,
    pub gain: f32,
    pub mute: bool,
    pub mix_into_air: bool,
    pub duck_audio: bool,
    pub in_monitor: bool,
}

impl Default for StripSettings {
    fn default() -> Self {
        Self {
            name: String::new(),
            input: 0,
            gain: 1.0,
            mute: false,
            mix_into_air: true,
            duck_audio: true,
            in_monitor: true,
        }
    }
}

/// How far voices push the music down. The defaults are the DJ Mac's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Ducking {
    pub enabled: bool,
    pub threshold_db: f32,
    /// The most the music is turned down, however loud the voice.
    pub max_reduction_db: f32,
    pub release_ms: f32,
    pub attack_ms: f32,
    pub ratio: f32,
    pub knee_db: f32,
    /// Rumble below this does not duck the music.
    pub low_cut_hz: f32,
}

/// More than a voice at full scale reaches with the default threshold, so the default holds nothing back.
const MAX_REDUCTION_DB: f32 = 40.0;

impl Default for Ducking {
    fn default() -> Self {
        let show = DuckingParams::show_defaults();
        Self {
            enabled: true,
            threshold_db: show.threshold_db,
            max_reduction_db: MAX_REDUCTION_DB,
            release_ms: show.release_ms,
            attack_ms: show.attack_ms,
            ratio: show.ratio,
            knee_db: show.knee_db,
            low_cut_hz: show.sidechain_hpf_hz,
        }
    }
}

/// Keeps a saved or sent number usable.
fn keep(value: &mut f32, low: f32, high: f32, normal: f32) {
    *value = if value.is_finite() {
        value.clamp(low, high)
    } else {
        normal
    };
}

/// How loud the broadcast and recordings are. Never the headphones, or what goes to a hardware mixer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Loudness {
    /// Off only stops peaks.
    pub maximize: bool,
    /// The mix is raised until this level lands on the ceiling, as in the maximizer it replaces.
    pub threshold_db: f32,
    pub ceiling_db: f32,
}

impl Default for Loudness {
    /// The DJ Mac's values.
    fn default() -> Self {
        Self {
            maximize: false,
            threshold_db: -3.3,
            ceiling_db: -0.6,
        }
    }
}

impl Loudness {
    fn sanitize(&mut self) {
        let normal = Self::default();
        keep(&mut self.threshold_db, -20.0, 0.0, normal.threshold_db);
        keep(&mut self.ceiling_db, -6.0, -0.1, normal.ceiling_db);
    }

    fn levels(&self) -> (f32, f32) {
        if self.maximize {
            (self.threshold_db, self.ceiling_db)
        } else {
            (SAFE_CEILING_DB, SAFE_CEILING_DB)
        }
    }
}

impl Ducking {
    fn sanitize(&mut self) {
        let normal = Self::default();
        keep(&mut self.threshold_db, -60.0, 0.0, normal.threshold_db);
        let max = &mut self.max_reduction_db;
        keep(max, 0.0, MAX_REDUCTION_DB, normal.max_reduction_db);
        keep(&mut self.release_ms, 50.0, 5_000.0, normal.release_ms);
        keep(&mut self.attack_ms, 0.1, 200.0, normal.attack_ms);
        keep(&mut self.ratio, 1.0, 100.0, normal.ratio);
        keep(&mut self.knee_db, 0.0, 24.0, normal.knee_db);
        keep(&mut self.low_cut_hz, 0.0, 500.0, normal.low_cut_hz);
    }

    fn params(&self) -> DuckingParams {
        DuckingParams {
            bypass: !self.enabled,
            threshold_db: self.threshold_db,
            max_reduction_db: self.max_reduction_db,
            release_ms: self.release_ms,
            attack_ms: self.attack_ms,
            ratio: self.ratio,
            knee_db: self.knee_db,
            sidechain_hpf_hz: self.low_cut_hz,
            ..DuckingParams::show_defaults()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Device name or UID. Empty follows the Mac's default output.
    pub monitor: String,
    /// Device name or UID. Empty follows the Mac's default input.
    pub mic: String,
    pub programme_gain: f32,
    pub programme_mute: bool,
    pub strips: Vec<StripSettings>,
    /// In the order of `clips::PLAYERS`. Their `input` is not used.
    pub clips: Vec<StripSettings>,
    /// Every soundboard tile together. Each tile has its own ducking switch, so this one is not used.
    pub board: StripSettings,
    /// Other devices on the network can play the soundboard.
    pub board_remote: bool,
    pub ducking: Ducking,
    pub loudness: Loudness,
    pub buffer_frames: u32,
    /// A hardware mixer makes the mix. Music goes out to it, and what comes back goes to air.
    /// `monitor` and `mic` are kept for later but not used.
    pub desk: bool,
    /// The interface it is wired to, by name or UID. Everything uses this one device.
    pub desk_interface: String,
    /// The first of two neighbouring outputs that carry the music, counted from 1.
    pub desk_output: u32,
    /// The first of two neighbouring inputs its mix comes back on. 0 until chosen.
    pub desk_return: u32,
    /// A virtual device that gets a copy of what goes on air, by name or UID. Empty for none.
    pub send: String,
}

fn default_clip(player: usize) -> StripSettings {
    StripSettings {
        duck_audio: PLAYERS[player] != "dry",
        ..StripSettings::default()
    }
}

impl Default for Settings {
    fn default() -> Self {
        let mut strips = vec![StripSettings::default(); MAX_STRIPS];
        // Muted, because the Mac's default output may be speakers beside this mic.
        strips[0].input = 1;
        strips[0].mute = true;
        Self {
            monitor: String::new(),
            mic: String::new(),
            programme_gain: 1.0,
            programme_mute: false,
            strips,
            clips: (0..PLAYERS.len()).map(default_clip).collect(),
            board: StripSettings::default(),
            board_remote: false,
            ducking: Ducking::default(),
            loudness: Loudness::default(),
            buffer_frames: DEFAULT_BUFFER,
            desk: false,
            desk_interface: String::new(),
            desk_output: 1,
            desk_return: 0,
            send: String::new(),
        }
    }
}

impl Settings {
    /// Why these settings cannot be used together.
    fn conflict(&self) -> Option<String> {
        if !BUFFER_SIZES.contains(&self.buffer_frames) {
            return Some(format!("the buffer can be {BUFFER_SIZES:?} samples"));
        }
        let back = self.desk_return;
        // The mix would duck the music in it, over and over.
        let mic = self
            .strips
            .iter()
            .find(|s| self.desk && back > 0 && (s.input == back || s.input == back + 1))?;
        Some(format!(
            "Input {} cannot be both a mic and the hardware mixer's mix",
            mic.input
        ))
    }

    /// Anything here reopens the devices or changes what listeners hear.
    fn routing(&self) -> (u32, bool, &str, u32, u32) {
        (
            self.buffer_frames,
            self.desk,
            &self.desk_interface,
            self.desk_output,
            self.desk_return,
        )
    }

    fn sanitize(&mut self) {
        self.strips.resize(MAX_STRIPS, StripSettings::default());
        self.programme_gain = clamp_gain(self.programme_gain);
        self.clips.truncate(PLAYERS.len());
        self.clips
            .extend((self.clips.len()..PLAYERS.len()).map(default_clip));
        let all = self.strips.iter_mut().chain(&mut self.clips);
        for strip in all.chain([&mut self.board]) {
            strip.gain = clamp_gain(strip.gain);
            strip.name = tidy_name(&strip.name);
            strip.input = strip.input.min(MAX_CHANNEL);
        }
        self.ducking.sanitize();
        self.loudness.sanitize();
        self.desk_output = self.desk_output.clamp(1, MAX_CHANNEL);
        self.desk_return = self.desk_return.min(MAX_CHANNEL);
    }

    pub fn wants_mic(&self) -> bool {
        self.strips.iter().any(|s| s.input > 0)
    }

    pub fn mixer_params(&self) -> MixerParams {
        let (limiter_threshold_db, limiter_ceiling_db) = self.loudness.levels();
        let mut params = MixerParams {
            limiter_threshold_db,
            limiter_ceiling_db,
            programme_gain: if self.programme_mute {
                0.0
            } else {
                self.programme_gain
            },
            compressor: self.ducking.params(),
            ..MixerParams::default()
        };
        // The two soundboard sources, in the order of `clips::SOURCES`.
        let board = [false, true].map(|duck_audio| StripSettings {
            duck_audio,
            ..self.board.clone()
        });
        let to = params.strips.iter_mut().chain(&mut params.clips);
        for (to, from) in to.zip(self.strips.iter().chain(&self.clips).chain(&board)) {
            *to = StripParams {
                input: (from.input as usize).checked_sub(1),
                gain: from.gain,
                mute: from.mute,
                mix_into_air: from.mix_into_air,
                duck_audio: from.duck_audio,
                in_monitor: from.in_monitor,
            };
        }
        params
    }
}

/// One line, and short enough for a strip.
fn tidy_name(name: &str) -> String {
    let line = name.replace(char::is_control, " ");
    let short: String = line.trim().chars().take(MAX_NAME).collect();
    short.trim_end().to_string()
}

pub fn clamp_gain(gain: f32) -> f32 {
    if gain.is_finite() {
        gain.clamp(0.0, MAX_GAIN)
    } else {
        1.0
    }
}

/// The one place settings change, so two callers cannot undo each other.
pub struct Controls {
    settings: Mutex<Settings>,
    file: Option<PathBuf>,
    pub params: Arc<Live<MixerParams>>,
}

impl Controls {
    pub fn load(file: Option<PathBuf>) -> Self {
        let mut settings = file.as_deref().and_then(read).unwrap_or_default();
        settings.sanitize();
        if let Some(why) = settings.conflict() {
            warn!("{why}; using the default buffer and no hardware mixer");
            settings.buffer_frames = DEFAULT_BUFFER;
            settings.desk = false;
        }
        Self {
            params: Arc::new(Live::new(settings.mixer_params())),
            settings: Mutex::new(settings),
            file,
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    /// `busy` is true while on air or recording, when the routing must stay as it is.
    pub fn update(&self, busy: bool, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        change(&mut next);
        next.sanitize();
        if next == *settings {
            return Ok(());
        }
        if let Some(why) = next.conflict() {
            return Err(why);
        }
        if busy && next.routing() != settings.routing() {
            return Err("End the broadcast and the recording before changing this".into());
        }
        self.params.store(next.mixer_params());
        if let Some(file) = &self.file {
            if let Err(e) = write_json(file, &next) {
                warn!("could not save engine settings: {e}");
            }
        }
        *settings = next;
        Ok(())
    }
}

fn read(file: &Path) -> Option<Settings> {
    let text = fs::read_to_string(file).ok()?;
    match serde_json::from_str(&text) {
        Ok(settings) => Some(settings),
        Err(e) => {
            warn!("ignoring unreadable engine settings: {e}");
            None
        }
    }
}

/// Never leaves half a file behind.
pub fn write_json(file: &Path, value: &impl Serialize) -> std::io::Result<()> {
    let next = file.with_extension("tmp");
    fs::write(&next, serde_json::to_vec_pretty(value)?)?;
    fs::rename(next, file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_muted_strip_stays_muted_after_a_restart() {
        let file = std::env::temp_dir().join(format!("lr-engine-{}.json", std::process::id()));
        let controls = Controls::load(Some(file.clone()));
        controls
            .update(false, |s| {
                s.mic = "Scarlett".into();
                s.strips[0].gain = 0.5;
                s.strips[1].input = 2;
            })
            .unwrap();
        let again = Controls::load(Some(file.clone()));
        let _ = fs::remove_file(file);
        assert_eq!(again.settings(), controls.settings());
        assert!(
            again.params.load().strips[0].mute,
            "the first mic starts muted"
        );
        assert_eq!(again.params.load().strips[1].input, Some(1));
    }

    #[test]
    fn settings_saved_before_clips_existed_still_load() {
        let mut old: Settings = serde_json::from_str(r#"{"mic":"Scarlett"}"#).unwrap();
        old.clips.clear();
        old.sanitize();
        let ducks: Vec<bool> = old
            .mixer_params()
            .clips
            .iter()
            .map(|c| c.duck_audio)
            .collect();
        // The last two are the soundboard.
        assert_eq!(ducks, [true, true, false, false, true]);
    }

    #[test]
    fn gains_stay_in_a_safe_range() {
        let controls = Controls::load(None);
        controls
            .update(false, |s| {
                s.programme_gain = 1.0e9;
                s.strips[0].gain = f32::NAN;
            })
            .unwrap();
        let settings = controls.settings();
        assert_eq!(settings.programme_gain, MAX_GAIN);
        assert_eq!(settings.strips[0].gain, 1.0);
    }

    #[test]
    fn names_are_one_short_line() {
        let controls = Controls::load(None);
        let name = |typed: &str| {
            controls
                .update(true, |s| s.strips[0].name = typed.into())
                .expect("it can change on air");
            controls.settings().strips[0].name.clone()
        };
        assert_eq!(name("  Zoë\n🎤 "), "Zoë 🎤");
        assert_eq!(name(&"é".repeat(99)).chars().count(), MAX_NAME);
        assert_eq!(name(" "), "");
    }

    #[test]
    fn muted_music_keeps_its_level_for_later() {
        let controls = Controls::load(None);
        let mute = |on: bool| {
            controls
                .update(true, |s| {
                    s.programme_gain = 0.5;
                    s.programme_mute = on;
                })
                .expect("it can change on air");
            controls.params.load().programme_gain
        };
        assert_eq!((mute(true), mute(false)), (0.0, 0.5));
    }

    #[test]
    fn ducking_is_as_before_until_it_is_changed() {
        let old: Settings = serde_json::from_str(r#"{"mic":"Scarlett"}"#).unwrap();
        let (now, before) = (
            old.mixer_params().compressor,
            DuckingParams::show_defaults(),
        );
        assert!(!now.bypass);
        assert_eq!(
            (now.threshold_db, now.ratio, now.attack_ms, now.release_ms),
            (
                before.threshold_db,
                before.ratio,
                before.attack_ms,
                before.release_ms
            )
        );
        assert_eq!(
            (now.knee_db, now.sidechain_hpf_hz),
            (before.knee_db, before.sidechain_hpf_hz)
        );
        assert!(
            now.max_reduction_db > -before.threshold_db,
            "nothing held back"
        );

        let controls = Controls::load(None);
        controls
            .update(true, |s| {
                s.ducking.enabled = false;
                s.ducking.max_reduction_db = 1.0e9;
                s.ducking.threshold_db = f32::NAN;
            })
            .expect("ducking can change on air");
        let saved = controls.settings().ducking;
        assert_eq!((saved.max_reduction_db, saved.threshold_db), (40.0, -31.5));
        assert!(controls.params.load().compressor.bypass);
    }

    #[test]
    fn only_maximize_changes_the_loudness() {
        let controls = Controls::load(None);
        let limits = || {
            let params = controls.params.load();
            (params.limiter_threshold_db, params.limiter_ceiling_db)
        };
        assert_eq!(limits(), (-1.0, -1.0));
        controls
            .update(true, |s| s.loudness.maximize = true)
            .expect("it can change on air");
        assert_eq!(limits(), (-3.3, -0.6));
        controls
            .update(true, |s| {
                s.loudness.threshold_db = -1.0e9;
                s.loudness.ceiling_db = 3.0;
            })
            .unwrap();
        assert_eq!(limits(), (-20.0, -0.1));
    }

    #[test]
    fn changes_from_two_threads_are_all_kept() {
        let controls = Arc::new(Controls::load(None));
        let threads: Vec<_> = (0..MAX_STRIPS)
            .map(|i| {
                let controls = controls.clone();
                std::thread::spawn(move || {
                    for n in 0..200 {
                        controls
                            .update(false, |s| s.strips[i].gain = n as f32 / 100.0)
                            .unwrap();
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert!(controls.settings().strips.iter().all(|s| s.gain == 1.99));
        assert!(controls.params.waiting() == 0);
    }

    #[test]
    fn a_mic_cannot_be_on_the_hardware_mixers_return() {
        let controls = Controls::load(None);
        let desk = |on: bool, back: u32| {
            controls.update(false, |s| {
                s.desk = on;
                s.desk_return = back;
            })
        };
        assert!(desk(true, 1).is_err(), "the first mic is on input 1");
        assert!(!controls.settings().desk);
        assert!(desk(false, 1).is_ok(), "no matter while it is off");
        assert!(desk(true, 3).is_ok());
        for (input, fits) in [(2, true), (3, false), (4, false), (5, true)] {
            let changed = controls.update(false, |s| s.strips[1].input = input);
            assert_eq!(changed.is_ok(), fits, "input {input}");
        }
    }

    #[test]
    fn routing_is_fixed_while_on_air_or_recording() {
        let controls = Controls::load(None);
        assert!(controls.update(true, |s| s.desk = true).is_err());
        assert!(controls.update(true, |s| s.buffer_frames = 64).is_err());
        assert!(controls.update(true, |s| s.programme_gain = 0.5).is_ok());
        assert!(controls.update(false, |s| s.buffer_frames = 64).is_ok());
        assert!(controls.update(false, |s| s.buffer_frames = 100).is_err());
        assert_eq!(controls.settings().buffer_frames, 64);
    }

    #[test]
    fn settings_saved_before_desks_existed_still_load() {
        let old: Settings = serde_json::from_str(r#"{"mic":"Scarlett"}"#).unwrap();
        assert_eq!(
            (old.desk, old.desk_output, old.buffer_frames),
            (false, 1, 128)
        );
    }
}
