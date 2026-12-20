/*
unit.h : Unit discovery, ownership tags, binding and non-blocking actions.

This module replaces the ad-hoc unit helpers in merui.h with small,
single-purpose functions. It owns no hidden state and needs no memory blocks:
all state is kept in the bound unit (its flag tag) or in caller variables.

Ownership protocol:
  - A processor claims a unit with a non-zero integer flag tag. The tag base
    can come from unit_make_tag(), which is derived from the processor tile
    position; callers may add a per-unit offset or keep the base itself.
  - unit_find_free() only claims alive, uncontrolled units whose flag is 0.
    unit_release() only clears the flag when it still equals the caller tag.
  - Unit control commands expire after roughly 10 seconds without a new
    ucontrol command. Callers that need long-lived control must reissue an
    action (for example unit_keep... / unit_move / unit_take) periodically.
  - Functions taking a device unit bind that exact unit when necessary via
    unit_bind_device(). ubind(type) is also used by the scan helpers; those
    helpers change the currently bound @unit.

All comparisons of unit/device identities and tags use strict comparison.
Coordinates and radii use the same tile-space coordinates as sensor @x/@y and
ucontrol move/approach/mine. The functions never block, wait, or print.
*/

#ifndef _MINDC_UNIT_H
#define _MINDC_UNIT_H

#include "mindc_min.h"

typedef int unit_tag_t;

/*
True when `u` is not null, is not dead and has positive health.
*/
bool unit_alive(device u) {
    if (stricteq(u, null)) return false;
    if ((bool)sensor(u, @dead)) return false;
    return (double)sensor(u, @health) > 0.0;
}

/*
Bind `u` as the current @unit. Returns false for null/dead/unbindable units.
*/
bool unit_bind_device(device u) {
    if (!unit_alive(u)) return false;
    if (!stricteq((device)@unit, u)) {
        ubind(u);
    }
    return stricteq((device)@unit, u);
}

/*
True when `u` carries exactly `tag` as its flag. Tag 0 means "unowned" and
never matches. The identity check is strict; no loose numeric tolerance is
applied to the tag.
*/
bool unit_owned(device u, int tag) {
    if (tag == 0 || stricteq(u, null)) return false;
    return stricteq(sensor(u, @flag), tag);
}

/*
A free unit is alive, not controlled by any logic processor, and has flag 0.
The caller still needs to claim it with unit_find_free() or a flag command.
*/
bool unit_is_free(device u) {
    if (!unit_alive(u)) return false;
    if ((bool)sensor(u, @controlled)) return false;
    if (!stricteq(sensor(u, @flag), 0)) return false;
    return true;
}

/*
Number of unit content types, matching @unitCount and lookup("unit", i).
Use unit_type_at(i) for i in [0, unit_type_count()).
*/
int unit_type_count() {
    return (int)@unitCount;
}

unit_t unit_type_at(int index) {
    content_t t = lookup("unit", index);
    return (unit_t)sensor(t, @id);
}

/*
Count units of `type` by cycling ubind(type) until the first unit appears
again. This temporarily uses and advances the processor's bind cursor.
It is intended for a stable unit population; dead/spawned units during the
scan can change the result.
*/
int unit_scan_count(unit_t type) {
    ubind(type);
    device start = (device)@unit;
    if (stricteq(start, null)) return 0;
    int count = 1;
    while (true) {
        ubind(type);
        device current = (device)@unit;
        if (stricteq(current, null) || stricteq(current, start)) break;
        count++;
    }
    return count;
}

/*
Find and claim a free unit of `type` using `tag`. `tag` must be non-zero.
Scans via ubind(type) once around the current bind cycle; returns null when
no free unit exists or the tag is 0. On success the returned unit is bound,
tagged and ready for ucontrol actions.
*/
device unit_find_free(unit_t type, int tag) {
    if (tag == 0) return (device)null;
    ubind(type);
    device start = (device)@unit;
    if (stricteq(start, null)) return (device)null;
    device current = start;
    while (true) {
        if (unit_is_free(current)) {
            ucontrol("flag", tag);
            return current;
        }
        ubind(type);
        current = (device)@unit;
        if (stricteq(current, null) || stricteq(current, start)) return (device)null;
    }
}

/*
Find an alive unit of `type` whose flag equals `tag`. Tag 0 returns null.
Scans via ubind(type) once around the current bind cycle. On success the
returned unit remains bound.
*/
device unit_find_by_tag(unit_t type, int tag) {
    if (tag == 0) return (device)null;
    ubind(type);
    device start = (device)@unit;
    if (stricteq(start, null)) return (device)null;
    device current = start;
    while (true) {
        if (unit_alive(current) && unit_owned(current, tag)) {
            return current;
        }
        ubind(type);
        current = (device)@unit;
        if (stricteq(current, null) || stricteq(current, start)) return (device)null;
    }
}

/*
Clear the flag of `u` only when it is still equal to the caller's `tag`.
Never clears another processor's tag and leaves other units untouched.
*/
void unit_release(device u, int tag) {
    if (!unit_owned(u, tag)) return;
    if (!unit_bind_device(u)) return;
    if (unit_owned(u, tag)) {
        ucontrol("flag", 0);
    }
}

/*
Compute a stable non-zero tag base for this processor from its tile position
in eighth-tile units. Different processor tiles produce different bases (for
ordinary map sizes) without any globals, randomness, or memory blocks.
*/
int unit_make_tag() {
    int x = (int)((double)@thisx * 8.0 + 0.5);
    int y = (int)((double)@thisy * 8.0 + 0.5);
    int tag = (x + 1) * 65537 + (y + 1) * 131;
    if (tag == 0) tag = 1;
    return tag;
}

/*
Coordinate distance check. Deliberately does not use ucontrol("within") so it
does not take control of a unit or refresh/steal another processor's control.
*/
bool unit_within(device u, double x, double y, double radius) {
    if (!unit_alive(u) || radius < 0.0) return false;
    double ux = (double)sensor(u, @x);
    double uy = (double)sensor(u, @y);
    double dx = ux - x;
    double dy = uy - y;
    return dx * dx + dy * dy <= radius * radius;
}

/*
Command the bound unit to move toward (x, y). Non-blocking; does nothing if
the unit cannot be bound.
*/
void unit_move(device u, double x, double y) {
    if (unit_bind_device(u)) {
        ucontrol("move", x, y);
    }
}

/*
Non-blocking arrival state helper: returns true when `u` is already within
`radius` of (x, y); otherwise issues unit_move(u, x, y) and returns false.
Call repeatedly from the main loop until it returns true.
*/
bool unit_arrive(device u, double x, double y, double radius) {
    if (!unit_alive(u)) return false;
    if (unit_within(u, x, y, radius)) return true;
    unit_move(u, x, y);
    return false;
}

/*
Command itemTake(from, item, amount) and report whether the unit now carries
at least `amount` of `item`. If it already carries enough this is a no-op
that returns true. Intended to be polled until it returns true.
*/
bool unit_take(device u, device from, item_t item, int amount) {
    if (amount <= 0 || !unit_alive(u)) return false;
    if (stricteq(from, null)) return false;
    if ((int)sensor(u, item) >= amount) return true;
    if (!unit_bind_device(u)) return false;
    ucontrol("itemTake", from, item, amount);
    return (int)sensor(u, item) >= amount;
}

/*
Command itemDrop(to, amount) and report whether the unit is now empty of
`item`. Does nothing and returns true when it carries none of that item.
Intended to be polled until it returns true; `amount` is the per-command
chunk size (5 drops at most amount; repeat calls drain larger stacks).
*/
bool unit_drop(device u, device to, item_t item, int amount) {
    if (amount <= 0 || !unit_alive(u)) return false;
    if (stricteq(to, null)) return false;
    if ((int)sensor(u, item) <= 0) return true;
    if (!unit_bind_device(u)) return false;
    ucontrol("itemDrop", to, amount);
    return (int)sensor(u, item) <= 0;
}

/*
Locate an ore tile for the bound unit (ulocate "ore"), command mine, and
report arrival. Returns false when no ore is found or when the unit is still
approaching; once within 2 tiles of the ore it issues mine and returns true.
*/
bool unit_mine(device u, item_t ore) {
    if (!unit_alive(u) || !unit_bind_device(u)) return false;
    int ore_x = 0;
    int ore_y = 0;
    bool found = false;
    device building = (device)null;
    ulocate("ore", ore, &ore_x, &ore_y, &found, &building);
    if (!found) return false;
    if (unit_within(u, (double)ore_x, (double)ore_y, 2.0)) {
        ucontrol("mine", ore_x, ore_y);
        return true;
    }
    ucontrol("mine", ore_x, ore_y);
    return false;
}

/*
Payload (Erekir) helpers. payTake(false) picks up a building/block payload;
payTake(true) picks up a unit payload. All are non-blocking.
*/
int unit_payload_count(device u) {
    if (stricteq(u, null)) return 0;
    return (int)sensor(u, @payloadCount);
}

content_t unit_payload_type(device u) {
    if (stricteq(u, null)) return (content_t)null;
    return (content_t)sensor(u, @payloadType);
}

bool unit_payload_take(device u) {
    if (!unit_alive(u) || !unit_bind_device(u)) return false;
    if ((int)sensor(@unit, @payloadCount) > 0) return true;
    ucontrol("payTake", 0);
    return (int)sensor(@unit, @payloadCount) > 0;
}

bool unit_payload_take_unit(device u) {
    if (!unit_alive(u) || !unit_bind_device(u)) return false;
    if ((int)sensor(@unit, @payloadCount) > 0) return true;
    ucontrol("payTake", 1);
    return (int)sensor(@unit, @payloadCount) > 0;
}

bool unit_payload_drop(device u) {
    if (!unit_alive(u) || !unit_bind_device(u)) return false;
    if ((int)sensor(@unit, @payloadCount) <= 0) return true;
    ucontrol("payDrop");
    return (int)sensor(@unit, @payloadCount) <= 0;
}

bool unit_payload_enter(device u) {
    if (!unit_alive(u) || !unit_bind_device(u)) return false;
    ucontrol("payEnter");
    return true;
}

#endif
