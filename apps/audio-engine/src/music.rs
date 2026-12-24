//! Carries the players' sound from the tap's device to the mixer's, and the finished mix from there to
//! a virtual device (`send.rs`).
//!
//! macOS delays everything on a device that has a tap, so the tap has a device of its own and only the
//! music is late. Both follow one clock, so the amount waiting stays the same unless a callback is missed.

use crate::clips::Frame;
use rtrb::{Consumer, Producer, RingBuffer};

/// The tap's callback size. Large, because nobody hears a delay in the music.
pub const TAP_FRAMES: u32 = 512;
/// Music kept waiting, so the two callbacks can run at any moment.
const LEAD: usize = 2 * TAP_FRAMES as usize;
/// More than this means the mixer missed callbacks. Skipping back to `LEAD` keeps the delay steady.
const TOO_MUCH: usize = 4 * LEAD;

pub struct MusicOut(Producer<Frame>);

pub struct MusicIn {
    ring: Consumer<Frame>,
    /// False until `LEAD` has built up, at the start and after running out.
    playing: bool,
}

pub fn ring() -> (MusicOut, MusicIn) {
    let (out, ring) = RingBuffer::new(2 * TOO_MUCH);
    let playing = false;
    (MusicOut(out), MusicIn { ring, playing })
}

impl MusicOut {
    /// Realtime. Drops what does not fit.
    #[inline]
    pub fn push(&mut self, frame: Frame) {
        let _ = self.0.push(frame);
    }

    /// Realtime. Drops what does not fit.
    pub fn write(&mut self, frames: usize, frame: impl FnMut(usize) -> Frame) {
        let room = frames.min(self.0.slots());
        if let Ok(chunk) = self.0.write_chunk_uninit(room) {
            chunk.fill_from_iter((0..room).map(frame));
        }
    }
}

impl MusicIn {
    /// Forgets what is waiting.
    pub fn clear(&mut self) {
        self.playing = false;
        if let Ok(old) = self.ring.read_chunk(self.ring.slots()) {
            old.commit_all();
        }
    }

    /// Realtime. Call before the frames of each block.
    pub fn begin_block(&mut self, frames: usize) {
        let waiting = self.ring.slots();
        if waiting > TOO_MUCH {
            if let Ok(old) = self.ring.read_chunk(waiting - LEAD) {
                old.commit_all();
            }
        }
        self.playing = if self.playing {
            waiting >= frames
        } else {
            waiting >= LEAD.max(frames)
        };
    }

    /// Realtime. Silence while there is not enough.
    pub fn next_frame(&mut self) -> Frame {
        if !self.playing {
            return [0.0; 2];
        }
        self.ring.pop().unwrap_or([0.0; 2])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(music: &mut MusicIn, frames: usize) -> Vec<f32> {
        music.begin_block(frames);
        (0..frames).map(|_| music.next_frame()[0]).collect()
    }

    #[test]
    fn every_frame_arrives_once_and_in_order() {
        let (mut out, mut music) = ring();
        let mut heard = Vec::new();
        let mut sent = 0;
        for _ in 0..200 {
            out.write(TAP_FRAMES as usize, |i| [(sent + i + 1) as f32, 0.0]);
            sent += TAP_FRAMES as usize;
            for _ in 0..TAP_FRAMES / 64 {
                heard.extend(read(&mut music, 64));
            }
        }
        let start = heard.iter().position(|x| *x > 0.0).unwrap();
        assert!(start < LEAD);
        let expected: Vec<f32> = (1..=heard.len() - start).map(|n| n as f32).collect();
        assert_eq!(heard[start..], expected);
    }

    #[test]
    fn a_missed_callback_does_not_leave_a_lasting_delay() {
        let (mut out, mut music) = ring();
        for _ in 0..12 {
            out.write(TAP_FRAMES as usize, |_| [1.0; 2]);
        }
        read(&mut music, 128);
        assert_eq!(music.ring.slots(), LEAD - 128);
        // Running dry waits for a full lead again, instead of stuttering.
        while music.ring.slots() >= 128 {
            read(&mut music, 128);
        }
        out.write(TAP_FRAMES as usize, |_| [1.0; 2]);
        read(&mut music, 1024);
        assert_eq!(read(&mut music, 128), vec![0.0; 128]);
        out.write(TAP_FRAMES as usize, |_| [1.0; 2]);
        assert_eq!(read(&mut music, 128), vec![1.0; 128]);
    }
}
