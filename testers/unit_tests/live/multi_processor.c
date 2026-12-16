/* EXPECT: 12 */
// LIVE: ticks=8
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=cell1 block=memory-cell x=12 y=10
// LIVE-PEER: name=procA file=peers/multi_processor_peer.c x=5 y=5
// LIVE-PROCESSOR: name=proc1 x=8 y=5
// LIVE-LINK: proc1 cell1 message1
// LIVE-LINK: procA cell1
// MEM: cell1 0 11
// MEM: cell1 1 1
auto device cell1;
auto device message1;

void main() {
    int ready = 0;
    while (ready == 0) {
        ready = read(cell1, 1);
    }
    int x = read(cell1, 0);
    print(x + 1);
    printflush(message1);
    stop();
}
