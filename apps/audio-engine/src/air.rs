//! Carries the finished mix from the audio callback to the threads that record and broadcast it.

use rtrb::{Consumer, Producer, RingBuffer};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// How long a reader may stall before audio is lost.
const BUFFER_SECONDS: usize = 10;

/// The audio callback's end of one ring buffer.
pub struct AirWriter {
    producer: Producer<f32>,
    lost: Arc<AtomicBool>,
}

/// The other end, for one thread.
pub struct AirSource {
    consumer: Consumer<f32>,
    lost: Arc<AtomicBool>,
    pub rate: f64,
}

pub fn ring(rate: f64) -> (AirWriter, AirSource) {
    sized_ring(rate, rate as usize * 2 * BUFFER_SECONDS)
}

fn sized_ring(rate: f64, samples: usize) -> (AirWriter, AirSource) {
    let (producer, consumer) = RingBuffer::new(samples);
    let lost = Arc::new(AtomicBool::new(false));
    let writer = AirWriter {
        producer,
        lost: lost.clone(),
    };
    let source = AirSource {
        consumer,
        lost,
        rate,
    };
    (writer, source)
}

impl AirSource {
    /// Take everything that has arrived, as interleaved stereo.
    pub fn take(&mut self, mut sample: impl FnMut(f32)) {
        let ready = self.consumer.slots();
        if let Ok(chunk) = self.consumer.read_chunk(ready) {
            let (first, second) = chunk.as_slices();
            first.iter().chain(second).for_each(|s| sample(*s));
            chunk.commit_all();
        }
    }

    /// True once after audio was dropped because nobody took it in time.
    pub fn lost_some(&self) -> bool {
        self.lost.swap(false, Ordering::Relaxed)
    }
}

/// Writes the same mix to several readers. One that has stopped reading does not affect the others.
pub struct AirFeed<const N: usize>(pub [AirWriter; N]);

impl<const N: usize> AirFeed<N> {
    /// Realtime. Calls `frame` once for each frame, whether or not anyone has room to keep it.
    #[inline]
    pub fn write(&mut self, frames: usize, mut frame: impl FnMut(usize) -> (f32, f32)) {
        let mut chunks = self.0.each_mut().map(|writer| {
            let chunk = writer.producer.write_chunk(frames * 2).ok();
            if chunk.is_none() {
                writer.lost.store(true, Ordering::Relaxed);
            }
            chunk
        });
        let mut outs = chunks.each_mut().map(|chunk| {
            chunk.as_mut().map(|chunk| {
                let (first, second) = chunk.as_mut_slices();
                first.iter_mut().chain(second)
            })
        });
        for i in 0..frames {
            let (l, r) = frame(i);
            for out in outs.iter_mut().flatten() {
                if let (Some(to_l), Some(to_r)) = (out.next(), out.next()) {
                    *to_l = l;
                    *to_r = r;
                }
            }
        }
        chunks.into_iter().flatten().for_each(|c| c.commit_all());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reader_that_stopped_does_not_affect_the_mix_or_the_other_reader() {
        let (stuck, stuck_source) = sized_ring(48_000.0, 256);
        let (working, mut source) = sized_ring(48_000.0, 256);
        let mut feed = AirFeed([stuck, working]);
        let mut mixed = 0;
        let mut heard = Vec::new();
        for _ in 0..3 {
            feed.write(100, |_| {
                mixed += 1;
                (mixed as f32, -mixed as f32)
            });
            source.take(|s| heard.push(s));
        }
        assert_eq!(mixed, 300);
        let expected: Vec<f32> = (1..=300).flat_map(|n| [n as f32, -n as f32]).collect();
        assert_eq!(heard, expected);
        assert!(!source.lost_some());
        assert!(stuck_source.lost_some());
        assert!(!stuck_source.lost_some(), "reported once");
    }
}
