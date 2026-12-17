/* EXPECT: 12|75 */
// LIVE: ticks=8
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=20 y=20 flag=5 health=75
// UNIT: dagger flag 12
// UNIT-APPROX: dagger health 1e-3 75
// UNIT-COUNT: 1
auto device message1;

void main() {
    ubind(@dagger);
    ucontrol("flag", 12);
    print((int)sensor(@unit, @flag));
    print("|");
    print((int)sensor(@unit, @health));
    printflush(message1);
    stop();
}
