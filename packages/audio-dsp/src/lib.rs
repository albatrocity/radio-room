//! Shared realtime DSP for Advanced mode Loopback ducking and the Simple mode engine.

pub mod compressor;
pub mod limiter;
pub mod loudness;

pub use compressor::{
    db_to_lin, lin_to_db, soft_knee_gain_reduction_db, DuckingMeters, DuckingParams,
    SidechainCompressor,
};
pub use limiter::Limiter;
pub use loudness::{Loudness, SILENT_LUFS};
