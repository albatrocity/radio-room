//! In-process mixer: programme tap, voice strips, ducking, limiter, meters.

use crate::clips::{Frame, SOURCES};
use audio_dsp::{
    db_to_lin, lin_to_db, DuckingParams, Limiter, Loudness, SidechainCompressor, SILENT_LUFS,
};
use std::sync::atomic::{AtomicU32, Ordering};

pub const MAX_STRIPS: usize = 8;
const CLIPS: usize = SOURCES;
pub const ENGINE_RATE: f32 = 48_000.0;
/// How fast a gain or switch takes effect. Long enough that a mute does not click.
const FADE_MS: f32 = 5.0;
/// Meters fall this much per update, so a slow reader still sees short peaks (about 28 dB a second).
const METER_FALL_DB: f32 = 0.3;
const METER_FRAMES: u32 = 512;
/// No sample on air passes this unless a loudness setting says so.
pub const SAFE_CEILING_DB: f32 = -1.0;

#[derive(Debug, Clone, Copy)]
pub struct StripParams {
    /// Mic device input, counted from 0. `None` leaves the strip unused.
    pub input: Option<usize>,
    pub gain: f32,
    pub mute: bool,
    pub mix_into_air: bool,
    pub duck_audio: bool,
    pub in_monitor: bool,
}

impl Default for StripParams {
    fn default() -> Self {
        Self {
            input: None,
            gain: 1.0,
            mute: false,
            mix_into_air: true,
            duck_audio: true,
            in_monitor: true,
        }
    }
}

#[derive(Debug, Clone)]
pub struct MixerParams {
    pub programme_gain: f32,
    pub strips: [StripParams; MAX_STRIPS],
    pub clips: [StripParams; CLIPS],
    pub compressor: DuckingParams,
    /// Air is raised until this level lands on the ceiling, and anything over it is limited.
    pub limiter_threshold_db: f32,
    pub limiter_ceiling_db: f32,
}

impl Default for MixerParams {
    fn default() -> Self {
        let mut strips = [StripParams::default(); MAX_STRIPS];
        strips[0].input = Some(0);
        Self {
            programme_gain: 1.0,
            strips,
            clips: [StripParams::default(); CLIPS],
            compressor: DuckingParams::show_defaults(),
            limiter_threshold_db: SAFE_CEILING_DB,
            limiter_ceiling_db: SAFE_CEILING_DB,
        }
    }
}

#[derive(Debug)]
pub struct SharedMeters {
    pub programme_db: AtomicU32,
    pub voice_db: AtomicU32,
    pub mix_db: AtomicU32,
    pub air_db: AtomicU32,
    pub gain_reduction_db: AtomicU32,
    pub limited_db: AtomicU32,
    pub air_lufs: AtomicU32,
    pub strip_db: [AtomicU32; MAX_STRIPS],
    pub clip_db: [AtomicU32; CLIPS],
    pub io_cycles: AtomicU32,
}

impl Default for SharedMeters {
    fn default() -> Self {
        Self {
            programme_db: AtomicU32::new((-120.0f32).to_bits()),
            voice_db: AtomicU32::new((-120.0f32).to_bits()),
            mix_db: AtomicU32::new((-120.0f32).to_bits()),
            air_db: AtomicU32::new((-120.0f32).to_bits()),
            gain_reduction_db: AtomicU32::new(0.0f32.to_bits()),
            limited_db: AtomicU32::new(0.0f32.to_bits()),
            air_lufs: AtomicU32::new(SILENT_LUFS.to_bits()),
            strip_db: std::array::from_fn(|_| AtomicU32::new((-120.0f32).to_bits())),
            clip_db: std::array::from_fn(|_| AtomicU32::new((-120.0f32).to_bits())),
            io_cycles: AtomicU32::new(0),
        }
    }
}

impl SharedMeters {
    fn store(atom: &AtomicU32, value: f32) {
        atom.store(value.max(-120.0).to_bits(), Ordering::Relaxed);
    }

    fn store_peak(atom: &AtomicU32, peak: f32) {
        Self::store(atom, lin_to_db(peak).max(Self::load(atom) - METER_FALL_DB));
    }

    fn load(atom: &AtomicU32) -> f32 {
        f32::from_bits(atom.load(Ordering::Relaxed))
    }

    pub fn snapshot(&self) -> MeterSnapshot {
        let mut strips = [-120.0; MAX_STRIPS];
        for (i, atom) in self.strip_db.iter().enumerate() {
            strips[i] = Self::load(atom);
        }
        MeterSnapshot {
            programme_db: Self::load(&self.programme_db),
            voice_db: Self::load(&self.voice_db),
            mix_db: Self::load(&self.mix_db),
            air_db: Self::load(&self.air_db),
            gain_reduction_db: Self::load(&self.gain_reduction_db),
            limited_db: Self::load(&self.limited_db),
            air_lufs: Self::load(&self.air_lufs),
            strip_db: strips,
            clip_db: std::array::from_fn(|i| Self::load(&self.clip_db[i])),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct MeterSnapshot {
    pub programme_db: f32,
    pub voice_db: f32,
    pub mix_db: f32,
    pub air_db: f32,
    pub gain_reduction_db: f32,
    pub limited_db: f32,
    pub air_lufs: f32,
    pub strip_db: [f32; MAX_STRIPS],
    pub clip_db: [f32; CLIPS],
}

/// Gains on their way to what the parameters ask for.
#[derive(Clone, Copy, Default)]
struct StripFade {
    level: f32,
    air: f32,
    key: f32,
    monitor: f32,
}

pub struct Mixer {
    sample_rate: f32,
    compressor: SidechainCompressor,
    /// Glides to the chosen settings, because a jump is heard as a click. None before the first block.
    ducking: Option<DuckingParams>,
    /// Works at a ceiling of 1, between two gains, so that threshold and ceiling can both glide.
    limiter: Limiter,
    /// In and out, on their way to the targets.
    limiter_gains: Option<(f32, f32)>,
    limiter_targets: (f32, f32),
    loudness: Loudness,
    lowest_gain: f32,
    fade_coef: f32,
    programme_gain: f32,
    fades: [StripFade; MAX_STRIPS],
    clip_fades: [StripFade; CLIPS],
    peak_prog: f32,
    peak_voice: f32,
    peak_mix: f32,
    peak_air: f32,
    peak_strip: [f32; MAX_STRIPS],
    peak_clip: [f32; CLIPS],
    meter_count: u32,
}

impl Mixer {
    pub fn new(sample_rate: f32) -> Self {
        Self {
            sample_rate,
            compressor: SidechainCompressor::new(sample_rate),
            ducking: None,
            limiter: Limiter::new(sample_rate, 1.0),
            limiter_gains: None,
            limiter_targets: (1.0, 1.0),
            loudness: Loudness::new(sample_rate),
            lowest_gain: 1.0,
            fade_coef: 1.0 - (-1.0 / (FADE_MS / 1000.0 * sample_rate)).exp(),
            programme_gain: 0.0,
            fades: [StripFade::default(); MAX_STRIPS],
            clip_fades: [StripFade::default(); CLIPS],
            peak_prog: 0.0,
            peak_voice: 0.0,
            peak_mix: 0.0,
            peak_air: 0.0,
            peak_strip: [0.0; MAX_STRIPS],
            peak_clip: [0.0; CLIPS],
            meter_count: 0,
        }
    }

    /// Call before the frames of each block. The coefficients here are too slow to work out per frame.
    pub fn begin_block(&mut self, params: &MixerParams) {
        let chosen = &params.compressor;
        let ducking = self.ducking.get_or_insert_with(|| DuckingParams {
            max_reduction_db: allowed_reduction(chosen),
            ..chosen.clone()
        });
        ducking.bypass = false;
        ducking.attack_ms = chosen.attack_ms;
        ducking.release_ms = chosen.release_ms;
        ducking.sidechain_hpf_hz = chosen.sidechain_hpf_hz;
        self.compressor.prepare(self.sample_rate, ducking);
        self.limiter_targets = (
            db_to_lin(-params.limiter_threshold_db),
            db_to_lin(params.limiter_ceiling_db),
        );
    }

    /// Mix one frame. `voices` are mono strip samples, zero for a strip with no working input.
    /// `clips` has one stereo frame from each clip player, and two from the soundboard.
    /// `desk` is the hardware mixer's mix, when one is used. It alone goes to air, and mics are left
    /// out of the monitor, because the hardware mixer adds them.
    /// Returns (monitor_l, monitor_r, air_l, air_r).
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn process_frame(
        &mut self,
        prog_l: f32,
        prog_r: f32,
        voices: &[f32; MAX_STRIPS],
        clips: &[Frame; CLIPS],
        desk: Option<Frame>,
        params: &MixerParams,
        meters: Option<&SharedMeters>,
    ) -> (f32, f32, f32, f32) {
        let coef = self.fade_coef;
        let fade = |now: &mut f32, target: f32| {
            *now += coef * (target - *now);
            *now
        };
        let on = |switch: bool| if switch { 1.0 } else { 0.0 };

        let programme_gain = fade(&mut self.programme_gain, params.programme_gain);
        let prog_l = prog_l * programme_gain;
        let prog_r = prog_r * programme_gain;

        // Voices are mono, placed in the centre.
        let mut key = 0.0f32;
        let mut voice_air = 0.0f32;
        let mut voice_mon = 0.0f32;
        for (i, strip) in params.strips.iter().enumerate() {
            let now = &mut self.fades[i];
            let level = if strip.mute { 0.0 } else { strip.gain };
            let sample = voices[i] * fade(&mut now.level, level);
            self.peak_strip[i] = self.peak_strip[i].max(sample.abs());
            key += sample * fade(&mut now.key, on(strip.duck_audio));
            voice_air += sample * fade(&mut now.air, on(strip.mix_into_air));
            voice_mon += sample * fade(&mut now.monitor, on(strip.in_monitor));
        }

        if desk.is_some() {
            voice_mon = 0.0;
        }
        let (mut key, mut air, mut monitor) = ([key; 2], [voice_air; 2], [voice_mon; 2]);
        for (i, clip) in params.clips.iter().enumerate() {
            let now = &mut self.clip_fades[i];
            let level = fade(&mut now.level, if clip.mute { 0.0 } else { clip.gain });
            let to_key = fade(&mut now.key, on(clip.duck_audio));
            let to_air = fade(&mut now.air, on(clip.mix_into_air));
            let to_monitor = fade(&mut now.monitor, on(clip.in_monitor));
            for (ch, sample) in clips[i].iter().enumerate() {
                let sample = sample * level;
                self.peak_clip[i] = self.peak_clip[i].max(sample.abs());
                key[ch] += sample * to_key;
                air[ch] += sample * to_air;
                monitor[ch] += sample * to_monitor;
            }
        }

        let chosen = &params.compressor;
        let ducking = self.ducking.get_or_insert_with(|| chosen.clone());
        fade(&mut ducking.threshold_db, chosen.threshold_db);
        fade(&mut ducking.ratio, chosen.ratio);
        fade(&mut ducking.knee_db, chosen.knee_db);
        fade(&mut ducking.max_reduction_db, allowed_reduction(chosen));
        let (ducked_l, ducked_r, gr) = self
            .compressor
            .process_frame(prog_l, prog_r, key[0], key[1], ducking);

        let [mix_l, mix_r] = desk.unwrap_or([ducked_l + air[0], ducked_r + air[1]]);
        // The monitor is taken before the limiter, which adds delay.
        let mon_l = ducked_l + monitor[0];
        let mon_r = ducked_r + monitor[1];
        let targets = self.limiter_targets;
        let (gain_in, gain_out) = self.limiter_gains.get_or_insert(targets);
        let (raise, out) = (fade(gain_in, targets.0), fade(gain_out, targets.1));
        let (air_l, air_r) = self.limiter.process_frame(mix_l * raise, mix_r * raise);
        let (air_l, air_r) = (air_l * out, air_r * out);
        self.lowest_gain = self.lowest_gain.min(self.limiter.gain());
        self.loudness.add(air_l, air_r);

        self.peak_prog = self.peak_prog.max(prog_l.abs()).max(prog_r.abs());
        self.peak_voice = self.peak_voice.max(voice_air.abs());
        self.peak_mix = self.peak_mix.max(mix_l.abs()).max(mix_r.abs());
        self.peak_air = self.peak_air.max(air_l.abs()).max(air_r.abs());
        if let Some(meters) = meters {
            self.meter_count += 1;
            if self.meter_count >= METER_FRAMES {
                self.publish(meters, gr);
            }
        }

        (mon_l, mon_r, air_l, air_r)
    }

    fn publish(&mut self, meters: &SharedMeters, gain_reduction_db: f32) {
        SharedMeters::store_peak(&meters.programme_db, self.peak_prog);
        SharedMeters::store_peak(&meters.voice_db, self.peak_voice);
        SharedMeters::store_peak(&meters.mix_db, self.peak_mix);
        SharedMeters::store_peak(&meters.air_db, self.peak_air);
        SharedMeters::store(&meters.gain_reduction_db, gain_reduction_db);
        let limited = -lin_to_db(self.lowest_gain);
        let shown = SharedMeters::load(&meters.limited_db) - METER_FALL_DB;
        SharedMeters::store(&meters.limited_db, limited.max(shown).max(0.0));
        SharedMeters::store(&meters.air_lufs, self.loudness.short_term());
        self.lowest_gain = 1.0;
        for (atom, peak) in meters.strip_db.iter().zip(&mut self.peak_strip) {
            SharedMeters::store_peak(atom, *peak);
            *peak = 0.0;
        }
        for (atom, peak) in meters.clip_db.iter().zip(&mut self.peak_clip) {
            SharedMeters::store_peak(atom, *peak);
            *peak = 0.0;
        }
        self.peak_prog = 0.0;
        self.peak_voice = 0.0;
        self.peak_mix = 0.0;
        self.peak_air = 0.0;
        self.meter_count = 0;
    }
}

/// Off is a reduction of nothing, so that turning it off glides too.
fn allowed_reduction(chosen: &DuckingParams) -> f32 {
    if chosen.bypass {
        0.0
    } else {
        chosen.max_reduction_db
    }
}

const NO_CLIPS: [Frame; CLIPS] = [[0.0; 2]; CLIPS];

type StereoFrames = Vec<(f32, f32)>;

/// File-in, file-out mix used by tests and `--offline`.
pub fn mix_offline(
    programme: &[(f32, f32)],
    voice: &[f32],
    params: &MixerParams,
) -> (StereoFrames, StereoFrames) {
    let mut mixer = Mixer::new(ENGINE_RATE);
    let mut monitor = Vec::with_capacity(programme.len());
    let mut air = Vec::with_capacity(programme.len());
    let mut voices = [0.0f32; MAX_STRIPS];
    for (i, (pl, pr)) in programme.iter().enumerate() {
        if i % 128 == 0 {
            mixer.begin_block(params);
        }
        voices[0] = voice.get(i).copied().unwrap_or(0.0);
        let (ml, mr, al, ar) =
            mixer.process_frame(*pl, *pr, &voices, &NO_CLIPS, None, params, None);
        monitor.push((ml, mr));
        air.push((al, ar));
    }
    (monitor, air)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frames: usize, amp: f32) -> Vec<(f32, f32)> {
        (0..frames).map(|_| (amp, amp)).collect()
    }

    fn voice_tone(frames: usize, amp: f32) -> Vec<f32> {
        (0..frames)
            .map(|i| amp * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / ENGINE_RATE).sin())
            .collect()
    }

    #[test]
    fn talking_ducks_programme_in_the_monitor() {
        let frames = 8_000;
        let programme = tone(frames, 0.5);
        let voice = voice_tone(frames, 0.8);
        let mut params = MixerParams::default();
        // Isolate the programme bus: ducking still keys off the voice.
        params.strips[0].in_monitor = false;
        params.strips[0].mix_into_air = false;
        let (monitor, _) = mix_offline(&programme, &voice, &params);
        let late = monitor[frames - 200..]
            .iter()
            .map(|(l, _)| l.abs())
            .fold(0.0, f32::max);
        assert!(late < 0.2, "ducked programme should be quieter, got {late}");

        params.strips[0].in_monitor = true;
        let (heard, _) = mix_offline(&programme, &voice, &params);
        let with_voice = heard[frames - 200..]
            .iter()
            .map(|(l, _)| l.abs())
            .fold(0.0, f32::max);
        assert!(
            with_voice > late + 0.3,
            "the co-host should still hear their voice, got {with_voice}"
        );
    }

    #[test]
    fn mute_fades_instead_of_clicking() {
        let mut params = MixerParams::default();
        params.compressor.bypass = true;
        let mut mixer = Mixer::new(ENGINE_RATE);
        mixer.begin_block(&params);
        let mut voices = [0.0; MAX_STRIPS];
        voices[0] = 0.5;
        let mut last = 0.0;
        let mut biggest = 0.0f32;
        for i in 0..8_000 {
            params.strips[0].mute = i >= 4_000;
            let (l, ..) = mixer.process_frame(0.0, 0.0, &voices, &NO_CLIPS, None, &params, None);
            biggest = biggest.max((l - last).abs());
            last = l;
        }
        assert!(biggest < 0.005, "mute moved the output by {biggest}");
        assert!(last.abs() < 1.0e-4, "muted voice still heard at {last}");
    }

    #[test]
    fn ducking_changes_on_air_do_not_click() {
        let mut params = MixerParams::default();
        params.compressor.max_reduction_db = 40.0;
        // Only the music is heard.
        params.strips[0].in_monitor = false;
        let mut mixer = Mixer::new(ENGINE_RATE);
        let (mut last, mut biggest) = (0.0f32, 0.0f32);
        let mut settled = Vec::new();
        for i in 0..80_000usize {
            match i {
                20_000 => params.compressor.max_reduction_db = 6.0,
                40_000 => params.compressor.bypass = true,
                60_000 => {
                    params.compressor.bypass = false;
                    params.compressor.threshold_db = 0.0;
                }
                _ => {}
            }
            if i % 128 == 0 {
                mixer.begin_block(&params);
            }
            let mut voices = [0.0; MAX_STRIPS];
            voices[0] = 0.8 * (0.06 * i as f32).sin();
            let (l, ..) = mixer.process_frame(0.5, 0.5, &voices, &NO_CLIPS, None, &params, None);
            if i > 10_000 {
                biggest = biggest.max((l - last).abs());
            }
            last = l;
            if i % 20_000 == 19_999 {
                settled.push(lin_to_db(l / 0.5).round());
            }
        }
        assert!(biggest < 0.005, "a change moved the music by {biggest}");
        assert!(settled[0] < -20.0, "{settled:?}");
        assert_eq!(settled[1..], [-6.0, 0.0, 0.0]);
    }

    #[test]
    fn meters_hold_a_short_peak_long_enough_to_see() {
        let mut params = MixerParams::default();
        params.compressor.bypass = true;
        let mut mixer = Mixer::new(ENGINE_RATE);
        mixer.begin_block(&params);
        let meters = SharedMeters::default();
        let voices = [0.0; MAX_STRIPS];
        for i in 0..7_200 {
            let x = if (2_400..2_410).contains(&i) {
                0.5
            } else {
                0.0
            };
            mixer.process_frame(x, x, &voices, &NO_CLIPS, None, &params, Some(&meters));
        }
        // 100 ms later, about when a console refresh would read it.
        assert!(meters.snapshot().programme_db > -12.0);
    }

    #[test]
    fn muted_strip_does_not_duck() {
        let frames = 8_000;
        let programme = tone(frames, 0.5);
        let voice = voice_tone(frames, 0.9);
        let mut params = MixerParams::default();
        params.strips[0].mute = true;
        let (monitor, _) = mix_offline(&programme, &voice, &params);
        let late = monitor[frames - 1].0.abs();
        assert!(late > 0.4, "muted voice should not duck, got {late}");
    }

    #[test]
    fn clips_stay_stereo_and_duck_the_music() {
        let mut params = MixerParams::default();
        let run = |params: &MixerParams, clips: &[Frame; CLIPS]| {
            let mut mixer = Mixer::new(ENGINE_RATE);
            let mut last = (0.0, 0.0);
            for i in 0..8_000 {
                if i % 128 == 0 {
                    mixer.begin_block(params);
                }
                let (l, r, ..) =
                    mixer.process_frame(0.5, 0.5, &[0.0; MAX_STRIPS], clips, None, params, None);
                last = (l, r);
            }
            last
        };
        let mut theme = NO_CLIPS;
        theme[1] = [0.8, 0.0];
        let (l, r) = run(&params, &theme);
        assert!(r < 0.4, "music under a theme should be quieter, got {r}");
        assert!(
            (l - r - 0.8).abs() < 1.0e-3,
            "a left-only clip leaked right"
        );
        params.clips[1].duck_audio = false;
        let (_, r) = run(&params, &theme);
        assert!(r > 0.49, "ducking was off, got {r}");
    }

    #[test]
    fn with_a_desk_only_its_mix_goes_to_air_and_only_music_goes_out() {
        let params = MixerParams::default();
        let run = |voice: f32, desk: Frame, clip: f32| {
            let mut mixer = Mixer::new(ENGINE_RATE);
            let mut voices = [0.0; MAX_STRIPS];
            let mut clips = NO_CLIPS;
            clips[2] = [clip; 2];
            let mut last = (0.0, 0.0, 0.0, 0.0);
            for i in 0..16_000 {
                if i % 128 == 0 {
                    mixer.begin_block(&params);
                }
                voices[0] =
                    voice * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / ENGINE_RATE).sin();
                last = mixer.process_frame(0.5, 0.5, &voices, &clips, Some(desk), &params, None);
            }
            last
        };
        let quiet = run(0.0, [0.3, -0.2], 0.0);
        assert!((quiet.0 - 0.5).abs() < 1.0e-3, "music out was {}", quiet.0);
        assert!((quiet.2 - 0.3).abs() < 1.0e-6 && (quiet.3 + 0.2).abs() < 1.0e-6);
        // A return that changes does not come out again.
        assert_eq!(run(0.0, [0.0; 2], 0.0).0, quiet.0);
        // Talking ducks the music, and is not in it.
        let talking = run(0.8, [0.0; 2], 0.0);
        assert!(talking.0 < 0.2, "music under a voice was {}", talking.0);
        assert_eq!((talking.2, talking.3), (0.0, 0.0));
        let clip = run(0.0, [0.0; 2], 0.1);
        assert!(clip.0 > 0.05 && clip.2 == 0.0);
        let loud = run(0.0, [2.0; 2], 0.0);
        assert!(loud.2 <= db_to_lin(SAFE_CEILING_DB) + 1.0e-5);
    }

    #[test]
    fn maximizing_raises_air_to_the_ceiling_and_nothing_else() {
        let mut params = MixerParams::default();
        let mut mixer = Mixer::new(ENGINE_RATE);
        let meters = SharedMeters::default();
        let (mut last, mut biggest, mut quiet) = (0.0f32, 0.0f32, 0.0);
        for i in 0..40_000 {
            if i == 10_000 {
                params.limiter_threshold_db = -3.3;
                params.limiter_ceiling_db = -0.6;
            }
            if i % 128 == 0 {
                mixer.begin_block(&params);
            }
            let x = if i < 20_000 { 0.2 } else { 0.8 };
            let voices = [0.0; MAX_STRIPS];
            let (monitor, _, l, _) =
                mixer.process_frame(x, x, &voices, &NO_CLIPS, None, &params, Some(&meters));
            if (5_000..20_000).contains(&i) {
                biggest = biggest.max((l - last).abs());
                assert!((monitor - x).abs() < 1.0e-3, "the headphones changed");
                quiet = l;
            }
            assert!(l <= db_to_lin(-0.6) + 1.0e-5);
            last = l;
        }
        assert!(biggest < 0.001, "turning it on clicked by {biggest}");
        assert!(
            (lin_to_db(quiet / 0.2) - 2.7).abs() < 0.01,
            "raised to {quiet}"
        );
        assert!((lin_to_db(last) + 0.6).abs() < 0.05, "loud was {last}");
        let limited = meters.snapshot().limited_db;
        assert!((limited - (lin_to_db(0.8) + 3.3)).abs() < 0.1, "{limited}");
    }

    #[test]
    fn limiter_keeps_air_under_the_ceiling() {
        let frames = 2_048;
        let programme = tone(frames, 0.9);
        let voice = voice_tone(frames, 0.9);
        let mut params = MixerParams::default();
        params.compressor.bypass = true;
        params.limiter_threshold_db = lin_to_db(0.5);
        params.limiter_ceiling_db = lin_to_db(0.5);
        let (_, air) = mix_offline(&programme, &voice, &params);
        let peak = air
            .iter()
            .map(|(l, r)| l.abs().max(r.abs()))
            .fold(0.0, f32::max);
        assert!(peak <= 0.5 + 1.0e-5, "air peak {peak} passed the ceiling");
    }
}
