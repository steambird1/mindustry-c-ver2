/* EXPECT: 1|1|1 */
// BACKEND: live
// LIVE: ticks=120
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-PROCESSOR: block=world-processor x=5 y=5
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=2 y=2
#include "world.h"
auto device message1;

void main() {
    world_query_rect_units(@sharded, 0, 0, 10, 10);
    null_t first = world_query_at(0);
    print((int)(!stricteq(first, null)));
    print("|");
    print((int)stricteq(world_query_at(99), null));
    print("|");
    world_query_circle_buildings(@sharded, 20, 20, 2);
    print((int)stricteq(world_query_at(0), null));
    printflush(message1);
    stop();
}
