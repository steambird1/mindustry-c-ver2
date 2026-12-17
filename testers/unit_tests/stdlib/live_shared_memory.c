/* EXPECT: 7 */
// MEMORY: shared1=64:shared:1, priv1=64:private
// LIVE: ticks=30
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=shared1 block=memory-cell x=12 y=10
// LIVE-DEVICE: name=priv1 block=memory-cell x=14 y=10
// LIVE-PEER: name=procA file=peers/live_shared_memory_peer.c x=5 y=5
// LIVE-PROCESSOR: name=proc1 x=8 y=5
// LIVE-LINK: proc1 message1 shared1 priv1
// LIVE-LINK: procA shared1 priv1
// SHARED: shared1 4 7
auto device message1;
shared int box = noinit;
shared int ready = noinit;

void main() {
    ready = 1;
    while (box == 0) {
    }
    print(box);
    printflush(message1);
    stop();
}
