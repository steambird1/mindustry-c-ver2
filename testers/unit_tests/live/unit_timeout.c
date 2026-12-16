// LIVE: ticks=620
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
// LIVE-UNIT: type=dagger team=sharded x=20 y=20
// UNIT-CONTROLLED: dagger false
// UNIT-MOVED: dagger
auto device message1;

void main() {
    ubind(@dagger);
    ucontrol("move", 21, 20);
    stop();
}
