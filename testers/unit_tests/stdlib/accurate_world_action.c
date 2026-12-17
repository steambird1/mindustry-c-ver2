/* EXPECT: 1 */
// BACKEND: accurate
// WORLD: basic
// TICKS: 40
// DEVICE: switch1 enabled true
// ACTION: ^control enabled switch1 true x x$
// ACTION-COUNT: 1
// EMIT: control enabled switch1 true
auto device message1;
auto device switch1;

void main() {
    control("enabled", switch1, true);
    print((bool)sensor(switch1, @enabled));
    printflush(message1);
    stop();
}
