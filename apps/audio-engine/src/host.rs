//! Keeps the mixer running on real devices as they come and go.
//!
//! One thread owns every Core Audio object. Five times a second it compares what should be running
//! with what is, and rebuilds only when they differ.

use crate::air::AirFeed;
use crate::broadcast::Broadcaster;
use crate::clips::{ClipFeed, Clips, Frame, PLAYERS};
use crate::hal::{self, Aggregate, Device, Io, MicPermission, Tap};
use crate::live::Live;
use crate::mixer::{Mixer, MixerParams, SharedMeters, ENGINE_RATE, MAX_STRIPS};
use crate::recorder::Recorder;
use crate::settings::{Controls, Settings};
use arc_swap::ArcSwap;
use serde::Serialize;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tracing::{info, warn};

const TICK: Duration = Duration::from_millis(200);
const RETRY: Duration = Duration::from_secs(1);
/// Callbacks normally arrive every few milliseconds.
const STALLED: Duration = Duration::from_secs(2);
/// A player that is running but has sent nothing for this long.
const SILENT: Duration = Duration::from_secs(5);
const BUFFER_FRAMES: u32 = 128;

/// The players Bridge started.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TapTargets {
    pub roots: Vec<i32>,
    /// TIDAL is matched as an app, because Bridge may attach to a copy that was already open.
    pub tidal: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    /// Audio is moving through the mixer.
    pub running: bool,
    pub fault: Option<String>,
    /// The device being listened on. None while the chosen one is missing.
    pub monitor_device: Option<String>,
    pub mic_device: Option<String>,
    pub mic_permission: MicPermission,
    pub mic_channels: usize,
    pub sample_rate: f64,
    pub tapped_processes: usize,
    /// A player is running but nothing is arriving from it.
    pub programme_silent: bool,
}

impl Default for HostStatus {
    fn default() -> Self {
        Self {
            running: false,
            fault: None,
            monitor_device: None,
            mic_device: None,
            mic_permission: MicPermission::NotAsked,
            mic_channels: 0,
            sample_rate: 0.0,
            tapped_processes: 0,
            programme_silent: false,
        }
    }
}

/// Everything the devices are built from. A new plan means a rebuild.
#[derive(Debug, Clone, PartialEq)]
struct Plan {
    output: Device,
    /// False when the chosen monitor is missing and `output` only supplies the clock.
    audible: bool,
    mic: Option<Device>,
}

impl Plan {
    fn new(settings: &Settings, devices: &[Device], defaults: [Option<&str>; 2]) -> Option<Self> {
        let [default_out, default_in] = defaults;
        let monitor = find(devices, &settings.monitor, default_out, |d| {
            d.output_channels > 0
        });
        // Without the chosen monitor the mix must go on, but it must not come out of the speakers
        // beside an open mic.
        let (output, audible) = match monitor {
            Some(device) => (device, true),
            None => {
                let clock = find(devices, "", default_out, |d| d.output_channels > 0)
                    .or_else(|| devices.iter().find(|d| d.output_channels > 0))?;
                (clock, false)
            }
        };
        let mic = settings
            .wants_mic()
            .then(|| find(devices, &settings.mic, default_in, |d| d.input_channels > 0))
            .flatten();
        Some(Self {
            output: output.clone(),
            audible,
            mic: mic.cloned(),
        })
    }

    /// Input channels that come before the mic's in the combined device.
    fn mic_offset(&self) -> usize {
        match &self.mic {
            Some(mic) if mic.uid == self.output.uid => 0,
            _ => self.output.input_channels,
        }
    }
}

/// A headset can appear as two devices with one name, so only devices that go the right way count.
fn find<'a>(
    devices: &'a [Device],
    wanted: &str,
    default: Option<&str>,
    usable: impl Fn(&Device) -> bool,
) -> Option<&'a Device> {
    let wanted = if wanted.is_empty() { default? } else { wanted };
    let mut usable = devices.iter().filter(|d| usable(d));
    usable
        .clone()
        .find(|d| d.uid == wanted)
        .or_else(|| usable.find(|d| d.name == wanted))
}

/// Core Audio objects for the players, and whether any of them is playing.
fn players(targets: &TapTargets) -> (Vec<u32>, bool) {
    let mut playing = false;
    let mut ids: Vec<u32> = hal::list_processes()
        .into_iter()
        .filter(|p| {
            descends_from(p.pid, &targets.roots)
                || (targets.tidal && p.bundle_id.starts_with("com.tidal."))
        })
        .map(|p| {
            playing |= p.playing;
            p.object_id
        })
        .collect();
    ids.sort_unstable();
    (ids, playing)
}

fn descends_from(mut pid: i32, roots: &[i32]) -> bool {
    for _ in 0..12 {
        if pid <= 1 {
            return false;
        }
        if roots.contains(&pid) {
            return true;
        }
        pid = hal::parent_pid(pid);
    }
    false
}

struct CallbackState {
    mixer: Mixer,
    params: Arc<Live<MixerParams>>,
    clips: ClipFeed,
    meters: Arc<SharedMeters>,
    heard: Arc<AtomicBool>,
    air: AirFeed<2>,
    audible: bool,
    mic_offset: usize,
    mic_channels: usize,
    output_channels: usize,
}

/// One channel inside a set of interleaved buffers.
#[derive(Clone, Copy)]
struct Channel<P> {
    data: P,
    stride: usize,
}

/// Find a channel counted across all buffers. A device can put them in one buffer or in several.
unsafe fn channel<P: Copy>(
    data: *const P,
    counts: *const u32,
    buffers: usize,
    mut index: usize,
) -> Option<(P, usize, usize)> {
    for b in 0..buffers {
        let count = *counts.add(b) as usize;
        if index < count {
            return Some((*data.add(b), index, count));
        }
        index -= count;
    }
    None
}

unsafe fn input(
    data: *const *const f32,
    counts: *const u32,
    buffers: usize,
    index: usize,
) -> Option<Channel<*const f32>> {
    let (data, at, stride) = channel(data, counts, buffers, index)?;
    (!data.is_null()).then(|| Channel {
        data: data.add(at),
        stride,
    })
}

unsafe fn output(
    data: *const *mut f32,
    counts: *const u32,
    buffers: usize,
    index: usize,
) -> Option<Channel<*mut f32>> {
    let (data, at, stride) = channel(data, counts, buffers, index)?;
    (!data.is_null()).then(|| Channel {
        data: data.add(at),
        stride,
    })
}

/// Realtime. Must not allocate, lock, log, or touch files or the network.
/// `frames` fits every buffer, and the output buffers arrive already silent.
#[allow(clippy::too_many_arguments)]
unsafe extern "C" fn audio_cb(
    ctx: *mut c_void,
    in_data: *const *const f32,
    in_channels: *const u32,
    in_bufs: u32,
    out_data: *const *mut f32,
    out_channels: *const u32,
    out_bufs: u32,
    frames: u32,
) {
    let state = &mut *ctx.cast::<CallbackState>();
    let params = state.params.load();
    let in_bufs = in_bufs as usize;

    // The tap is the last input buffer. Everything before it belongs to the devices.
    let device_bufs = in_bufs.saturating_sub(1);
    let tap = |ch: usize| {
        (in_bufs > 0)
            .then(|| {
                input(
                    in_data.add(device_bufs),
                    in_channels.add(device_bufs),
                    1,
                    ch,
                )
            })
            .flatten()
    };
    let tap_l = tap(0);
    let tap_r = tap(1).or(tap_l);

    let mut mics = [None; MAX_STRIPS];
    for (mic, strip) in mics.iter_mut().zip(&params.strips) {
        if let Some(ch) = strip.input.filter(|ch| *ch < state.mic_channels) {
            *mic = input(in_data, in_channels, device_bufs, state.mic_offset + ch);
        }
    }

    // Only the monitor's own channels. A mic interface may have outputs here too.
    let out = |ch: usize| {
        (state.audible && ch < state.output_channels)
            .then(|| output(out_data, out_channels, out_bufs as usize, ch))
            .flatten()
    };
    let out_l = out(0);
    let out_r = out(1);

    state.mixer.begin_block(&params);
    let read = |c: Option<Channel<*const f32>>, i: usize| match c {
        Some(c) => *c.data.add(i * c.stride),
        None => 0.0,
    };
    let mut loudest = 0.0f32;
    let mixer = &mut state.mixer;
    let meters = &state.meters;
    let air = &mut state.air;
    let mix = |next_clips: &mut dyn FnMut() -> [Frame; PLAYERS.len()]| {
        air.write(frames as usize, |i| {
            let (l, r) = (read(tap_l, i), read(tap_r, i));
            loudest = loudest.max(l.abs()).max(r.abs());
            let mut voices = [0.0f32; MAX_STRIPS];
            for (voice, mic) in voices.iter_mut().zip(mics) {
                *voice = read(mic, i);
            }
            let (l, r, air_l, air_r) =
                mixer.process_frame(l, r, &voices, &next_clips(), &params, Some(meters));
            match (out_l, out_r) {
                (Some(left), Some(right)) => {
                    *left.data.add(i * left.stride) = l;
                    *right.data.add(i * right.stride) = r;
                }
                (Some(mono), None) => *mono.data.add(i * mono.stride) = (l + r) * 0.5,
                _ => {}
            }
            (air_l, air_r)
        });
    };
    state.clips.block(frames as usize, mix);
    if loudest > 0.0 {
        state.heard.store(true, Ordering::Relaxed);
    }
    state.meters.io_cycles.fetch_add(1, Ordering::Relaxed);
}

/// The running devices. The tap lives outside, so the players stay captured across a rebuild.
struct Graph {
    plan: Plan,
    /// False when the mic would not open.
    with_mic: bool,
    rate: f64,
    io: Io<CallbackState>,
}

impl Graph {
    fn mic(&self) -> Option<&Device> {
        self.plan.mic.as_ref().filter(|_| self.with_mic)
    }
}

pub struct HostHandle {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl Drop for HostHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn start(
    controls: Arc<Controls>,
    clips: Arc<Clips>,
    recorder: Arc<Recorder>,
    broadcaster: Arc<Broadcaster>,
    meters: Arc<SharedMeters>,
    targets: Arc<ArcSwap<TapTargets>>,
    status: Arc<ArcSwap<HostStatus>>,
) -> std::io::Result<HostHandle> {
    let stop = Arc::new(AtomicBool::new(false));
    let stopping = stop.clone();
    let join = thread::Builder::new()
        .name("audio-engine-host".into())
        // Core Audio objects are made, used, and freed on this one thread.
        .spawn(move || {
            let host = Host {
                controls,
                clips,
                recorder,
                broadcaster,
                meters,
                targets,
                status,
                heard: Arc::new(AtomicBool::new(false)),
                ever_heard: false,
                tap: None,
                tapped: Vec::new(),
                graph: None,
                permission: hal::mic_permission(),
                next_try: Instant::now(),
                fault: None,
                cycles: 0,
                moved: Instant::now(),
                silent_since: None,
                tap_retried: false,
            };
            host.run(&stopping);
        })?;
    Ok(HostHandle {
        stop,
        join: Some(join),
    })
}

struct Host {
    controls: Arc<Controls>,
    clips: Arc<Clips>,
    recorder: Arc<Recorder>,
    broadcaster: Arc<Broadcaster>,
    meters: Arc<SharedMeters>,
    targets: Arc<ArcSwap<TapTargets>>,
    status: Arc<ArcSwap<HostStatus>>,
    heard: Arc<AtomicBool>,
    ever_heard: bool,
    // Dropped before the tap it reads.
    graph: Option<Graph>,
    tap: Option<Tap>,
    tapped: Vec<u32>,
    permission: MicPermission,
    next_try: Instant,
    fault: Option<String>,
    cycles: u32,
    moved: Instant,
    silent_since: Option<Instant>,
    tap_retried: bool,
}

impl Host {
    fn run(mut self, stop: &AtomicBool) {
        hal::request_mic_access();
        while !stop.load(Ordering::SeqCst) {
            self.tick();
            thread::sleep(TICK);
        }
    }

    fn tick(&mut self) {
        let (processes, playing) = players(&self.targets.load());
        let devices = hal::list_devices();
        let plan = Plan::new(
            &self.controls.settings(),
            &devices,
            [
                hal::default_uid(false).as_deref(),
                hal::default_uid(true).as_deref(),
            ],
        );

        // A device opened before the co-host clicks Allow stays silent until it is opened again.
        let permission = hal::mic_permission();
        if permission != self.permission {
            self.permission = permission;
            self.graph = None;
        }
        self.check_silence(playing);
        if self.is_stale(plan.as_ref()) {
            self.graph = None;
        }

        let fault = match plan {
            None => Some("this Mac has no audio output".to_string()),
            Some(_) if self.graph.is_none() && Instant::now() < self.next_try => self.fault.clone(),
            Some(plan) => self.keep_up(&plan, processes).err(),
        };
        if fault != self.fault {
            match &fault {
                Some(fault) => warn!("{fault}"),
                None => info!("audio fault cleared"),
            }
            self.fault = fault;
        }
        self.publish();
    }

    /// Bring the tap and devices in line with the plan.
    fn keep_up(&mut self, plan: &Plan, processes: Vec<u32>) -> Result<(), String> {
        let result = self.try_keep_up(plan, processes);
        if result.is_err() {
            self.next_try = Instant::now() + RETRY;
        }
        result
    }

    fn try_keep_up(&mut self, plan: &Plan, processes: Vec<u32>) -> Result<(), String> {
        if let Some(tap) = self.tap.as_mut().filter(|_| processes != self.tapped) {
            match tap.update(&processes) {
                Ok(()) => {
                    info!(count = processes.len(), "updated the process tap");
                    self.tapped = processes.clone();
                }
                Err(e) => {
                    warn!("{e}; making it again");
                    self.graph = None;
                    self.tap = None;
                }
            }
        }
        if self.tap.is_none() {
            self.tap = Some(Tap::new(&processes)?);
            self.tapped = processes;
        }
        if self.graph.is_some() {
            return Ok(());
        }
        let mut graph = self.open(plan, true);
        if let (Err(e), Some(mic)) = (&graph, &plan.mic) {
            // A mic that will not open must not take the music with it. It is tried again when the
            // devices change, not over and over while music plays.
            warn!(mic = %mic.name, "opening without the mic: {e}");
            graph = self.open(plan, false);
        }
        let graph = graph?;
        info!(
            output = %graph.plan.output.name,
            audible = graph.plan.audible,
            mic = graph.mic().map_or("none", |m| m.name.as_str()),
            rate = graph.rate,
            "audio devices opened"
        );
        self.moved = Instant::now();
        self.graph = Some(graph);
        Ok(())
    }

    /// True when the devices should be reopened.
    fn is_stale(&mut self, plan: Option<&Plan>) -> bool {
        let Some(graph) = &self.graph else {
            return false;
        };
        let cycles = self.meters.io_cycles.load(Ordering::Relaxed);
        if cycles != self.cycles {
            self.cycles = cycles;
            self.moved = Instant::now();
        }
        if self.moved.elapsed() > STALLED {
            warn!("audio stopped moving; reopening the devices");
            return true;
        }
        plan != Some(&graph.plan) || graph.io.device.rate() != graph.rate
    }

    /// macOS can hand over a tap that only ever returns silence, without an error, when permission is
    /// missing. One made before the co-host clicks Allow stays silent, so make it again, once. After
    /// any sound has arrived, silence is just a pause.
    fn check_silence(&mut self, playing: bool) {
        let heard = self.heard.swap(false, Ordering::Relaxed);
        self.ever_heard |= heard;
        if heard || !playing || self.graph.is_none() {
            self.silent_since = None;
            return;
        }
        let since = *self.silent_since.get_or_insert_with(Instant::now);
        if since.elapsed() > SILENT && !self.ever_heard && !self.tap_retried {
            warn!("a player is running but silent; making the process tap again");
            self.tap_retried = true;
            self.graph = None;
            self.tap = None;
        }
    }

    fn open(&self, plan: &Plan, with_mic: bool) -> Result<Graph, String> {
        let tap = self.tap.as_ref().ok_or("there is no process tap")?;
        let mic = plan.mic.as_ref().filter(|_| with_mic);
        let mic_uid = mic.map(|m| m.uid.as_str());
        let device = Aggregate::new(&plan.output.uid, mic_uid, tap)?;
        // The new device needs a moment before it takes settings.
        thread::sleep(TICK);
        if device.rate() != ENGINE_RATE as f64 && device.set_rate(ENGINE_RATE as f64) {
            wait_for(|| device.rate() == ENGINE_RATE as f64);
        }
        // Some devices, such as Bluetooth headphones, cannot run at 48 kHz. The mixer follows them.
        let rate = device.rate();
        if rate <= 0.0 {
            return Err("the audio device reports no sample rate".into());
        }
        device.set_buffer_frames(BUFFER_FRAMES);
        let state = CallbackState {
            mixer: Mixer::new(rate as f32),
            params: self.controls.params.clone(),
            clips: ClipFeed::new(self.clips.clone(), rate),
            meters: self.meters.clone(),
            heard: self.heard.clone(),
            air: AirFeed([self.recorder.feed(rate), self.broadcaster.feed(rate)]),
            audible: plan.audible,
            mic_offset: plan.mic_offset(),
            mic_channels: mic.map_or(0, Device::mic_channels),
            output_channels: plan.output.output_channels,
        };
        // Safety: `audio_cb` reads its context as a `CallbackState`.
        let io = unsafe { Io::start(device, audio_cb, state)? };
        if !wait_for(|| io.device.is_running()) {
            return Err("the audio devices did not start".into());
        }
        Ok(Graph {
            plan: plan.clone(),
            with_mic,
            rate,
            io,
        })
    }

    fn publish(&self) {
        let graph = self.graph.as_ref();
        let plan = graph.map(|g| &g.plan);
        let mic = graph.and_then(Graph::mic);
        self.status.store(Arc::new(HostStatus {
            running: graph.is_some(),
            fault: self.fault.clone(),
            monitor_device: plan.filter(|p| p.audible).map(|p| p.output.name.clone()),
            mic_device: mic.map(|m| m.name.clone()),
            mic_permission: self.permission,
            mic_channels: mic.map_or(0, Device::mic_channels),
            sample_rate: graph.map_or(0.0, |g| g.rate),
            tapped_processes: self.tapped.len(),
            programme_silent: self.silent_since.is_some_and(|t| t.elapsed() > SILENT),
        }));
    }
}

fn wait_for(ready: impl Fn() -> bool) -> bool {
    for _ in 0..20 {
        if ready() {
            return true;
        }
        thread::sleep(Duration::from_millis(25));
    }
    ready()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(name: &str, uid: &str, input_channels: usize, output_channels: usize) -> Device {
        Device {
            name: name.into(),
            uid: uid.into(),
            input_channels,
            output_channels,
        }
    }

    fn mac() -> Vec<Device> {
        vec![
            device("AirPods", "pods:input", 1, 0),
            device("AirPods", "pods:output", 0, 2),
            device("Speakers", "speakers", 0, 2),
            device("Mac Mic", "macmic", 1, 0),
            device("Scarlett 4i4 4th Gen", "scarlett", 6, 4),
        ]
    }

    fn plan(monitor: &str, mic: &str, devices: &[Device]) -> Plan {
        let settings = Settings {
            monitor: monitor.into(),
            mic: mic.into(),
            ..Settings::default()
        };
        Plan::new(&settings, devices, [Some("speakers"), Some("macmic")]).unwrap()
    }

    #[test]
    fn one_name_for_two_devices_picks_the_right_direction() {
        let p = plan("AirPods", "AirPods", &mac());
        assert_eq!(p.output.uid, "pods:output");
        assert_eq!(p.mic.unwrap().uid, "pods:input");
    }

    #[test]
    fn a_missing_monitor_keeps_running_without_using_the_speakers() {
        let p = plan("Unplugged", "Mac Mic", &mac());
        assert_eq!(p.output.uid, "speakers");
        assert!(!p.audible);
        assert_eq!(p.mic.unwrap().uid, "macmic");
    }

    #[test]
    fn a_missing_mic_does_not_fall_back_to_another_one() {
        let p = plan("Speakers", "Unplugged", &mac());
        assert!(p.audible);
        assert!(p.mic.is_none());
    }

    #[test]
    fn the_mic_is_found_after_the_monitors_own_inputs() {
        assert_eq!(plan("scarlett", "macmic", &mac()).mic_offset(), 6);
        assert_eq!(plan("scarlett", "scarlett", &mac()).mic_offset(), 0);
        assert_eq!(plan("speakers", "scarlett", &mac()).mic_offset(), 0);
    }

    #[test]
    fn the_scarletts_own_loopback_is_not_a_mic() {
        assert_eq!(mac()[4].mic_channels(), 4);
    }

    #[test]
    fn channels_are_counted_across_buffers() {
        let (a, b) = ([1.0f32, 2.0], [3.0f32]);
        let data = [a.as_ptr(), b.as_ptr()];
        let counts = [2u32, 1];
        let at = |i| unsafe { input(data.as_ptr(), counts.as_ptr(), 2, i).map(|c| *c.data) };
        assert_eq!([at(0), at(1), at(2)], [Some(1.0), Some(2.0), Some(3.0)]);
        assert_eq!(at(3), None);
    }
}
