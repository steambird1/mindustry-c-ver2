/* EXPECT: 1|0|1|1|0|1 */
// LIVE: ticks=80
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=20 y=20
// UNIT-CONTROLLED: dagger true
#include "unit.h"
auto device message1;

void main() {
    ubind(@dagger);
    device u = (device)@unit;
    print((int)unit_alive(u));
    print("|");
    print((int)unit_within(u, 30, 20, 2));
    print("|");
    print((int)unit_within(u, 20, 20, 2));
    print("|");
    print((int)unit_arrive(u, 20, 20, 2));
    print("|");
    print((int)unit_arrive(u, 24, 20, 1));
    print("|");
    print((int)(bool)sensor(u, @controlled));
    printflush(message1);
    stop();
}
