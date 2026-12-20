/*
A shared-memory ABI template using the sync.h/shared_queue.h structs. Both
processors must declare the same objects in the same order in the same shared
block; only the code differs.
*/
/* LAYOUT: match */
/* PEER: other=peers/l09.peer.c */
// MEMORY: bank1=32:private, shared1=64:shared:1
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
    sync_mailbox_init(&mb);
    sync_ring_init(&ring, 4);
    sync_peterson_init(flags, &turn);
    sync_filter_init(levels, turns, 2);
    sync_heartbeat_init(&hb);
    printflush(message1);
    stop();
}
