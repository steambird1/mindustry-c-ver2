/* EXPECT-APPROX: 0.001 1 42.5 10.5 20.5 11 1 1234 1 */
// MEMORY: shared1=64:shared:1, priv1=64:private
// BACKEND: live
// LIVE: ticks=1000
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=shared1 block=memory-cell x=12 y=10
// LIVE-DEVICE: name=priv1 block=memory-cell x=14 y=10
// LIVE-PEER: name=procA file=peers/live_sync_peer.c x=5 y=5
// LIVE-PROCESSOR: name=proc1 x=8 y=5
// LIVE-LINK: proc1 message1 shared1 priv1
// LIVE-LINK: procA shared1 priv1
#include "sync.h"
auto device message1;

shared struct sync_mailbox mb = noinit;
shared double ring_data[4] = noinit;
shared struct sync_ring ring = noinit;
shared int flags[2] = noinit;
shared int turn = noinit;
shared int levels[2] = noinit;
shared int turns[2] = noinit;
shared struct sync_heartbeat hb = noinit;
shared int stage = noinit;
shared int counter = noinit;

void main() {
    sync_mailbox_init(&mb);
    sync_ring_init(&ring, 4);
    sync_peterson_init(flags, &turn);
    sync_filter_init(levels, turns, 2);
    sync_heartbeat_init(&hb);
    counter = 0;
    stage = 1;

    while (stage < 2) {
        wait(0);
    }

    struct sync_recv_result mail = sync_mailbox_recv(&mb);
    struct sync_double_result first = sync_ring_pop(&ring, ring_data);
    struct sync_double_result second = sync_ring_pop(&ring, ring_data);
    struct sync_heartbeat beat = sync_heartbeat_read(&hb);

    print((int)mail.ok);
    print(" ");
    print(mail.value);
    print(" ");
    print(first.value);
    print(" ");
    print(second.value);
    print(" ");
    print(counter);
    print(" ");
    print(beat.value);
    print(" ");
    print(beat.last_ms);
    print(" ");
    print((int)sync_watchdog_expired(beat, 5000, 1000));
    printflush(message1);
    stage = 3;
    stop();
}
