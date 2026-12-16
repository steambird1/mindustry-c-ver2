/* EXPECT: 9|1|1 */
// LIVE: ticks=8
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=20 y=20
// LIVE-UNIT: type=dagger team=sharded x=22 y=20
// UNIT-FLAG: dagger 9
// UNIT-CONTROLLED: dagger true
auto device message1;

void main() {
    ubind(@dagger);
    ucontrol("flag", 9);
    bool nearFlag = false;
    ucontrol("within", 20, 20, 2, &nearFlag);
    print((int)sensor(@unit, @flag));
    print("|");
    print((bool)sensor(@unit, @controlled));
    print("|");
    print(nearFlag);
    printflush(message1);
    stop();
}
