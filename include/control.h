/*
control.h : Stateless scalar control helpers and small value-style state
machines (debounce). Angles are in degrees, matching the built-in Mindustry
trig functions. All state is returned by value in caller-owned structs.
*/

#ifndef _MINDC_CONTROL_H
#define _MINDC_CONTROL_H

#include "mindc_min.h"

double ctl_clamp(double v, double lo, double hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

double ctl_lerp(double a, double b, double t) {
    return a + (b - a) * t;
}

double ctl_remap(double v, double in_lo, double in_hi, double out_lo, double out_hi) {
    if (in_hi == in_lo) return out_lo;
    double t = (v - in_lo) / (in_hi - in_lo);
    return out_lo + (out_hi - out_lo) * t;
}

double ctl_ramp_limit(double current, double target, double max_delta) {
    if (max_delta < 0) max_delta = -max_delta;
    double delta = target - current;
    if (delta > max_delta) return current + max_delta;
    if (delta < -max_delta) return current - max_delta;
    return target;
}

/* Wrap degrees into [0, 360). */
double ctl_wrap_360(double deg) {
    double r = deg % 360.0;
    if (r < 0) r += 360.0;
    return r;
}

/* Wrap degrees into [-180, 180). */
double ctl_wrap_angle(double deg) {
    double r = ctl_wrap_360(deg);
    if (r >= 180.0) r -= 360.0;
    return r;
}

/*
Two-threshold hysteresis. `prev` is the previous output. The output turns on
when value exceeds `high` and turns off when value falls below `low`.
*/
bool ctl_hysteresis(double value, double low, double high, bool prev) {
    if (prev) return value >= low;
    return value > high;
}

double ctl_low_pass(double prev, double sample, double alpha) {
    return prev + (sample - prev) * alpha;
}

struct ctl_debounce {
    bool value;
    bool pending;
    long since_ms;
};

struct ctl_debounce ctl_debounce_init(bool initial, long now_ms) {
    struct ctl_debounce d;
    d.value = initial;
    d.pending = initial;
    d.since_ms = now_ms;
    return d;
}

/*
Feed a raw boolean sample. The candidate must remain equal to `raw` for
stable_ms before `value` changes. A non-positive stable_ms switches as soon
as raw differs (on that update).
*/
struct ctl_debounce ctl_debounce_update(struct ctl_debounce d, bool raw, long now_ms, long stable_ms) {
    if (stable_ms < 0) stable_ms = 0;
    if (raw != d.pending) {
        d.pending = raw;
        d.since_ms = now_ms;
    }
    if (d.pending != d.value && now_ms - d.since_ms >= stable_ms) {
        d.value = d.pending;
    }
    return d;
}

#endif
