/*
debug.h : Observability and debugging helpers.

Everything is caller-state or output-only: timers, heartbeats and ring logs
are value structs, ring storage is a caller-owned array handle, and no global
mutable state is introduced. debug_assert is controlled by NDEBUG in the
usual C way; the other helpers never change control flow unless debug_fail is
called explicitly.

A debug HUD helper is available on v150+ because display text uses printchar
and draw print; it draws into the current display buffer and leaves
display_flush() to the caller.
*/

#ifndef _MINDC_DEBUG_H
#define _MINDC_DEBUG_H

#include "mindc_min.h"
#include "text.h"

/* Millisecond clock and instruction-rate helpers. */
long debug_now_ms() {
    return (long)@time;
}

int debug_ipt() {
    return (int)@ipt;
}

struct debug_timer {
    long start_ms;
};

struct debug_timer debug_timer_start() {
    struct debug_timer t;
    t.start_ms = (long)@time;
    return t;
}

struct debug_timer debug_timer_start_at(long now_ms) {
    struct debug_timer t;
    t.start_ms = now_ms;
    return t;
}

long debug_timer_elapsed(struct debug_timer t, long now_ms) {
    return now_ms - t.start_ms;
}

double debug_timer_elapsed_seconds(struct debug_timer t, long now_ms) {
    return (double)(now_ms - t.start_ms) / 1000.0;
}

/* Value-style heartbeat and watchdog. */
struct debug_heartbeat {
    int value;
    long last_ms;
};

struct debug_heartbeat debug_heartbeat_init(long now_ms) {
    struct debug_heartbeat h;
    h.value = 0;
    h.last_ms = now_ms;
    return h;
}

struct debug_heartbeat debug_heartbeat_beat(struct debug_heartbeat h, long now_ms) {
    h.value = h.value + 1;
    h.last_ms = now_ms;
    return h;
}

/* True when timeout_ms has elapsed; a non-positive timeout expires at once. */
bool debug_watchdog_expired(struct debug_heartbeat h, long now_ms, long timeout_ms) {
    if (timeout_ms <= 0) return true;
    return now_ms - h.last_ms >= timeout_ms;
}

/*
Ring log over a caller-owned array. Writes overwrite the oldest entry once
full; read indices are 0 = oldest through count - 1 = newest.
*/
struct debug_log {
    double data[];
    int head;
    int count;
    int cap;
};

struct debug_log debug_log_bind(double buf[]) {
    struct debug_log log;
    log.data = buf;
    log.head = 0;
    log.count = 0;
    log.cap = lenof(buf);
    return log;
}

struct debug_log debug_log_clear(struct debug_log log) {
    log.head = 0;
    log.count = 0;
    return log;
}

int debug_log_count(struct debug_log log) {
    return log.count;
}

int debug_log_capacity(struct debug_log log) {
    return log.cap;
}

struct debug_log debug_log_write(struct debug_log log, double value) {
    if (log.cap <= 0) return log;
    if (log.count < log.cap) {
        int index = (log.head + log.count) % log.cap;
        log.data[index] = value;
        log.count++;
    } else {
        log.data[log.head] = value;
        log.head = (log.head + 1) % log.cap;
    }
    return log;
}

struct debug_log_entry_result {
    double value;
    bool ok;
};

struct debug_log_entry_result debug_log_at(struct debug_log log, int index) {
    struct debug_log_entry_result out;
    out.value = 0.0;
    out.ok = false;
    if (index < 0 || index >= log.count || log.cap <= 0) return out;
    out.value = log.data[(log.head + index) % log.cap];
    out.ok = true;
    return out;
}

/* Print all log entries oldest-to-newest separated by spaces. */
void debug_log_dump(struct debug_log log) {
    for (int i = 0; i < log.count; i++) {
        if (i > 0) print(" ");
        print(log.data[(log.head + i) % log.cap]);
    }
}

/* Print `label=value`, `label=true/false` or `label: message`. */
void debug_print_value(string_t label, double value) {
    print(label);
    print("=");
    print(value);
}

void debug_print_bool(string_t label, bool value) {
    print(label);
    print("=");
    if (value) {
        print("true");
    } else {
        print("false");
    }
}

void debug_warn(string_t message) {
    print("[debug] ");
    print(message);
}

/* Print a failure line and stop; used by debug_assert and explicit callers. */
void debug_fail(string_t message, int line) {
    print("[debug] fail at line ");
    print(line);
    print(": ");
    print(message);
    stop();
}

/*
Assertion macro. With NDEBUG defined the whole check (including the message
expression) disappears, matching the C assert convention.
*/
#ifndef NDEBUG
#define debug_assert(condition, message) do { if (!(condition)) debug_fail((message), __LINE__); } while (0)
#else
#define debug_assert(condition, message) ((void)0)
#endif

#if __MINDC_TARGET_VERSION__ >= 150
#include "display.h"

/* Value-style HUD cursor: each line draws at y + line * line_height. */
struct debug_hud {
    double x;
    double y;
    double line_height;
    int line;
    int align;
};

struct debug_hud debug_hud_start(double x, double y, double line_height, int align) {
    struct debug_hud hud;
    hud.x = x;
    hud.y = y;
    hud.line_height = line_height;
    hud.line = 0;
    hud.align = align;
    return hud;
}

/* Draw a native string at the current line and advance the cursor. */
struct debug_hud debug_hud_text(device display, struct debug_hud hud, string_t text) {
    struct debug_hud out = hud;
    display_text(out.x, out.y + (double)out.line * out.line_height, text, out.align);
    out.line = out.line + 1;
    return out;
}

/* Print `label=value` into the text buffer, draw it, and advance the cursor. */
struct debug_hud debug_hud_value(device display, struct debug_hud hud, string_t label, double value) {
    struct debug_hud out = hud;
    print(label);
    print("=");
    print(value);
    display_print_buffer(out.x, out.y + (double)out.line * out.line_height, out.align);
    out.line = out.line + 1;
    return out;
}
#endif

#endif
