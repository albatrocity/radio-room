#import "hal.h"

#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/AudioHardware.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>
#import <libproc.h>
#import <stdatomic.h>
#import <stdio.h>
#import <string.h>
#ifdef __x86_64__
#import <immintrin.h>
#endif

static AudioObjectPropertyAddress addr(AudioObjectPropertySelector selector) {
    AudioObjectPropertyAddress a;
    a.mSelector = selector;
    a.mScope = kAudioObjectPropertyScopeGlobal;
    a.mElement = kAudioObjectPropertyElementMain;
    return a;
}

static int copy_cfstring(AudioObjectID obj, AudioObjectPropertySelector selector, char *out, int len) {
    AudioObjectPropertyAddress a = addr(selector);
    CFStringRef value = NULL;
    UInt32 size = sizeof(value);
    if (AudioObjectGetPropertyData(obj, &a, 0, NULL, &size, &value) != noErr || value == NULL) {
        if (len > 0) out[0] = 0;
        return -1;
    }
    Boolean ok = CFStringGetCString(value, out, len, kCFStringEncodingUTF8);
    CFRelease(value);
    return ok ? 0 : -1;
}

static int channel_count(AudioObjectID device, AudioObjectPropertyScope scope) {
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyStreamConfiguration);
    a.mScope = scope;
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(device, &a, 0, NULL, &size) != noErr || size == 0) return 0;
    AudioBufferList *list = (AudioBufferList *)malloc(size);
    if (!list) return 0;
    int channels = 0;
    if (AudioObjectGetPropertyData(device, &a, 0, NULL, &size, list) == noErr) {
        for (UInt32 i = 0; i < list->mNumberBuffers; i++) {
            channels += (int)list->mBuffers[i].mNumberChannels;
        }
    }
    free(list);
    return channels;
}

int lr_list_devices(lr_device *out, int max) {
    AudioObjectPropertyAddress a = addr(kAudioHardwarePropertyDevices);
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &a, 0, NULL, &size) != noErr) return 0;
    int count = (int)(size / sizeof(AudioObjectID));
    AudioObjectID *ids = (AudioObjectID *)malloc(size);
    if (!ids) return 0;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, NULL, &size, ids) != noErr) {
        free(ids);
        return 0;
    }
    int written = 0;
    for (int i = 0; i < count && written < max; i++) {
        lr_device *d = &out[written];
        memset(d, 0, sizeof(*d));
        if (copy_cfstring(ids[i], kAudioObjectPropertyName, d->name, LR_NAME_LEN) != 0) continue;
        if (copy_cfstring(ids[i], kAudioDevicePropertyDeviceUID, d->uid, LR_UID_LEN) != 0) continue;
        d->input_channels = channel_count(ids[i], kAudioObjectPropertyScopeInput);
        d->output_channels = channel_count(ids[i], kAudioObjectPropertyScopeOutput);
        written++;
    }
    free(ids);
    return written;
}

int lr_default_uid(int input, char *uid, int uid_len) {
    AudioObjectPropertyAddress a = addr(
        input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice
    );
    AudioObjectID device = 0;
    UInt32 size = sizeof(device);
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, NULL, &size, &device) != noErr) return -1;
    return copy_cfstring(device, kAudioDevicePropertyDeviceUID, uid, uid_len);
}

int lr_list_processes(lr_proc *out, int max) {
    AudioObjectPropertyAddress a = addr(kAudioHardwarePropertyProcessObjectList);
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &a, 0, NULL, &size) != noErr) return 0;
    int count = (int)(size / sizeof(AudioObjectID));
    AudioObjectID *ids = (AudioObjectID *)malloc(size);
    if (!ids) return 0;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, NULL, &size, ids) != noErr) {
        free(ids);
        return 0;
    }
    int written = 0;
    for (int i = 0; i < count && written < max; i++) {
        AudioObjectPropertyAddress pidAddr = addr(kAudioProcessPropertyPID);
        pid_t pid = 0;
        UInt32 pidSize = sizeof(pid);
        if (AudioObjectGetPropertyData(ids[i], &pidAddr, 0, NULL, &pidSize, &pid) != noErr) continue;
        out[written].object_id = ids[i];
        out[written].pid = pid;
        AudioObjectPropertyAddress runAddr = addr(kAudioProcessPropertyIsRunningOutput);
        UInt32 playing = 0;
        UInt32 runSize = sizeof(playing);
        AudioObjectGetPropertyData(ids[i], &runAddr, 0, NULL, &runSize, &playing);
        out[written].playing = playing ? 1 : 0;
        copy_cfstring(ids[i], kAudioProcessPropertyBundleID, out[written].bundle_id, LR_NAME_LEN);
        written++;
    }
    free(ids);
    return written;
}

int32_t lr_parent_pid(int32_t pid) {
    struct proc_bsdinfo info;
    int n = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info));
    if (n != (int)sizeof(info)) return 0;
    return (int32_t)info.pbi_ppid;
}

struct lr_tap {
    AudioObjectID object;
    // A retained CATapDescription, kept to change its process list.
    void *description;
};

static NSArray<NSNumber *> *process_array(const uint32_t *process_ids, int count) {
    NSMutableArray<NSNumber *> *ids = [NSMutableArray arrayWithCapacity:(NSUInteger)count];
    for (int i = 0; i < count; i++) {
        [ids addObject:@(process_ids[i])];
    }
    return ids;
}

lr_tap *lr_create_tap(const uint32_t *process_ids, int count, char *tap_uid, int uid_len, int32_t *status) {
    @autoreleasepool {
        CATapDescription *desc =
            [[CATapDescription alloc] initStereoMixdownOfProcesses:process_array(process_ids, count)];
        desc.name = @"Listening Room engine";
        desc.privateTap = YES;
        desc.muteBehavior = CATapMutedWhenTapped;
        AudioObjectID object = 0;
        *status = AudioHardwareCreateProcessTap(desc, &object);
        if (*status != noErr) return NULL;
        lr_tap *tap = (lr_tap *)calloc(1, sizeof(lr_tap));
        if (!tap || copy_cfstring(object, kAudioTapPropertyUID, tap_uid, uid_len) != 0) {
            *status = -1;
            free(tap);
            AudioHardwareDestroyProcessTap(object);
            return NULL;
        }
        tap->object = object;
        tap->description = (void *)CFBridgingRetain(desc);
        return tap;
    }
}

int32_t lr_update_tap(lr_tap *tap, const uint32_t *process_ids, int count) {
    @autoreleasepool {
        CATapDescription *desc = (__bridge CATapDescription *)tap->description;
        desc.processes = process_array(process_ids, count);
        AudioObjectPropertyAddress a = addr(kAudioTapPropertyDescription);
        return AudioObjectSetPropertyData(tap->object, &a, 0, NULL, sizeof(CATapDescription *), &desc);
    }
}

void lr_destroy_tap(lr_tap *tap) {
    if (!tap) return;
    AudioHardwareDestroyProcessTap(tap->object);
    CFBridgingRelease(tap->description);
    free(tap);
}

uint32_t lr_create_aggregate(const char *out_uid, const char *mic_uid, const char *tap_uid) {
    @autoreleasepool {
        NSMutableArray *subs = [NSMutableArray array];
        [subs addObject:@{@(kAudioSubDeviceUIDKey) : [NSString stringWithUTF8String:out_uid]}];
        if (mic_uid && mic_uid[0] && strcmp(mic_uid, out_uid) != 0) {
            [subs addObject:@{
                @(kAudioSubDeviceUIDKey) : [NSString stringWithUTF8String:mic_uid],
                @(kAudioSubDeviceDriftCompensationKey) : @YES
            }];
        }
        NSMutableDictionary *desc = [@{
            @(kAudioAggregateDeviceNameKey) : @"Listening Room engine",
            @(kAudioAggregateDeviceUIDKey) : [[NSUUID UUID] UUIDString],
            @(kAudioAggregateDeviceMainSubDeviceKey) : [NSString stringWithUTF8String:out_uid],
            @(kAudioAggregateDeviceIsPrivateKey) : @YES,
            @(kAudioAggregateDeviceSubDeviceListKey) : subs
        } mutableCopy];
        if (tap_uid && tap_uid[0]) {
            desc[@(kAudioAggregateDeviceTapListKey)] = @[ @{
                @(kAudioSubTapUIDKey) : [NSString stringWithUTF8String:tap_uid],
                @(kAudioSubTapDriftCompensationKey) : @YES
            } ];
            // Leave tapautostart off. With it on, AudioDeviceStart waits for the
            // first tapped audio, so an empty tap never runs the IOProc.
        }
        AudioObjectID agg = 0;
        if (AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)desc, &agg) != noErr) return 0;
        return agg;
    }
}

void lr_destroy_aggregate(uint32_t device_id) {
    if (device_id) AudioHardwareDestroyAggregateDevice(device_id);
}

int lr_set_buffer_frames(uint32_t device_id, uint32_t frames) {
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyBufferFrameSize);
    UInt32 value = frames;
    return AudioObjectSetPropertyData(device_id, &a, 0, NULL, sizeof(value), &value) == noErr ? 0 : -1;
}

int lr_set_nominal_rate(uint32_t device_id, double rate) {
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyNominalSampleRate);
    Float64 value = rate;
    return AudioObjectSetPropertyData(device_id, &a, 0, NULL, sizeof(value), &value) == noErr ? 0 : -1;
}

double lr_nominal_rate(uint32_t device_id) {
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyNominalSampleRate);
    Float64 rate = 0;
    UInt32 size = sizeof(rate);
    if (AudioObjectGetPropertyData(device_id, &a, 0, NULL, &size, &rate) != noErr) return 0;
    return rate;
}

int lr_device_is_running(uint32_t device_id) {
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyDeviceIsRunning);
    UInt32 running = 0;
    UInt32 size = sizeof(running);
    if (AudioObjectGetPropertyData(device_id, &a, 0, NULL, &size, &running) != noErr) return 0;
    return running ? 1 : 0;
}

static uint32_t get_u32(AudioObjectID object, AudioObjectPropertySelector selector, AudioObjectPropertyScope scope) {
    AudioObjectPropertyAddress a = addr(selector);
    a.mScope = scope;
    UInt32 value = 0;
    UInt32 size = sizeof(value);
    return AudioObjectGetPropertyData(object, &a, 0, NULL, &size, &value) == noErr ? value : 0;
}

uint32_t lr_buffer_frames(uint32_t device_id) {
    return get_u32(device_id, kAudioDevicePropertyBufferFrameSize, kAudioObjectPropertyScopeGlobal);
}

uint32_t lr_latency_frames(uint32_t device_id, int input) {
    AudioObjectPropertyScope scope = input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput;
    uint32_t frames = get_u32(device_id, kAudioDevicePropertyLatency, scope)
        + get_u32(device_id, kAudioDevicePropertySafetyOffset, scope);
    AudioObjectPropertyAddress a = addr(kAudioDevicePropertyStreams);
    a.mScope = scope;
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(device_id, &a, 0, NULL, &size) != noErr || size == 0) return frames;
    AudioStreamID *streams = (AudioStreamID *)malloc(size);
    if (!streams) return frames;
    if (AudioObjectGetPropertyData(device_id, &a, 0, NULL, &size, streams) == noErr && size > 0) {
        // The output device's streams come first and the mic's last.
        AudioStreamID stream = streams[input ? size / sizeof(AudioStreamID) - 1 : 0];
        frames += get_u32(stream, kAudioStreamPropertyLatency, kAudioObjectPropertyScopeGlobal);
    }
    free(streams);
    return frames;
}

static _Atomic uint32_t dropouts;

uint32_t lr_dropouts(void) {
    return atomic_load_explicit(&dropouts, memory_order_relaxed);
}

void lr_request_mic_access(void) {
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {
        (void)granted;
    }];
}

int lr_mic_permission(void) {
    return (int)[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
}

typedef struct {
    lr_audio_cb cb;
    void *ctx;
    /// Where the next block should start. 0 before the first.
    double next_sample;
} lr_ioproc_box;

/// Frames every buffer can supply, so the mixer never reads past the shortest one.
static uint32_t shared_frames(uint32_t frames, const AudioBuffer *b) {
    if (!b->mData || b->mNumberChannels == 0) return frames;
    uint32_t n = b->mDataByteSize / (uint32_t)(sizeof(float) * b->mNumberChannels);
    return n < frames ? n : frames;
}

static OSStatus lr_ioproc(
    AudioObjectID device,
    const AudioTimeStamp *now,
    const AudioBufferList *input,
    const AudioTimeStamp *input_time,
    AudioBufferList *output,
    const AudioTimeStamp *output_time,
    void *client
) {
    (void)device;
    (void)now;
    (void)input_time;
#ifdef __x86_64__
    // Treat numbers too small to hear as zero. Intel chips take many times longer over them, and every
    // fade and meter ends in some.
    _mm_setcsr(_mm_getcsr() | 0x8040);
#endif
    lr_ioproc_box *box = (lr_ioproc_box *)client;
    const float *in_data[LR_MAX_BUFS];
    uint32_t in_ch[LR_MAX_BUFS];
    float *out_data[LR_MAX_BUFS];
    uint32_t out_ch[LR_MAX_BUFS];
    uint32_t in_n = 0, out_n = 0, frames = UINT32_MAX;

    if (output) {
        for (UInt32 i = 0; i < output->mNumberBuffers && out_n < LR_MAX_BUFS; i++) {
            AudioBuffer *b = &output->mBuffers[i];
            if (b->mData) memset(b->mData, 0, b->mDataByteSize);
            out_data[out_n] = (float *)b->mData;
            out_ch[out_n] = b->mNumberChannels;
            frames = shared_frames(frames, b);
            out_n++;
        }
    }
    if (input) {
        for (UInt32 i = 0; i < input->mNumberBuffers && in_n < LR_MAX_BUFS; i++) {
            const AudioBuffer *b = &input->mBuffers[i];
            in_data[in_n] = (const float *)b->mData;
            in_ch[in_n] = b->mNumberChannels;
            frames = shared_frames(frames, b);
            in_n++;
        }
    }
    if (box && output_time && (output_time->mFlags & kAudioTimeStampSampleTimeValid) && frames != UINT32_MAX) {
        // A callback that ran late makes Core Audio skip ahead.
        if (box->next_sample > 0 && output_time->mSampleTime > box->next_sample + 0.5) {
            atomic_fetch_add_explicit(&dropouts, 1, memory_order_relaxed);
        }
        box->next_sample = output_time->mSampleTime + frames;
    }
    if (box && box->cb && frames != UINT32_MAX) {
        box->cb(box->ctx, in_data, in_ch, in_n, out_data, out_ch, out_n, frames);
    }
    return noErr;
}

int lr_start_ioproc(uint32_t device_id, lr_audio_cb cb, void *ctx, lr_ioproc_handle *out) {
    lr_ioproc_box *box = (lr_ioproc_box *)calloc(1, sizeof(lr_ioproc_box));
    if (!box) return -1;
    box->cb = cb;
    box->ctx = ctx;
    AudioDeviceIOProcID proc = NULL;
    OSStatus created = AudioDeviceCreateIOProcID(device_id, lr_ioproc, box, &proc);
    if (created != noErr) {
        fprintf(stderr, "AudioDeviceCreateIOProcID failed: %d\n", (int)created);
        free(box);
        return -1;
    }
    OSStatus started = AudioDeviceStart(device_id, proc);
    if (started != noErr) {
        fprintf(stderr, "AudioDeviceStart failed: %d\n", (int)started);
        AudioDeviceDestroyIOProcID(device_id, proc);
        free(box);
        return -1;
    }
    out->proc = proc;
    out->box = box;
    return 0;
}

void lr_stop_ioproc(uint32_t device_id, lr_ioproc_handle *io) {
    if (!io || !io->proc) return;
    AudioDeviceStop(device_id, (AudioDeviceIOProcID)io->proc);
    AudioDeviceDestroyIOProcID(device_id, (AudioDeviceIOProcID)io->proc);
    free(io->box);
    io->proc = NULL;
    io->box = NULL;
}
