//! Advanced mode Loopback ducking: compressor lives in the shared DSP crate.

use crate::config::DuckingFeature;

pub use audio_dsp::{lin_to_db, DuckingParams, SidechainCompressor};

/// Map Loopback channel numbers (1-based in config) onto the shared compressor params.
pub fn params_from_feature(f: &DuckingFeature) -> DuckingParams {
    DuckingParams {
        sidechain_left: (f.sidechain_left.saturating_sub(1)) as usize,
        sidechain_right: (f.sidechain_right.saturating_sub(1)) as usize,
        programme_left: (f.programme_left.saturating_sub(1)) as usize,
        programme_right: (f.programme_right.saturating_sub(1)) as usize,
        output_left: (f.output_left.saturating_sub(1)) as usize,
        output_right: (f.output_right.saturating_sub(1)) as usize,
        threshold_db: f.threshold_db,
        ratio: f.ratio.max(1.0),
        attack_ms: f.attack_ms.max(0.01),
        release_ms: f.release_ms.max(1.0),
        knee_db: f.knee_db.max(0.0),
        makeup_db: f.makeup_db,
        max_reduction_db: f32::INFINITY,
        sidechain_hpf_hz: f.sidechain_hpf_hz.max(0.0),
        bypass: f.bypass,
    }
}
