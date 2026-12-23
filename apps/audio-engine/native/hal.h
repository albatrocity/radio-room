#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { LR_NAME_LEN = 256, LR_UID_LEN = 256, LR_MAX_DEVICES = 64, LR_MAX_PROCS = 256 };

/// Some drivers put every channel in its own buffer. Room for 128 channels each way, and the tap.
enum { LR_MAX_BUFS = 136 };

typedef struct {
    char name[LR_NAME_LEN];
    char uid[LR_UID_LEN];
    int input_channels;
    int output_channels;
} lr_device;

typedef struct {
    uint32_t object_id;
    int32_t pid;
    int playing;
    char bundle_id[LR_NAME_LEN];
} lr_proc;

typedef void (*lr_audio_cb)(
    void *ctx,
    const float *const *in_data,
    const uint32_t *in_channels,
    uint32_t in_bufs,
    float *const *out_data,
    const uint32_t *out_channels,
    uint32_t out_bufs,
    uint32_t frames
);

int lr_list_devices(lr_device *out, int max);
int lr_default_uid(int input, char *uid, int uid_len);
int lr_list_processes(lr_proc *out, int max);
int32_t lr_parent_pid(int32_t pid);

typedef struct lr_tap lr_tap;

/// Status is an OSStatus: 0 on success.
lr_tap *lr_create_tap(const uint32_t *process_ids, int count, char *tap_uid, int uid_len, int32_t *status);
int32_t lr_update_tap(lr_tap *tap, const uint32_t *process_ids, int count);
void lr_destroy_tap(lr_tap *tap);

uint32_t lr_create_aggregate(const char *out_uid, const char *mic_uid, const char *tap_uid);
void lr_destroy_aggregate(uint32_t device_id);
int lr_set_buffer_frames(uint32_t device_id, uint32_t frames);
int lr_set_nominal_rate(uint32_t device_id, double rate);
double lr_nominal_rate(uint32_t device_id);
int lr_device_is_running(uint32_t device_id);
uint32_t lr_buffer_frames(uint32_t device_id);
/// Frames of delay the device and its driver report, without the buffer.
uint32_t lr_latency_frames(uint32_t device_id, int input);
/// Times the callback was late and audio was skipped, since the engine started.
uint32_t lr_dropouts(void);
void lr_request_mic_access(void);
/// 0 not asked yet, 1 restricted, 2 denied, 3 allowed.
int lr_mic_permission(void);

typedef struct {
    void *proc;
    void *box;
} lr_ioproc_handle;

int lr_start_ioproc(uint32_t device_id, lr_audio_cb cb, void *ctx, lr_ioproc_handle *out);
void lr_stop_ioproc(uint32_t device_id, lr_ioproc_handle *io);

#ifdef __cplusplus
}
#endif
