//! In-process mixer: programme tap, voice strips, ducking, limiter, meters.

use crate::clips::{Frame, PLAYERS};
use audio_dsp::{default_ceiling, lin_to_db, DuckingParams, Limiter, SidechainCompressor};
use std::sync::atomic::{AtomicU32, Ordering};

pub const MAX_STRIPS: usize = 8;
const CLIPS: usize = PLAYERS.len();
pub const ENGINE_RATE: f32 = 48_000.0;
/// How fast a gain or switch takes effect. Long enough that a mute does not click.
const FADE_MS: f32 = 5.0;
/// Meters fall this much per update, so a slow reader still sees short peaks (about 28 dB a second).
const METER_FALL_DB: f32 = 0.3;
const METER_FRAMES: u32 = 512;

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
    pub limiter_ceiling: f32,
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
            limiter_ceiling: default_ceiling(),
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
    limiter: Limiter,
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
            limiter: Limiter::new(sample_rate, default_ceiling()),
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
        self.compressor
            .prepare(self.sample_rate, &params.compressor);
        self.limiter
            .prepare(self.sample_rate, params.limiter_ceiling);
    }

    /// Mix one frame. `voices` are mono strip samples, zero for a strip with no working input.
    /// `clips` has one stereo frame from each clip player.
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

        let (ducked_l, ducked_r, gr) =
            self.compressor
                .process_frame(prog_l, prog_r, key[0], key[1], &params.compressor);

        let [mix_l, mix_r] = desk.unwrap_or([ducked_l + air[0], ducked_r + air[1]]);
        // The monitor is taken before the limiter, which adds delay.
        let mon_l = ducked_l + monitor[0];
        let mon_r = ducked_r + monitor[1];
        let (air_l, air_r) = self.limiter.process_frame(mix_l, mix_r);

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
        let (l, r) = run(&params, &[[0.0; 2], [0.8, 0.0], [0.0; 2]]);
        assert!(r < 0.4, "music under a theme should be quieter, got {r}");
        assert!(
            (l - r - 0.8).abs() < 1.0e-3,
            "a left-only clip leaked right"
        );
        params.clips[1].duck_audio = false;
        let (_, r) = run(&params, &[[0.0; 2], [0.8, 0.0], [0.0; 2]]);
        assert!(r > 0.49, "ducking was off, got {r}");
    }

    #[test]
    fn with_a_desk_only_its_mix_goes_to_air_and_only_music_goes_out() {
        let params = MixerParams::default();
        let run = |voice: f32, desk: Frame, clip: f32| {
            let mut mixer = Mixer::new(ENGINE_RATE);
            let mut voices = [0.0; MAX_STRIPS];
            let clips = [[0.0; 2], [0.0; 2], [clip; 2]];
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
        assert_eq!((quiet.2, quiet.3), (0.3, -0.2));
        // A return that changes does not come out again.
        assert_eq!(run(0.0, [0.0; 2], 0.0).0, quiet.0);
        // Talking ducks the music, and is not in it.
        let talking = run(0.8, [0.0; 2], 0.0);
        assert!(talking.0 < 0.2, "music under a voice was {}", talking.0);
        assert_eq!((talking.2, talking.3), (0.0, 0.0));
        let clip = run(0.0, [0.0; 2], 0.1);
        assert!(clip.0 > 0.05 && clip.2 == 0.0);
        let loud = run(0.0, [2.0; 2], 0.0);
        assert!(loud.2 <= default_ceiling() + 1.0e-5);
    }

    #[test]
    fn limiter_keeps_air_under_the_ceiling() {
        let frames = 2_048;
        let programme = tone(frames, 0.9);
        let voice = voice_tone(frames, 0.9);
        let mut params = MixerParams::default();
        params.compressor.bypass = true;
        params.limiter_ceiling = 0.5;
        let (_, air) = mix_offline(&programme, &voice, &params);
        let peak = air
            .iter()
            .map(|(l, r)| l.abs().max(r.abs()))
            .fold(0.0, f32::max);
        assert!(peak <= 0.5 + 1.0e-5, "air peak {peak} passed the ceiling");
    }
}
