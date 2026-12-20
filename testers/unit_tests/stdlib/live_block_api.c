/* EXPECT: 4|1|30|1|20|5|0|1|1 */
// LIVE: ticks=40
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=switch1 block=switch x=12 y=10
// LIVE-DEVICE: name=container1 block=container x=14 y=10 items=copper:20,lead:5 health=30
// LIVE-DEVICE: name=tank1 block=liquid-container x=16 y=10 liquids=water:5
// LIVE-LINK: proc1 message1 switch1 container1 tank1
// DEVICE: switch1 enabled true
#include "link.h"
#include "block.h"
auto device message1;
auto device switch1;
auto device container1;
auto device tank1;

void main() {
    print(link_count());
    print("|");
    print((int)stricteq(link_find(@container), container1));
    print("|");
    print((int)block_health(container1));
    print("|");
    print((int)block_alive(container1));
    print("|");
    print(block_item_count(container1, @copper));
    print("|");
    print((int)block_liquid(tank1, @water));
    print("|");
    block_set_enabled(switch1, false);
    print((int)block_enabled(switch1));
    block_set_enabled(switch1, true);
    print("|");
    print((int)block_enabled(switch1));
    print("|");
    print((int)stricteq(block_type(container1), @container));
    printflush(message1);
    stop();
}
