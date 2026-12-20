/* EXPECT: router|stone|1|1 */
// BACKEND: live
// LIVE: ticks=220
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-PROCESSOR: block=world-processor x=5 y=5
// LIVE-LINK: proc1 message1
// STATE: wave 42
// RULE: unitCap 12
// FLAG: ready true
// TILE: 3 4 block router
// TILE: 1 1 floor stone
// TILE: 12 12 block duo
// TILE: 13 13 block duo
// UNIT-COUNT: 1
#include "world.h"
auto device message1;

void main() {
    world_set_block(@router, 3, 4, @sharded, 0);
    content_t block_now = world_get_block(3, 4);
    print(block_now);
    print("|");

    world_set_floor(@stone, 1, 1);
    print(world_get_floor(1, 1));
    print("|");

    world_fill_block(@router, 12, 12, 2, 2, @sharded, 0);
    world_replace_block(@router, @duo, 12, 12, 2, 2, @sharded, 0);

    world_rule_wave(42);
    world_rule_unit_cap(12);
    world_set_flag("ready", true);
    print((int)world_get_flag("ready"));
    print("|");

    device u = world_spawn(@dagger, 2, 2, 0, @sharded);
    print((int)(!stricteq(u, null)));
    if (!stricteq(u, null)) {
        world_status_apply_wet(u, 5);
        world_status_clear_wet(u);
    }
    world_effect_warn(2, 2);
    world_cutscene_pan(1, 1, 0.5);
    world_cutscene_zoom(1);
    world_cutscene_stop();
    world_explosion(@sharded, 2, 2, 1, 0, false, false, false, false);
    world_play_sound_global(0, 1, 1, 0, true);
    world_make_marker_shape(1, 2, 2, true);
    world_marker_move(1, 3, 3);
    world_marker_remove(1);
    printflush(message1);
    stop();
}
