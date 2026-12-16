/* EXPECT: 1|1 */
// LIVE: ticks=8
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
auto device message1;

void main() {
    int t0 = (int)@tick;
    wait(0);
    wait(0);
    int t1 = (int)@tick;
    print(t1 > t0);
    print("|");
    print(t1 - t0 >= 2);
    printflush(message1);
    stop();
}
