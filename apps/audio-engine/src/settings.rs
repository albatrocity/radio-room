//! What the co-host chose, kept on disk so a restarted engine does not reopen a muted mic.

use crate::mixer::{MixerParams, StripParams, MAX_STRIPS};
use arc_swap::ArcSwap;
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
        }
    }
}

impl Settings {
    fn sanitize(&mut self) {
        self.strips.resize(MAX_STRIPS, StripSettings::default());
        self.programme_gain = clamp_gain(self.programme_gain);
        for strip in &mut self.strips {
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
        for (to, from) in params.strips.iter_mut().zip(&self.strips) {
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

/// Parameters the audio callback reads without locking.
///
/// A callback can be the last to let go of a replaced value, and freeing memory there can cause a
/// dropout. Replaced values are kept here until no callback holds them, and are freed by the writer.
pub struct LiveParams {
    current: ArcSwap<MixerParams>,
    replaced: Mutex<Vec<Arc<MixerParams>>>,
}

impl LiveParams {
    pub fn new(params: MixerParams) -> Self {
        Self {
            current: ArcSwap::from_pointee(params),
            replaced: Mutex::new(Vec::new()),
        }
    }

    pub fn load(&self) -> arc_swap::Guard<Arc<MixerParams>> {
        self.current.load()
    }

    fn store(&self, params: MixerParams) {
        let old = self.current.swap(Arc::new(params));
        let mut replaced = self.replaced.lock().unwrap();
        replaced.push(old);
        replaced.retain(|p| Arc::strong_count(p) > 1);
    }
}

/// The one place settings change, so two callers cannot undo each other.
pub struct Controls {
    settings: Mutex<Settings>,
    file: Option<PathBuf>,
    pub params: Arc<LiveParams>,
}

impl Controls {
    pub fn load(file: Option<PathBuf>) -> Self {
        let mut settings = file.as_deref().and_then(read).unwrap_or_default();
        settings.sanitize();
        Self {
            params: Arc::new(LiveParams::new(settings.mixer_params())),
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
        assert!(controls.params.replaced.lock().unwrap().is_empty());
    }

    #[test]
    fn a_reader_never_frees_replaced_params() {
        let live = LiveParams::new(MixerParams::default());
        let held = live.load();
        live.store(MixerParams::default());
        assert_eq!(live.replaced.lock().unwrap().len(), 1);
        drop(held);
        live.store(MixerParams::default());
        assert!(live.replaced.lock().unwrap().is_empty());
    }
}
