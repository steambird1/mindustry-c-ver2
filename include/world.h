/*
world.h : High-level world-processor map scripting helpers.

World instructions are privileged: they only work on a world processor in the
map editor or an environment where world processors are explicitly enabled.
Ordinary logic processors cannot execute them. These functions are thin typed
wrappers with fixed literal action/layer/rule tokens (as required by the mlog
parser); they never block and never keep hidden state.

They are independent of archon.js: no extension registration is required, and
the names do not collide if archon.js is also included. Use archon.js directly
for an arbitrary literal status effect / rule / marker type beyond the fixed
wrappers below.

The asm wrappers are function-specifically noinline because `${...}` operands
are resolved in each helper's own scope. This is the same targeted pattern
used by display.h and mcolor.h; it is not a translation-unit pragma.

Coordinates are tile coordinates, matching getblock/setblock/spawn/spawnwave
and the regular Mindustry logic coordinate system.
*/

#ifndef _MINDC_WORLD_H
#define _MINDC_WORLD_H

#include "mindc_min.h"

#pragma noinline(world_get_floor, world_get_ore, world_get_block, world_get_building)
#pragma noinline(world_set_block, world_set_floor, world_set_ore)
#pragma noinline(world_query_rect_units, world_query_rect_buildings)
#pragma noinline(world_query_circle_units, world_query_circle_buildings, world_query_at)
#pragma noinline(world_spawn, world_spawn_wave, world_spawn_natural_wave)
#pragma noinline(world_weather_active, world_set_weather)
#pragma noinline(world_status_apply_burning, world_status_clear_burning)
#pragma noinline(world_status_apply_freezing, world_status_clear_freezing)
#pragma noinline(world_status_apply_wet, world_status_clear_wet)
#pragma noinline(world_status_apply_sapped, world_status_clear_sapped)
#pragma noinline(world_status_apply_electrified, world_status_clear_electrified)
#pragma noinline(world_status_apply_tarred, world_status_clear_tarred)
#pragma noinline(world_status_apply_overdrive, world_status_clear_overdrive)
#pragma noinline(world_status_apply_shielded, world_status_clear_shielded)
#pragma noinline(world_rule_wave, world_rule_wave_timer, world_rule_waves)
#pragma noinline(world_rule_wave_sending, world_rule_wave_spacing, world_rule_current_wave_time)
#pragma noinline(world_rule_attack_mode, world_rule_enemy_core_build_radius, world_rule_drop_zone_radius)
#pragma noinline(world_rule_unit_cap, world_rule_lighting, world_rule_can_game_over)
#pragma noinline(world_rule_pause_disabled, world_rule_ambient_light, world_rule_solar_multiplier)
#pragma noinline(world_rule_drag_multiplier, world_rule_map_area, world_rule_ban, world_rule_unban)
#pragma noinline(world_rule_team_build_speed, world_rule_team_unit_health, world_rule_team_unit_build_speed)
#pragma noinline(world_rule_team_unit_mine_speed, world_rule_team_unit_cost, world_rule_team_unit_damage)
#pragma noinline(world_rule_team_block_health, world_rule_team_block_damage)
#pragma noinline(world_message_notify, world_message_announce, world_message_toast, world_message_mission)
#pragma noinline(world_message_announce_wait, world_message_toast_wait, world_message_notify_wait)
#pragma noinline(world_locale_print, world_cutscene_pan, world_cutscene_zoom, world_cutscene_stop)
#pragma noinline(world_explosion, world_effect_warn, world_effect_spawn)
#pragma noinline(world_effect_place_block, world_effect_break_block)
#pragma noinline(world_play_sound_global, world_play_sound_positional)
#pragma noinline(world_make_marker_shape, world_make_marker_point, world_make_marker_text)
#pragma noinline(world_marker_remove, world_marker_move, world_marker_end_pos)
#pragma noinline(world_marker_radius, world_marker_flush_text)
#pragma noinline(world_get_flag, world_set_flag, world_set_prop)

/* ------------------------------------------------------------------ *
 * Tile queries and block/floor/ore updates
 * ------------------------------------------------------------------ */

content_t world_get_floor(int x, int y) {
    asm("getblock floor __return ${x} ${y}");
}

content_t world_get_ore(int x, int y) {
    asm("getblock ore __return ${x} ${y}");
}

content_t world_get_block(int x, int y) {
    asm("getblock block __return ${x} ${y}");
}

device world_get_building(int x, int y) {
    asm("getblock building __return ${x} ${y}");
}

void world_set_block(content_t block, int x, int y, content_t team, double rotation) {
    asm("setblock block ${block} ${x} ${y} ${team} ${rotation}");
}

void world_set_floor(content_t floor_block, int x, int y) {
    asm("setblock floor ${floor_block} ${x} ${y} @derelict 0");
}

void world_set_ore(content_t ore_block, int x, int y) {
    asm("setblock ore ${ore_block} ${x} ${y} @derelict 0");
}

void world_fill_block(content_t block, int x, int y, int width, int height,
                      content_t team, double rotation) {
    for (int dy = 0; dy < height; dy++) {
        for (int dx = 0; dx < width; dx++) {
            world_set_block(block, x + dx, y + dy, team, rotation);
        }
    }
}

void world_fill_floor(content_t floor_block, int x, int y, int width, int height) {
    for (int dy = 0; dy < height; dy++) {
        for (int dx = 0; dx < width; dx++) {
            world_set_floor(floor_block, x + dx, y + dy);
        }
    }
}

void world_fill_ore(content_t ore_block, int x, int y, int width, int height) {
    for (int dy = 0; dy < height; dy++) {
        for (int dx = 0; dx < width; dx++) {
            world_set_ore(ore_block, x + dx, y + dy);
        }
    }
}

/* Replace one block type with another inside a rectangular area. */
void world_replace_block(content_t from_block, content_t to_block,
                         int x, int y, int width, int height,
                         content_t team, double rotation) {
    for (int dy = 0; dy < height; dy++) {
        for (int dx = 0; dx < width; dx++) {
            int tx = x + dx;
            int ty = y + dy;
            content_t current = world_get_block(tx, ty);
            if (stricteq(current, from_block)) {
                world_set_block(to_block, tx, ty, team, rotation);
            }
        }
    }
}

/* ------------------------------------------------------------------ *
 * Query instruction wrappers
 * ------------------------------------------------------------------ */

void world_query_rect_units(content_t team, double x, double y,
                            double width, double height) {
    asm("query rect unit ${team} ${x} ${y} ${width} ${height}");
}

void world_query_rect_buildings(content_t team, double x, double y,
                                double width, double height) {
    asm("query rect building ${team} ${x} ${y} ${width} ${height}");
}

void world_query_circle_units(content_t team, double x, double y, double radius) {
    asm("query circle unit ${team} ${x} ${y} ${radius} ${radius}");
}

void world_query_circle_buildings(content_t team, double x, double y, double radius) {
    asm("query circle building ${team} ${x} ${y} ${radius} ${radius}");
}

/* Read the i-th result of the last query from @queries (null if out of range). */
null_t world_query_at(int index) {
    asm("read __return @queries ${index}");
}

/* ------------------------------------------------------------------ *
 * Unit / wave spawning, weather, status effects
 * ------------------------------------------------------------------ */

device world_spawn(content_t unit, double x, double y, double rotation, content_t team) {
    asm("spawn ${unit} ${x} ${y} ${rotation} ${team} __return");
}

void world_spawn_wave(int x, int y, bool natural) {
    asm("spawnwave ${x} ${y} ${natural}");
}

void world_spawn_natural_wave() {
    asm("spawnwave x x true");
}

bool world_weather_active(content_t weather) {
    asm("weathersense __return ${weather}");
}

void world_set_weather(content_t weather, bool active) {
    asm("weatherset ${weather} ${active}");
}

/* Fixed-literal status effect wrappers (common statuses). */
void world_status_apply_burning(device unit, double seconds) { asm("status false burning ${unit} ${seconds}"); }
void world_status_clear_burning(device unit) { asm("status true burning ${unit}"); }
void world_status_apply_freezing(device unit, double seconds) { asm("status false freezing ${unit} ${seconds}"); }
void world_status_clear_freezing(device unit) { asm("status true freezing ${unit}"); }
void world_status_apply_wet(device unit, double seconds) { asm("status false wet ${unit} ${seconds}"); }
void world_status_clear_wet(device unit) { asm("status true wet ${unit}"); }
void world_status_apply_sapped(device unit, double seconds) { asm("status false sapped ${unit} ${seconds}"); }
void world_status_clear_sapped(device unit) { asm("status true sapped ${unit}"); }
void world_status_apply_electrified(device unit, double seconds) { asm("status false electrified ${unit} ${seconds}"); }
void world_status_clear_electrified(device unit) { asm("status true electrified ${unit}"); }
void world_status_apply_tarred(device unit, double seconds) { asm("status false tarred ${unit} ${seconds}"); }
void world_status_clear_tarred(device unit) { asm("status true tarred ${unit}"); }
void world_status_apply_overdrive(device unit, double seconds) { asm("status false overdrive ${unit} ${seconds}"); }
void world_status_clear_overdrive(device unit) { asm("status true overdrive ${unit}"); }
void world_status_apply_shielded(device unit, double seconds) { asm("status false shielded ${unit} ${seconds}"); }
void world_status_clear_shielded(device unit) { asm("status true shielded ${unit}"); }

/* ------------------------------------------------------------------ *
 * Rules
 * ------------------------------------------------------------------ */

void world_rule_wave(int wave) { asm("setrule wave ${wave} x x x x"); }
void world_rule_wave_timer(bool enabled) { asm("setrule waveTimer ${enabled} x x x x"); }
void world_rule_waves(bool enabled) { asm("setrule waves ${enabled} x x x x"); }
void world_rule_wave_sending(bool enabled) { asm("setrule waveSending ${enabled} x x x x"); }
void world_rule_wave_spacing(double seconds) { asm("setrule waveSpacing ${seconds} x x x x"); }
void world_rule_current_wave_time(double seconds) { asm("setrule currentWaveTime ${seconds} x x x x"); }
void world_rule_attack_mode(bool enabled) { asm("setrule attackMode ${enabled} x x x x"); }
void world_rule_enemy_core_build_radius(double tiles) { asm("setrule enemyCoreBuildRadius ${tiles} x x x x"); }
void world_rule_drop_zone_radius(double tiles) { asm("setrule dropZoneRadius ${tiles} x x x x"); }
void world_rule_unit_cap(int cap) { asm("setrule unitCap ${cap} x x x x"); }
void world_rule_lighting(bool enabled) { asm("setrule lighting ${enabled} x x x x"); }
void world_rule_can_game_over(bool enabled) { asm("setrule canGameOver ${enabled} x x x x"); }
void world_rule_pause_disabled(bool disabled) { asm("setrule pauseDisabled ${disabled} x x x x"); }
void world_rule_ambient_light(double value) { asm("setrule ambientLight ${value} x x x x"); }
void world_rule_solar_multiplier(double value) { asm("setrule solarMultiplier ${value} x x x x"); }
void world_rule_drag_multiplier(double value) { asm("setrule dragMultiplier ${value} x x x x"); }
void world_rule_map_area(int x, int y, int width, int height) {
    asm("setrule mapArea x ${x} ${y} ${width} ${height}");
}
void world_rule_ban(content_t content) { asm("setrule ban ${content} x x x x"); }
void world_rule_unban(content_t content) { asm("setrule unban ${content} x x x x"); }

void world_rule_team_build_speed(content_t team, double value) { asm("setrule buildSpeed ${value} ${team} x x x"); }
void world_rule_team_unit_health(content_t team, double value) { asm("setrule unitHealth ${value} ${team} x x x"); }
void world_rule_team_unit_build_speed(content_t team, double value) { asm("setrule unitBuildSpeed ${value} ${team} x x x"); }
void world_rule_team_unit_mine_speed(content_t team, double value) { asm("setrule unitMineSpeed ${value} ${team} x x x"); }
void world_rule_team_unit_cost(content_t team, double value) { asm("setrule unitCost ${value} ${team} x x x"); }
void world_rule_team_unit_damage(content_t team, double value) { asm("setrule unitDamage ${value} ${team} x x x"); }
void world_rule_team_block_health(content_t team, double value) { asm("setrule blockHealth ${value} ${team} x x x"); }
void world_rule_team_block_damage(content_t team, double value) { asm("setrule blockDamage ${value} ${team} x x x"); }

/* ------------------------------------------------------------------ *
 * Messages, cutscene, effects, sounds, markers and flags
 * ------------------------------------------------------------------ */

bool world_message_notify() {
    asm("message notify x __return");
}

bool world_message_announce(double duration) {
    asm("message announce ${duration} __return");
}

bool world_message_toast(double duration) {
    asm("message toast ${duration} __return");
}

bool world_message_mission() {
    asm("message mission x __return");
}

/* Blocking variants yield until the message can be shown. */
void world_message_announce_wait(double duration) {
    asm("message announce ${duration} @wait");
}

void world_message_toast_wait(double duration) {
    asm("message toast ${duration} @wait");
}

void world_message_notify_wait() {
    asm("message notify x @wait");
}

void world_locale_print(string_t key) {
    asm("localeprint ${key}");
}

void world_cutscene_pan(double x, double y, double speed) {
    asm("cutscene pan ${x} ${y} ${speed} x");
}

void world_cutscene_zoom(double level) {
    asm("cutscene zoom ${level} x x x");
}

void world_cutscene_stop() {
    asm("cutscene stop x x x x");
}

void world_explosion(content_t team, int x, int y, double radius, double damage,
                     bool air, bool ground, bool pierce, bool show_effect) {
    asm("explosion ${team} ${x} ${y} ${radius} ${damage} ${air} ${ground} ${pierce} ${show_effect}");
}

void world_effect_warn(double x, double y) {
    asm("effect warn ${x} ${y} 0 0 0");
}

void world_effect_spawn(double x, double y) {
    asm("effect spawn ${x} ${y} 0 0 0");
}

void world_effect_place_block(double x, double y, double size) {
    asm("effect placeBlock ${x} ${y} ${size} 0 0");
}

void world_effect_break_block(double x, double y, double size) {
    asm("effect breakBlock ${x} ${y} ${size} 0 0");
}

void world_play_sound_global(int sound, double volume, double pitch,
                             double pan, bool limit) {
    asm("playsound false ${sound} ${volume} ${pitch} ${pan} x x ${limit}");
}

void world_play_sound_positional(int sound, double volume, double pitch,
                                 double x, double y, bool limit) {
    asm("playsound true ${sound} ${volume} ${pitch} x ${x} ${y} ${limit}");
}

void world_make_marker_shape(int id, double x, double y, bool replace) {
    asm("makemarker shape ${id} ${x} ${y} ${replace}");
}

void world_make_marker_point(int id, double x, double y, bool replace) {
    asm("makemarker point ${id} ${x} ${y} ${replace}");
}

void world_make_marker_text(int id, double x, double y, bool replace) {
    asm("makemarker text ${id} ${x} ${y} ${replace}");
}

void world_marker_remove(int id) {
    asm("setmarker remove ${id} x x x");
}

void world_marker_move(int id, double x, double y) {
    asm("setmarker pos ${id} ${x} ${y} x");
}

void world_marker_end_pos(int id, double x, double y) {
    asm("setmarker endPos ${id} ${x} ${y} x");
}

void world_marker_radius(int id, double radius) {
    asm("setmarker radius ${id} ${radius} x x");
}

void world_marker_flush_text(int id, bool fetch) {
    asm("setmarker flushText ${id} ${fetch} x x");
}

bool world_get_flag(string_t name) {
    asm("getflag __return ${name}");
}

void world_set_flag(string_t name, bool value) {
    asm("setflag ${name} ${value}");
}

void world_set_prop(content_t property, device target, null_t value) {
    asm("setprop ${property} ${target} ${value}");
}

#endif
