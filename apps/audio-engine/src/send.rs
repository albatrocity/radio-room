//! Plays a copy of what goes on air into a virtual device, for programs that record from a microphone,
//! such as the Mac's own screen recorder (ADR 0294).
//!
//! It has a device and a callback of its own, so it can come and go while the mix goes on. The headphones'
//! clock drives both, so nothing drifts and nothing is lost in the ring between them.

use crate::hal::{Aggregate, Device, Io};
use crate::host::{find, output, wait_for};
use crate::music::{MusicIn, TAP_FRAMES};
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const STALLED: Duration = Duration::from_secs(2);

pub struct Send {
    pub device: Device,
    cycles: Arc<AtomicU32>,
    seen: u32,
    moved: Instant,
    rate: f64,
    io: Io<SendState>,
}

struct SendState {
    /// Only this callback reads it. The host clears it before the callback starts.
    mix: Arc<Mutex<MusicIn>>,
    /// The device's outputs come after the headphones'.
    first_output: usize,
    cycles: Arc<AtomicU32>,
}

/// The chosen device, `None` when there is none, or why it cannot be used.
pub fn choose<'a>(
    devices: &'a [Device],
    wanted: &str,
    monitor: &Device,
    mic: Option<&Device>,
) -> Result<Option<&'a Device>, String> {
    if wanted.is_empty() {
        return Ok(None);
    }
    // Other programs hear it through its inputs. Speakers have none, and would play the open mics.
    let device = find(devices, wanted, None, |d| {
        d.output_channels >= 2 && d.input_channels >= 2
    })
    .ok_or("The device that gets a copy of the mix is not connected")?;
    if device.uid == monitor.uid {
        return Err(format!(
            "{} is already used for listening. Choose another device for the copy of the mix",
            device.name
        ));
    }
    if mic.is_some_and(|mic| mic.uid == device.uid) {
        return Err(format!(
            "{} is also the mic interface, so the mix would feed back into itself",
            device.name
        ));
    }
    Ok(Some(device))
}

impl Send {
    pub fn open(
        device: &Device,
        monitor: &Device,
        rate: f64,
        mix: &Arc<Mutex<MusicIn>>,
    ) -> Result<Self, String> {
        let both = Aggregate::with_mic(&monitor.uid, Some(&device.uid))?;
        if both.rate() != rate && both.set_rate(rate) {
            wait_for(|| both.rate() == rate);
        }
        if both.rate() != rate {
            return Err("it runs at another sample rate".into());
        }
        both.set_buffer_frames(TAP_FRAMES);
        mix.lock().unwrap().clear();
        let cycles = Arc::new(AtomicU32::new(0));
        let state = SendState {
            mix: mix.clone(),
            first_output: monitor.output_channels,
            cycles: cycles.clone(),
        };
        // Safety: `send_cb` reads its context as a `SendState`.
        let io = unsafe { Io::start(both, send_cb, state)? };
        Ok(Self {
            device: device.clone(),
            cycles,
            seen: 0,
            moved: Instant::now(),
            rate,
            io,
        })
    }

    /// False when it should be opened again, or closed.
    pub fn is_good(&mut self, chosen: &Result<Option<&Device>, String>) -> bool {
        let cycles = self.cycles.load(Ordering::Relaxed);
        if cycles != self.seen {
            self.seen = cycles;
            self.moved = Instant::now();
        }
        matches!(chosen, Ok(Some(device)) if **device == self.device)
            && self.moved.elapsed() < STALLED
            && self.io.device.rate() == self.rate
    }
}

/// Realtime. The output buffers arrive already silent.
#[allow(clippy::too_many_arguments)]
unsafe extern "C" fn send_cb(
    ctx: *mut c_void,
    _in_data: *const *const f32,
    _in_channels: *const u32,
    _in_bufs: u32,
    out_data: *const *mut f32,
    out_channels: *const u32,
    out_bufs: u32,
    frames: u32,
) {
    let state = &mut *ctx.cast::<SendState>();
    state.cycles.fetch_add(1, Ordering::Relaxed);
    let out = |side| {
        output(
            out_data,
            out_channels,
            out_bufs as usize,
            state.first_output + side,
        )
    };
    let (Some(left), Some(right)) = (out(0), out(1)) else {
        return;
    };
    // Never waits.
    let Ok(mut mix) = state.mix.try_lock() else {
        return;
    };
    mix.begin_block(frames as usize);
    for i in 0..frames as usize {
        let [l, r] = mix.next_frame();
        *left.data.add(i * left.stride) = l;
        *right.data.add(i * right.stride) = r;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(uid: &str, input_channels: usize, output_channels: usize) -> Device {
        Device {
            name: format!("The {uid}"),
            uid: uid.into(),
            input_channels,
            output_channels,
        }
    }

    #[test]
    fn only_a_free_virtual_device_gets_the_mix() {
        let devices = [
            device("speakers", 0, 2),
            device("scarlett", 6, 4),
            device("virtual", 2, 2),
        ];
        let [speakers, scarlett, free] = &devices;
        let chosen = |wanted| choose(&devices, wanted, speakers, Some(scarlett));
        assert_eq!(chosen(""), Ok(None));
        assert_eq!(chosen("virtual"), Ok(Some(free)));
        assert_eq!(chosen("The virtual"), Ok(Some(free)));
        for wrong in ["speakers", "scarlett", "unplugged"] {
            assert!(chosen(wrong).is_err(), "{wrong}");
        }
        // The same device for listening would play the mix twice.
        assert!(choose(&devices, "virtual", free, None).is_err());
    }

    /// Every sample goes to the virtual device's own channels, and the headphones get none of it.
    #[test]
    fn the_mix_goes_after_the_headphones_channels() {
        let (mut to, from) = crate::music::ring();
        to.write(2048, |i| [i as f32 + 1.0, -(i as f32) - 1.0]);
        let mut state = SendState {
            mix: Arc::new(Mutex::new(from)),
            first_output: 2,
            cycles: Arc::default(),
        };
        let (mut phones, mut sent) = ([0.0f32; 1024], [0.0f32; 1024]);
        let data = [phones.as_mut_ptr(), sent.as_mut_ptr()];
        unsafe {
            send_cb(
                (&mut state as *mut SendState).cast(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                data.as_ptr(),
                [2u32, 2].as_ptr(),
                2,
                512,
            );
        }
        assert_eq!(phones, [0.0; 1024]);
        assert_eq!(sent[..4], [1.0, -1.0, 2.0, -2.0]);
        assert_eq!(sent[1022..], [512.0, -512.0]);
        assert_eq!(state.cycles.load(Ordering::Relaxed), 1);
    }
}
