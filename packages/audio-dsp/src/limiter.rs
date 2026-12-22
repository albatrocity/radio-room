//! Linked-stereo look-ahead peak limiter. Monitor is taken before this stage.

use crate::compressor::{db_to_lin, time_constant_coef};

const LOOKAHEAD: usize = 64;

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
    gain: f32,
    release_coef: f32,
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
            gain: 1.0,
            release_coef: 0.0,
        };
        limiter.prepare(sample_rate, ceiling);
        limiter
    }

    /// Call once per block.
    pub fn prepare(&mut self, sample_rate: f32, ceiling: f32) {
        self.ceiling = ceiling.clamp(0.01, 1.0);
        // About 50 ms to recover after a peak.
        self.release_coef = time_constant_coef(50.0, sample_rate.max(1.0));
    }

    /// How late the output is.
    pub fn delay_frames(&self) -> usize {
        LOOKAHEAD - 1
    }

    /// Process one stereo frame. Returns the delayed, limited sample.
    #[inline]
    pub fn process_frame(&mut self, left: f32, right: f32) -> (f32, f32) {
        let peak = left.abs().max(right.abs());
        self.delay[self.write] = (left, right);
        self.needed[self.write] = if peak > self.ceiling {
            self.ceiling / peak
        } else {
            1.0
        };

        let target = self.needed.iter().copied().fold(1.0, f32::min);
        self.gain = target.min(self.gain + self.release_coef * (target - self.gain));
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

/// Default air ceiling: about −1 dBFS, matching the Stage 0 mix spike.
pub fn default_ceiling() -> f32 {
    db_to_lin(-1.0)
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

    #[test]
    fn a_sudden_peak_does_not_step_the_gain() {
        let mut limiter = Limiter::new(48_000.0, 0.5);
        let mut last = 0.0f32;
        let mut biggest = 0.0f32;
        for i in 0..2_000 {
            // A steady level on the left shows the gain. The peak is only on the right.
            let right = if i == 1_000 { 1.0 } else { 0.0 };
            let (l, _) = limiter.process_frame(0.4, right);
            if i > 200 {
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
