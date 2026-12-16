/* EXPECT: 0 */
// LIVE: ticks=4
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=switch1 block=switch x=14 y=10
// LIVE-LINK: proc1 message1 switch1
// DEVICE: switch1 enabled false
auto device message1;
auto device switch1;

void main() {
    control("enabled", switch1, false);
    bool enabled = (bool)sensor(switch1, @enabled);
    print(enabled);
    printflush(message1);
    stop();
}
