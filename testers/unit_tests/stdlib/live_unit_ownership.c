/* EXPECT: 1|1|1|1|0|1|77|1|0|2|1|1 */
// LIVE: ticks=200
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=20 y=20 flag=5
// LIVE-UNIT: type=dagger team=sharded x=24 y=20 flag=0
// UNIT-COUNT: 2
#include "unit.h"
auto device message1;

void main() {
    int tag = unit_make_tag();
    print((int)(tag != 0));
    print("|");
    device a = unit_find_by_tag(@dagger, 5);
    print((int)(!stricteq(a, null)));
    print("|");
    print((int)unit_alive(a));
    print("|");
    print((int)unit_owned(a, 5));
    print("|");
    print((int)unit_is_free(a));
    print("|");
    device b = unit_find_free(@dagger, 77);
    print((int)(!stricteq(b, null)));
    print("|");
    print((int)sensor(b, @flag));
    print("|");
    print((int)unit_owned(b, 77));
    print("|");
    print((int)stricteq(b, a));
    print("|");
    print(unit_scan_count(@dagger));
    print("|");
    unit_release(b, 77);
    print((int)stricteq((int)sensor(b, @flag), 0));
    print("|");
    print((int)unit_owned(a, 5));
    printflush(message1);
    stop();
}
