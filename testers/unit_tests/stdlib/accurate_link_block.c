/* EXPECT: 4|1|1|1|1|1|1|1|1|1|1|30|100|20|5|0|1 */
// BACKEND: accurate
// WORLD: p0_devices
// NO-MEMORY
#include "link.h"
#include "block.h"
auto device message1;
auto device switch1;
auto device container1;
auto device tank1;

void main() {
    print(link_count());
    print("|");
    print((int)stricteq(link_at(0), message1));
    print("|");
    print((int)stricteq(link_at(1), switch1));
    print("|");
    print((int)stricteq(link_at(-1), null));
    print("|");
    print((int)stricteq(link_at(4), null));
    print("|");
    print((int)stricteq(link_find(@switch), switch1));
    print("|");
    print((int)stricteq(link_find(@container), container1));

    struct link_scan s = link_scan_start();
    while (!s.done && stricteq(s.found, null)) {
        s = link_scan_step(s, @container);
    }
    print("|");
    print((int)s.done);
    print("|");
    print((int)stricteq(s.found, container1));

    print("|");
    print((int)stricteq(block_type(container1), @container));
    print("|");
    print((int)block_alive(container1));
    print("|");
    print((int)block_health(container1));
    print("|");
    print((int)block_max_health(container1));
    print("|");
    print((int)block_item_count(container1, @copper));
    print("|");
    print((int)block_liquid(tank1, @water));
    print("|");
    print((int)block_enabled(switch1));
    block_set_enabled(switch1, true);
    print("|");
    print((int)block_enabled(switch1));
    printflush(message1);
    stop();
}
