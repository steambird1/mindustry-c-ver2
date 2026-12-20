/*
button.h : Button support for Mindustry switches.

The original createButton()/hasPressedDev()/hasPressed() API is kept intact.
Value-style edge and debounce helpers are added on top for callers that want
short-press detection without hidden globals or memory blocks.
*/

#include "mindc_min.h"

#ifndef _BUTTON_H
#define _BUTTON_H

#include "control.h"

struct button {
    device buttonDevice;
    bool buttonReset;
};

typedef struct button button_t;

button_t createButton(const device buttonDevice, const bool buttonReset) {
    button_t tmp;
    tmp.buttonDevice = buttonDevice; tmp.buttonReset = buttonReset;
    return tmp;
}

bool hasPressedDev(device buttonDevice, const bool buttonReset) {
    bool result = (bool)sensor(buttonDevice, @enabled);
    if (buttonReset) {
        control("enabled", buttonDevice, false);
    }
    return result;
}

bool hasPressed(button buttonObject) {
    return hasPressedDev(buttonObject.buttonDevice, buttonObject.buttonReset);
}

/* Alias with an explicit device-first spelling. */
bool button_pressed(device buttonDevice, bool buttonReset) {
    return hasPressedDev(buttonDevice, buttonReset);
}

/* Stateful edge detector: remembers the previous raw sample in one bool. */
struct button_edge {
    bool last;
};

struct button_edge button_edge_init(bool initial) {
    struct button_edge e;
    e.last = initial;
    return e;
}

struct button_edge_result {
    struct button_edge state;
    bool value;
    bool pressed;
    bool released;
};

/*
Read the switch once and report both its current value and rising/falling
edges relative to the previous sample. Assign the returned state back:
    edge = button_edge_update(edge, switch1, false).state;
*/
struct button_edge_result button_edge_update(struct button_edge e, device d, bool reset) {
    struct button_edge_result out;
    bool value = hasPressedDev(d, reset);
    out.state = e;
    out.value = value;
    out.pressed = value && !e.last;
    out.released = !value && e.last;
    out.state.last = value;
    return out;
}

/*
Debounced switch state: `debounce` holds the stable value and candidate
timer; `raw` is the last sample, provided for diagnostics.
*/
struct button_debounce {
    struct ctl_debounce debounce;
    bool raw;
};

struct button_debounce button_debounce_init(bool initial, long now_ms) {
    struct button_debounce b;
    b.debounce = ctl_debounce_init(initial, now_ms);
    b.raw = initial;
    return b;
}

struct button_debounce_result {
    struct button_debounce state;
    bool value;
    bool pressed;
    bool released;
};

/*
Sample the switch and feed it to the debounce state machine. `stable_ms` is
the required stable time (non-positive switches immediately). The returned
value is the new stable state; pressed/released are single-call edges of that
stable state. With reset=true the switch is cleared after each read, so the
raw sample is only high on the press call; use reset=false with debouncing.
*/
struct button_debounce_result button_debounce_update(struct button_debounce b,
                                                     device d, bool reset,
                                                     long now_ms, long stable_ms) {
    struct button_debounce_result out;
    bool before = b.debounce.value;
    bool raw = hasPressedDev(d, reset);
    b.raw = raw;
    b.debounce = ctl_debounce_update(b.debounce, raw, now_ms, stable_ms);
    out.state = b;
    out.value = b.debounce.value;
    out.pressed = out.value && !before;
    out.released = !out.value && before;
    return out;
}

#endif
