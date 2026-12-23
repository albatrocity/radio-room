//! Linked-stereo look-ahead peak limiter. Monitor is taken before this stage.

use crate::compressor::time_constant_coef;

/// About 5 ms at 48 kHz. Much shorter, and the gain follows each wave of a bass note, which distorts it.
const LOOKAHEAD: usize = 256;
/// Recovery after one short peak.
const RELEASE_MS: f32 = 50.0;
/// How a run of peaks builds up a slower recovery, so the gain holds steady under a loud passage.
const HOLD_ATTACK_MS: f32 = 200.0;
const HOLD_RELEASE_MS: f32 = 500.0;

/// Peak limiter with a short look-ahead. No output sample may pass `ceiling`.
///
/// The gain eases down across the look-ahead instead of stepping, because a step is heard as a click.
/// Each output sample is scaled by an average of gains that were all low enough for that sample.
#[derive(Debug, Clone)]
pub struct Limiter {
    ceiling: f32,
    delay: [(f32, f32); LOOKAHEAD],
    needed: [f32; LOOKAHEAD],
    gains: [f32; LOOKAHEAD],
    gain_sum: f64,
    write: usize,
    /// The lowest of `needed`.
    lowest: f32,
    gain: f32,
    /// Where the gain recovers to. It sinks while peaks keep coming.
    hold: f32,
    release_coef: f32,
    hold_attack_coef: f32,
    hold_release_coef: f32,
}

impl Limiter {
    pub fn new(sample_rate: f32, ceiling: f32) -> Self {
        let mut limiter = Self {
            ceiling: 1.0,
            delay: [(0.0, 0.0); LOOKAHEAD],
            needed: [1.0; LOOKAHEAD],
            gains: [1.0; LOOKAHEAD],
            gain_sum: LOOKAHEAD as f64,
            write: 0,
            lowest: 1.0,
            gain: 1.0,
            hold: 1.0,
            release_coef: 0.0,
            hold_attack_coef: 0.0,
            hold_release_coef: 0.0,
        };
        limiter.prepare(sample_rate, ceiling);
        limiter
    }

    /// Call once per block.
    pub fn prepare(&mut self, sample_rate: f32, ceiling: f32) {
        self.ceiling = ceiling.clamp(0.01, 1.0);
        let rate = sample_rate.max(1.0);
        self.release_coef = time_constant_coef(RELEASE_MS, rate);
        self.hold_attack_coef = time_constant_coef(HOLD_ATTACK_MS, rate);
        self.hold_release_coef = time_constant_coef(HOLD_RELEASE_MS, rate);
    }

    /// How late the output is.
    pub fn delay_frames(&self) -> usize {
        LOOKAHEAD - 1
    }

    /// How much the newest samples are turned down, from 1 for not at all.
    pub fn gain(&self) -> f32 {
        self.gain
    }

    /// Process one stereo frame. Returns the delayed, limited sample.
    #[inline]
    pub fn process_frame(&mut self, left: f32, right: f32) -> (f32, f32) {
        let peak = left.abs().max(right.abs());
        self.delay[self.write] = (left, right);
        let needed = if peak > self.ceiling {
            self.ceiling / peak
        } else {
            1.0
        };
        let leaving = std::mem::replace(&mut self.needed[self.write], needed);
        if needed <= self.lowest {
            self.lowest = needed;
        } else if leaving <= self.lowest {
            self.lowest = self.needed.iter().copied().fold(1.0, f32::min);
        }

        let hold_coef = if self.lowest < self.hold {
            self.hold_attack_coef
        } else {
            self.hold_release_coef
        };
        self.hold += hold_coef * (self.lowest - self.hold);
        let target = self.lowest.min(self.hold);
        self.gain = self
            .lowest
            .min(self.gain + self.release_coef * (target - self.gain));
        self.gain_sum += self.gain as f64 - self.gains[self.write] as f64;
        self.gains[self.write] = self.gain;

        self.write = (self.write + 1) % LOOKAHEAD;
        let gain = (self.gain_sum / LOOKAHEAD as f64) as f32;
        let (l, r) = self.delay[self.write];
        // Only rounding, or a ceiling lowered a moment ago, can reach the clamp.
        (
            (l * gain).clamp(-self.ceiling, self.ceiling),
            (r * gain).clamp(-self.ceiling, self.ceiling),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_sample_passes_the_ceiling() {
        let ceiling = 0.5;
        let mut limiter = Limiter::new(48_000.0, ceiling);
        let mut max_peak = 0.0f32;
        for i in 0..4_800 {
            let x = if i % 100 < 10 { 1.2 } else { 0.2 };
            let (l, r) = limiter.process_frame(x, -x);
            max_peak = max_peak.max(l.abs()).max(r.abs());
        }
        assert!(
            max_peak <= ceiling + 1.0e-6,
            "peak {max_peak} exceeded ceiling {ceiling}"
        );
    }

    #[test]
    fn quiet_signal_is_unchanged_after_lookahead() {
        let mut limiter = Limiter::new(48_000.0, 0.89);
        let mut last = (0.0, 0.0);
        for _ in 0..LOOKAHEAD + 8 {
            last = limiter.process_frame(0.1, -0.05);
        }
        assert!((last.0 - 0.1).abs() < 1.0e-5);
        assert!((last.1 + 0.05).abs() < 1.0e-5);
    }

    #[test]
    fn delay_is_steady_from_the_first_sample() {
        let mut limiter = Limiter::new(48_000.0, 0.89);
        let delay = limiter.delay_frames();
        let out: Vec<f32> = (0..300)
            .map(|i| limiter.process_frame(i as f32 / 1000.0, 0.0).0)
            .collect();
        for (i, x) in out.iter().enumerate() {
            let expected = i.saturating_sub(delay) as f32 / 1000.0;
            assert!(
                (x - expected).abs() < 1.0e-5,
                "sample {i}: {x} not {expected}"
            );
        }
    }

    /// Pushed 6 dB into the ceiling all the time, the limiter may turn a bass note down but not bend it.
    #[test]
    fn steady_limiting_keeps_bass_clean() {
        let rate = 48_000.0;
        let mut limiter = Limiter::new(rate, 1.0);
        let wave = |i: usize| (2.0 * std::f64::consts::PI * 50.0 * i as f64 / 48_000.0).sin();
        let out: Vec<f64> = (0..96_000)
            .map(|i| limiter.process_frame(2.0 * wave(i) as f32, 0.0).0 as f64)
            .collect();
        // The last second, less the part of it that is the same note.
        let (mut sin, mut cos) = (0.0, 0.0);
        for (i, y) in out.iter().enumerate().skip(48_000) {
            sin += y * wave(i) / 24_000.0;
            cos += y * wave(i + 240) / 24_000.0;
        }
        let mut distortion = 0.0;
        for (i, y) in out.iter().enumerate().skip(48_000) {
            distortion += (y - sin * wave(i) - cos * wave(i + 240)).powi(2) / 24_000.0;
        }
        let db = 10.0 * (distortion / (sin * sin + cos * cos)).log10();
        assert!(db < -65.0, "distortion was {db:.1} dB");
    }

    #[test]
    fn one_hit_does_not_hold_the_music_down() {
        let mut limiter = Limiter::new(48_000.0, 1.0);
        let mut out = 0.0;
        for i in 0..20_000 {
            let hit = (5_000..5_240).contains(&i);
            out = limiter.process_frame(if hit { 1.6 } else { 0.2 }, 0.0).0;
            if i == 5_240 + LOOKAHEAD + 9_600 {
                break;
            }
        }
        assert!(
            out > 0.2 * 0.96,
            "200 ms after a hit the music was at {out}"
        );
    }

    #[test]
    fn a_sudden_peak_does_not_step_the_gain() {
        let mut limiter = Limiter::new(48_000.0, 0.5);
        let mut last = 0.0f32;
        let mut biggest = 0.0f32;
        for i in 0..2_000 {
            // A steady level on the left shows the gain. The peak is only on the right.
            let right = if i == 1_000 { 1.0 } else { 0.0 };
            let (l, _) = limiter.process_frame(0.4, right);
            if i > LOOKAHEAD {
                biggest = biggest.max((l - last).abs());
            }
            last = l;
        }
        assert!(
            biggest < 0.005,
            "gain moved the output by {biggest} in one sample"
        );
    }
}
