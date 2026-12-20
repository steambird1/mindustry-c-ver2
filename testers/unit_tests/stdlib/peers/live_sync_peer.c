// MEMORY: shared1=64:shared:1, priv1=64:private
#include "sync.h"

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
    while (stage < 1) {
        wait(0);
    }
    sync_mailbox_send(&mb, 42.5);
    sync_ring_push(&ring, ring_data, 10.5);
    sync_ring_push(&ring, ring_data, 20.5);

    sync_peterson_lock_wait(flags, &turn, 1);
    counter = counter + 1;
    sync_peterson_unlock(flags, 1);

    sync_filter_lock_wait(levels, turns, 1, 2);
    counter = counter + 10;
    sync_filter_unlock(levels, 1);

    sync_heartbeat_beat(&hb, 1234);
    stage = 2;
    stop();
}
