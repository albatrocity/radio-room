//! Short-term loudness (ITU-R BS.1770 / EBU R128): how loud the last 3 seconds sound, in LUFS.

use std::f64::consts::PI;

/// 100 ms steps in the 3-second window.
const STEPS: usize = 30;
pub const SILENT_LUFS: f32 = -120.0;

#[derive(Debug, Clone, Copy, Default)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// The standard gives its filter for 48 kHz only. These are the analogue values behind it, so other
/// rates work too.
fn shelf(sample_rate: f64) -> Biquad {
    let k = (PI * 1_681.974_450_955_533 / sample_rate).tan();
    let q = 0.707_175_236_955_419_6;
    let high = 10f64.powf(3.999_843_853_973_347 / 20.0);
    let band = high.powf(0.499_666_774_154_541_6);
    let a0 = 1.0 + k / q + k * k;
    Biquad {
        b: [
            (high + band * k / q + k * k) / a0,
            2.0 * (k * k - high) / a0,
            (high - band * k / q + k * k) / a0,
        ],
        a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
        z: [0.0; 2],
    }
}

fn high_pass(sample_rate: f64) -> Biquad {
    let k = (PI * 38.135_470_876_024_44 / sample_rate).tan();
    let q = 0.500_327_037_323_877_3;
    let a0 = 1.0 + k / q + k * k;
    Biquad {
        b: [1.0, -2.0, 1.0],
        a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
        z: [0.0; 2],
    }
}

#[derive(Debug, Clone)]
pub struct Loudness {
    filters: [[Biquad; 2]; 2],
    step_frames: usize,
    frames: usize,
    sum: f64,
    steps: [f64; STEPS],
    next: usize,
    filled: usize,
}

impl Loudness {
    pub fn new(sample_rate: f32) -> Self {
        let rate = sample_rate.max(8_000.0) as f64;
        Self {
            filters: [[shelf(rate), high_pass(rate)]; 2],
            step_frames: (rate / 10.0) as usize,
            frames: 0,
            sum: 0.0,
            steps: [0.0; STEPS],
            next: 0,
            filled: 0,
        }
    }

    #[inline]
    pub fn add(&mut self, left: f32, right: f32) {
        for (sample, [shelf, high_pass]) in [left, right].into_iter().zip(&mut self.filters) {
            // One bad sample would stay in the filters for good.
            let sample = if sample.is_finite() {
                sample as f64
            } else {
                0.0
            };
            let y = high_pass.process(shelf.process(sample));
            self.sum += y * y;
        }
        self.frames += 1;
        if self.frames == self.step_frames {
            self.steps[self.next] = self.sum / self.frames as f64;
            self.next = (self.next + 1) % STEPS;
            self.filled = (self.filled + 1).min(STEPS);
            self.frames = 0;
            self.sum = 0.0;
        }
    }

    pub fn short_term(&self) -> f32 {
        let power = self.steps.iter().sum::<f64>() / self.filled.max(1) as f64;
        if power <= 1.0e-12 {
            return SILENT_LUFS;
        }
        (-0.691 + 10.0 * power.log10()) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(rate: f32, hz: f64, db: f64, seconds: f32) -> f32 {
        let mut meter = Loudness::new(rate);
        for i in 0..(rate * seconds) as usize {
            let x = 10f64.powf(db / 20.0) * (2.0 * PI * hz * i as f64 / rate as f64).sin();
            meter.add(x as f32, x as f32);
        }
        meter.short_term()
    }

    /// EBU Tech 3341: a stereo 1 kHz sine at -23 dBFS reads -23 LUFS, within 0.1.
    #[test]
    fn reads_the_standard_test_tones() {
        for rate in [44_100.0, 48_000.0, 96_000.0] {
            for db in [-23.0, -33.0] {
                let read = sine(rate, 1_000.0, db, 4.0);
                assert!((read - db as f32).abs() < 0.1, "{read} at {rate}");
            }
        }
        assert!(sine(48_000.0, 30.0, -23.0, 4.0) < -26.0, "bass counts less");
        assert_eq!(Loudness::new(48_000.0).short_term(), SILENT_LUFS);
    }
}
