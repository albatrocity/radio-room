//! What the co-host chose, kept on disk so a restarted engine does not reopen a muted mic.

use crate::clips::PLAYERS;
use crate::live::Live;
use crate::mixer::{MixerParams, StripParams, MAX_STRIPS};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tracing::warn;

/// +12 dB. The monitor is taken before the limiter, so a runaway gain would reach the headphones.
const MAX_GAIN: f32 = 4.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StripSettings {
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
            input: 0,
            gain: 1.0,
            mute: false,
            mix_into_air: true,
            duck_audio: true,
            in_monitor: true,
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
    pub strips: Vec<StripSettings>,
    /// In the order of `clips::PLAYERS`. Their `input` is not used.
    pub clips: Vec<StripSettings>,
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
            strips,
            clips: (0..PLAYERS.len()).map(default_clip).collect(),
        }
    }
}

impl Settings {
    fn sanitize(&mut self) {
        self.strips.resize(MAX_STRIPS, StripSettings::default());
        self.programme_gain = clamp_gain(self.programme_gain);
        self.clips.truncate(PLAYERS.len());
        self.clips
            .extend((self.clips.len()..PLAYERS.len()).map(default_clip));
        for strip in self.strips.iter_mut().chain(&mut self.clips) {
            strip.gain = clamp_gain(strip.gain);
        }
    }

    pub fn wants_mic(&self) -> bool {
        self.strips.iter().any(|s| s.input > 0)
    }

    pub fn mixer_params(&self) -> MixerParams {
        let mut params = MixerParams {
            programme_gain: self.programme_gain,
            ..MixerParams::default()
        };
        let to = params.strips.iter_mut().chain(&mut params.clips);
        for (to, from) in to.zip(self.strips.iter().chain(&self.clips)) {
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

fn clamp_gain(gain: f32) -> f32 {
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
        Self {
            params: Arc::new(Live::new(settings.mixer_params())),
            settings: Mutex::new(settings),
            file,
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn update(&self, change: impl FnOnce(&mut Settings)) {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        change(&mut next);
        next.sanitize();
        if next == *settings {
            return;
        }
        self.params.store(next.mixer_params());
        if let Some(file) = &self.file {
            if let Err(e) = write(file, &next) {
                warn!("could not save engine settings: {e}");
            }
        }
        *settings = next;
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

fn write(file: &Path, settings: &Settings) -> std::io::Result<()> {
    let next = file.with_extension("tmp");
    fs::write(&next, serde_json::to_vec_pretty(settings)?)?;
    fs::rename(next, file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_muted_strip_stays_muted_after_a_restart() {
        let file = std::env::temp_dir().join(format!("lr-engine-{}.json", std::process::id()));
        let controls = Controls::load(Some(file.clone()));
        controls.update(|s| {
            s.mic = "Scarlett".into();
            s.strips[0].gain = 0.5;
            s.strips[1].input = 2;
        });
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
        assert_eq!(ducks, [true, true, false]);
    }

    #[test]
    fn gains_stay_in_a_safe_range() {
        let controls = Controls::load(None);
        controls.update(|s| {
            s.programme_gain = 1.0e9;
            s.strips[0].gain = f32::NAN;
        });
        let settings = controls.settings();
        assert_eq!(settings.programme_gain, MAX_GAIN);
        assert_eq!(settings.strips[0].gain, 1.0);
    }

    #[test]
    fn changes_from_two_threads_are_all_kept() {
        let controls = Arc::new(Controls::load(None));
        let threads: Vec<_> = (0..MAX_STRIPS)
            .map(|i| {
                let controls = controls.clone();
                std::thread::spawn(move || {
                    for n in 0..200 {
                        controls.update(|s| s.strips[i].gain = n as f32 / 100.0);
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
}
