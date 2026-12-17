/* EXPECT: 1 */
// WORLD: basic
// LIVE: ticks=4
// LIVE-LINK: proc1 message1 switch1
// DEVICE: switch1 enabled true
auto device message1;
auto device switch1;

void main() {
    control("enabled", switch1, true);
    print((bool)sensor(switch1, @enabled));
    printflush(message1);
    stop();
}
