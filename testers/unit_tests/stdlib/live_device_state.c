/* EXPECT: 120|100|5|30 */
// LIVE: ticks=4
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=container1 block=container x=12 y=10 items=copper:100,lead:20 health=30
// LIVE-DEVICE: name=tank1 block=liquid-container x=14 y=10 liquids=water:5
// LIVE-LINK: proc1 message1 container1 tank1
// DEVICE: container1 health 30
// DEVICE: container1 items.copper 100
// DEVICE: container1 totalItems 120
// DEVICE: tank1 liquids.water 5
auto device message1;
auto device container1;
auto device tank1;

void main() {
    print((int)sensor(container1, @totalItems));
    print("|");
    print((int)sensor(container1, @copper));
    print("|");
    print((int)sensor(tank1, @water));
    print("|");
    print((int)sensor(container1, @health));
    printflush(message1);
    stop();
}
