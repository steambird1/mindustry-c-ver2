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

void main() {
    sync_mailbox_send(&mb, 1.0);
    sync_ring_push(&ring, ring_data, 1.0);
    sync_peterson_trylock(flags, &turn, 1);
    sync_peterson_unlock(flags, 1);
    sync_filter_unlock(levels, 1);
    sync_heartbeat_beat(&hb, 1);
    printflush(message1);
    stop();
}
