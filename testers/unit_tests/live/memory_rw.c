/* EXPECT: 43 */
// LIVE: ticks=4
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=cell1 block=memory-cell x=12 y=10
// LIVE-LINK: proc1 message1 cell1
// MEM: cell1 0 42
auto device message1;
auto device cell1;

void main() {
    write(42, cell1, 0);
    int v = read(cell1, 0);
    print(v + 1);
    printflush(message1);
    stop();
}
