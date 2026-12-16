/* EXPECT: 7 */
// BACKEND: live
// LIVE: ticks=4
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=cell1 block=memory-cell x=12 y=10 memory=7,0,0
// LIVE-LINK: proc1 message1 cell1
// MEM: cell1 0 7
auto device message1;
auto device cell1;

void main() {
    int v = read(cell1, 0);
    print(v);
    printflush(message1);
    stop();
}
