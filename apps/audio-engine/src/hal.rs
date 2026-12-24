//! Safe wrappers over `native/hal.m`: devices, process taps, the aggregate device, and its IOProc.

use std::ffi::{c_void, CStr, CString};
use std::os::raw::{c_char, c_int};

/// The private aggregate device, which must never be offered as a mic or monitor.
const AGGREGATE_NAME: &str = "Listening Room engine";
const NAME_LEN: usize = 256;
const UID_LEN: usize = 256;
const MAX_DEVICES: usize = 64;
const MAX_PROCS: usize = 256;

#[repr(C)]
#[derive(Clone, Copy)]
struct LrDevice {
    name: [c_char; NAME_LEN],
    uid: [c_char; UID_LEN],
    input_channels: c_int,
    output_channels: c_int,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct LrProc {
    object_id: u32,
    pid: i32,
    playing: c_int,
    bundle_id: [c_char; NAME_LEN],
}

/// Matches `lr_ioproc_handle`.
#[repr(C)]
struct LrIoProc {
    proc: *mut c_void,
    box_: *mut c_void,
}

pub type AudioCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    in_data: *const *const f32,
    in_channels: *const u32,
    in_bufs: u32,
    out_data: *const *mut f32,
    out_channels: *const u32,
    out_bufs: u32,
    frames: u32,
);

extern "C" {
    fn lr_list_devices(out: *mut LrDevice, max: c_int) -> c_int;
    fn lr_default_uid(input: c_int, uid: *mut c_char, uid_len: c_int) -> c_int;
    fn lr_list_processes(out: *mut LrProc, max: c_int) -> c_int;
    fn lr_parent_pid(pid: i32) -> i32;
    fn lr_create_tap(
        process_ids: *const u32,
        count: c_int,
        tap_uid: *mut c_char,
        uid_len: c_int,
        status: *mut i32,
    ) -> *mut c_void;
    fn lr_update_tap(tap: *mut c_void, process_ids: *const u32, count: c_int) -> i32;
    fn lr_destroy_tap(tap: *mut c_void);
    fn lr_create_aggregate(
        out_uid: *const c_char,
        mic_uid: *const c_char,
        tap_uid: *const c_char,
    ) -> u32;
    fn lr_destroy_aggregate(device_id: u32);
    fn lr_set_buffer_frames(device_id: u32, frames: u32) -> c_int;
    fn lr_set_nominal_rate(device_id: u32, rate: f64) -> c_int;
    fn lr_nominal_rate(device_id: u32) -> f64;
    fn lr_device_is_running(device_id: u32) -> c_int;
    fn lr_buffer_frames(device_id: u32) -> u32;
    fn lr_latency_frames(device_id: u32, input: c_int) -> u32;
    fn lr_dropouts() -> u32;
    fn lr_request_mic_access();
    fn lr_mic_permission() -> c_int;
    fn lr_start_ioproc(device_id: u32, cb: AudioCb, ctx: *mut c_void, out: *mut LrIoProc) -> c_int;
    fn lr_stop_ioproc(device_id: u32, io: *mut LrIoProc);
}

fn string(buf: &[c_char]) -> String {
    unsafe { CStr::from_ptr(buf.as_ptr()) }
        .to_string_lossy()
        .into_owned()
}

#[derive(Debug, Clone, PartialEq)]
pub struct Device {
    pub name: String,
    pub uid: String,
    pub input_channels: usize,
    pub output_channels: usize,
}

impl Device {
    /// Inputs a mic can be on. The Scarlett 4i4 returns the Mac's own audio on inputs 5 and 6, so a
    /// strip there would feed the mix back into itself.
    pub fn mic_channels(&self) -> usize {
        if self.name.to_lowercase().contains("scarlett 4i4") {
            self.input_channels.min(4)
        } else {
            self.input_channels
        }
    }
}

pub fn list_devices() -> Vec<Device> {
    let empty = LrDevice {
        name: [0; NAME_LEN],
        uid: [0; UID_LEN],
        input_channels: 0,
        output_channels: 0,
    };
    let mut raw = vec![empty; MAX_DEVICES];
    let n = unsafe { lr_list_devices(raw.as_mut_ptr(), MAX_DEVICES as c_int) };
    raw.iter()
        .take(n.max(0) as usize)
        .map(|d| Device {
            name: string(&d.name),
            uid: string(&d.uid),
            input_channels: d.input_channels.max(0) as usize,
            output_channels: d.output_channels.max(0) as usize,
        })
        .filter(|d| d.name != AGGREGATE_NAME)
        .collect()
}

pub fn default_uid(input: bool) -> Option<String> {
    let mut uid = [0 as c_char; UID_LEN];
    let rc = unsafe { lr_default_uid(input as c_int, uid.as_mut_ptr(), UID_LEN as c_int) };
    (rc == 0).then(|| string(&uid))
}

#[derive(Debug, Clone)]
pub struct AudioProcess {
    pub object_id: u32,
    pub pid: i32,
    pub bundle_id: String,
    pub playing: bool,
}

pub fn list_processes() -> Vec<AudioProcess> {
    let empty = LrProc {
        object_id: 0,
        pid: 0,
        playing: 0,
        bundle_id: [0; NAME_LEN],
    };
    let mut raw = vec![empty; MAX_PROCS];
    let n = unsafe { lr_list_processes(raw.as_mut_ptr(), MAX_PROCS as c_int) };
    raw.iter()
        .take(n.max(0) as usize)
        .map(|p| AudioProcess {
            object_id: p.object_id,
            pid: p.pid,
            bundle_id: string(&p.bundle_id),
            playing: p.playing != 0,
        })
        .collect()
}

pub fn parent_pid(pid: i32) -> i32 {
    unsafe { lr_parent_pid(pid) }
}

pub fn request_mic_access() {
    unsafe { lr_request_mic_access() }
}

/// Times audio was skipped because the callback ran late, since the engine started.
pub fn dropouts() -> u32 {
    unsafe { lr_dropouts() }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MicPermission {
    NotAsked,
    Denied,
    Allowed,
}

pub fn mic_permission() -> MicPermission {
    match unsafe { lr_mic_permission() } {
        3 => MicPermission::Allowed,
        0 => MicPermission::NotAsked,
        _ => MicPermission::Denied,
    }
}

fn tap_error(action: &str, status: i32) -> String {
    // kAudioDevicePermissionsError, '!hog'.
    if status == 0x2168_6f67 {
        "macOS has not allowed Listening Room to record system audio".into()
    } else {
        format!("could not {action} the process tap ({status})")
    }
}

/// Captures the output of chosen processes. They go quiet everywhere else while it is being read.
pub struct Tap {
    raw: *mut c_void,
    uid: CString,
}

impl Tap {
    pub fn new(processes: &[u32]) -> Result<Self, String> {
        let mut uid = [0 as c_char; UID_LEN];
        let mut status = 0;
        let raw = unsafe {
            lr_create_tap(
                processes.as_ptr(),
                processes.len() as c_int,
                uid.as_mut_ptr(),
                UID_LEN as c_int,
                &mut status,
            )
        };
        if raw.is_null() {
            return Err(tap_error("create", status));
        }
        let uid = unsafe { CStr::from_ptr(uid.as_ptr()) }.to_owned();
        Ok(Self { raw, uid })
    }

    pub fn update(&mut self, processes: &[u32]) -> Result<(), String> {
        match unsafe { lr_update_tap(self.raw, processes.as_ptr(), processes.len() as c_int) } {
            0 => Ok(()),
            status => Err(tap_error("update", status)),
        }
    }
}

impl Drop for Tap {
    fn drop(&mut self) {
        unsafe { lr_destroy_tap(self.raw) }
    }
}

/// A private device made of the monitor output and either the mic or a tap, on the monitor's clock.
/// Input channels arrive in that order. A tap makes macOS add about 43 ms to every channel beside it,
/// so it never shares a device with a mic.
pub struct Aggregate {
    id: u32,
}

impl Aggregate {
    pub fn with_mic(output_uid: &str, mic_uid: Option<&str>) -> Result<Self, String> {
        Self::new(output_uid, mic_uid, c"")
    }

    pub fn with_tap(output_uid: &str, tap: &Tap) -> Result<Self, String> {
        Self::new(output_uid, None, &tap.uid)
    }

    fn new(output_uid: &str, mic_uid: Option<&str>, tap_uid: &CStr) -> Result<Self, String> {
        let output = CString::new(output_uid).map_err(|e| e.to_string())?;
        let mic = CString::new(mic_uid.unwrap_or("")).map_err(|e| e.to_string())?;
        let id = unsafe { lr_create_aggregate(output.as_ptr(), mic.as_ptr(), tap_uid.as_ptr()) };
        if id == 0 {
            return Err("could not combine the devices".into());
        }
        Ok(Self { id })
    }

    pub fn set_buffer_frames(&self, frames: u32) -> bool {
        unsafe { lr_set_buffer_frames(self.id, frames) == 0 }
    }

    pub fn set_rate(&self, rate: f64) -> bool {
        unsafe { lr_set_nominal_rate(self.id, rate) == 0 }
    }

    pub fn rate(&self) -> f64 {
        unsafe { lr_nominal_rate(self.id) }
    }

    /// What the device settled on, which may not be what was asked for.
    pub fn buffer_frames(&self) -> u32 {
        unsafe { lr_buffer_frames(self.id) }
    }

    /// From an input, through one callback, to an output. What macOS reports, not a measurement.
    pub fn round_trip_frames(&self) -> u32 {
        let device = unsafe { lr_latency_frames(self.id, 1) + lr_latency_frames(self.id, 0) };
        device + 2 * self.buffer_frames()
    }

    pub fn is_running(&self) -> bool {
        unsafe { lr_device_is_running(self.id) != 0 }
    }
}

impl Drop for Aggregate {
    fn drop(&mut self) {
        unsafe { lr_destroy_aggregate(self.id) }
    }
}

/// A running callback. Dropping it stops the callback, then frees its state and the device.
pub struct Io<T> {
    raw: LrIoProc,
    state: *mut T,
    pub device: Aggregate,
}

impl<T> Io<T> {
    /// # Safety
    /// `cb` must treat its context as a `*mut T`.
    pub unsafe fn start(device: Aggregate, cb: AudioCb, state: T) -> Result<Self, String> {
        let mut io = Self {
            raw: LrIoProc {
                proc: std::ptr::null_mut(),
                box_: std::ptr::null_mut(),
            },
            state: Box::into_raw(Box::new(state)),
            device,
        };
        if lr_start_ioproc(io.device.id, cb, io.state.cast(), &mut io.raw) != 0 {
            return Err("could not start the audio devices".into());
        }
        Ok(io)
    }
}

impl<T> Drop for Io<T> {
    fn drop(&mut self) {
        unsafe {
            lr_stop_ioproc(self.device.id, &mut self.raw);
            drop(Box::from_raw(self.state));
        }
    }
}
