/*
block.h : Typed sensor/control wrappers for linked buildings.

These are thin strategy-free wrappers around sensor/control/radar with fixed
literal action strings. A building is a device handle; missing or inapplicable
sensor properties read as 0/false/null according to the cast below. No memory
blocks, globals, or blocking loops are used.
*/

#ifndef _MINDC_BLOCK_H
#define _MINDC_BLOCK_H

#include "mindc_min.h"

/*
Building content type (@type) as a numeric block_t id. The indirection
through @id keeps the result a proper numeric block id; callers may compare
it with block constants or pass it to switch.
*/
block_t block_type(device b) {
    if (stricteq(b, null)) return (block_t)0;
    content_t t = sensor(b, @type);
    return (block_t)sensor(t, @id);
}

/* True when `b` is non-null, not dead, and has positive health. */
bool block_alive(device b) {
    if (stricteq(b, null)) return false;
    if ((bool)sensor(b, @dead)) return false;
    return (double)sensor(b, @health) > 0.0;
}

bool block_enabled(device b) {
    if (stricteq(b, null)) return false;
    return (bool)sensor(b, @enabled);
}

void block_set_enabled(device b, bool on) {
    control("enabled", b, on);
}

double block_health(device b) {
    if (stricteq(b, null)) return 0.0;
    return (double)sensor(b, @health);
}

double block_max_health(device b) {
    if (stricteq(b, null)) return 0.0;
    return (double)sensor(b, @maxHealth);
}

/*
Number of `item` in the building. Returns 0 when the building is null, does
not handle items, or the item is absent (sensor null casts to 0).
*/
int block_item_count(device b, item_t item) {
    if (stricteq(b, null)) return 0;
    return (int)sensor(b, item);
}

/* Amount of `liquid` in the building; 0 when absent/not applicable. */
double block_liquid(device b, liquid_t liquid) {
    if (stricteq(b, null)) return 0.0;
    return (double)sensor(b, liquid);
}

/*
Building configuration value (@config). The value may be a content handle or
null/other depending on the block type; it is returned as content_t.
*/
content_t block_config(device b) {
    if (stricteq(b, null)) return (content_t)null;
    return (content_t)sensor(b, @config);
}

/*
Set configuration. The compiler accepts the literal action "configure", which
Mindustry's logic parser normalizes to the "config" control action.
*/
void block_configure(device b, content_t value) {
    control("configure", b, value);
}

/*
Set building color using three components in 0..255 (the mlog control color
form accepted by the compiler). No alpha component is part of this action.
*/
void block_color(device b, double r, double g, double blue) {
    control("color", b, r, g, blue);
}

/* Point a turret at tile-space coordinates (x, y); shoot toggles firing. */
void block_shoot_at(device turret, double x, double y, bool shoot) {
    control("shoot", turret, x, y, shoot);
}

/* Target a specific unit object with a turret; shoot toggles firing. */
void block_shoot_unit(device turret, device target, bool shoot) {
    control("shootp", turret, target, shoot);
}

/* Compatibility names from the original block.h design sketch. */
void turret_shoot_at(device turret, double x, double y, bool shoot) {
    block_shoot_at(turret, x, y, shoot);
}

void turret_shoot_unit(device turret, device target, bool shoot) {
    block_shoot_unit(turret, target, shoot);
}

/*
Radar wrappers with fixed literal filters/sorts. `reverse` selects the
farthest matching unit (true) instead of the nearest (false).
*/
device radar_nearest_enemy(device from, bool reverse) {
    return radar("enemy", "any", "any", "distance", from, reverse ? 1 : 0);
}

device block_radar_nearest_enemy(device from, bool reverse) {
    return radar_nearest_enemy(from, reverse);
}

#endif
