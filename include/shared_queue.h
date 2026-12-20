/*
shared_queue.h : Single-cell shared-memory mailbox and ring queue helpers.

Objects live in file-scope shared memory declared by the application; this
header only defines the state structs and non-blocking operations on pointers
to those objects. Nothing is allocated or stored globally by the library.

Mindustry shared memory has no atomic compare-and-swap or memory barriers.
The helpers keep each field update to one cell and order writes explicitly,
which is sufficient for a single producer/consumer using the sequence/ack
handshake on one processor at a time, or for accesses protected by a lock in
sync.h. For multi-field protocols use a sequence/ack or lock rather than
assuming a single load/store is atomic across processors.

Standard declarations in every participating program (same order, same shared
block configuration/stable ids):

    shared struct sync_mailbox sync_mb = noinit;
    shared double queue_data[8] = noinit;
    shared struct sync_ring queue = noinit;
*/

#ifndef _MINDC_SHARED_QUEUE_H
#define _MINDC_SHARED_QUEUE_H

#include "mindc_min.h"

/* Single-producer/single-consumer mailbox protected by seq/ack. */
struct sync_mailbox {
    int seq;
    int ack;
    int state;
    double value;
};

#pragma noinline(sync_mailbox_init, sync_mailbox_send, sync_mailbox_recv, sync_mailbox_peek)
void sync_mailbox_init(shared struct sync_mailbox *mb) {
    mb->seq = 0;
    mb->ack = 0;
    mb->state = 0;
    mb->value = 0.0;
}

bool sync_mailbox_empty(shared struct sync_mailbox *mb) {
    return mb->seq == mb->ack;
}

bool sync_mailbox_full(shared struct sync_mailbox *mb) {
    return mb->seq != mb->ack;
}

/*
Send a value. Returns false without changing anything while the previous
message is still unacknowledged. The value is written before seq advances.
*/
bool sync_mailbox_send(shared struct sync_mailbox *mb, double value) {
    if (mb->seq != mb->ack) return false;
    mb->value = value;
    mb->state = 1;
    mb->seq = mb->seq + 1;
    return true;
}

struct sync_recv_result {
    double value;
    bool ok;
};

/*
Receive and acknowledge the pending message. Returns ok=false (value 0) when
empty. Acknowledging only after reading value keeps the payload alive until
the receiver has copied it.
*/
struct sync_recv_result sync_mailbox_recv(shared struct sync_mailbox *mb) {
    struct sync_recv_result out;
    out.value = 0.0;
    out.ok = false;
    if (mb->seq == mb->ack) return out;
    out.value = mb->value;
    out.ok = true;
    mb->ack = mb->seq;
    mb->state = 0;
    return out;
}

struct sync_recv_result sync_mailbox_peek(shared struct sync_mailbox *mb) {
    struct sync_recv_result out;
    out.value = 0.0;
    out.ok = false;
    if (mb->seq == mb->ack) return out;
    out.value = mb->value;
    out.ok = true;
    return out;
}

/* Fixed-capacity ring queue state; data lives in a separate shared array. */
struct sync_ring {
    int head;
    int tail;
    int count;
    int cap;
};

#pragma noinline(sync_ring_init, sync_ring_push, sync_ring_pop, sync_ring_peek, sync_ring_get)
void sync_ring_init(shared struct sync_ring *r, int cap) {
    if (cap < 0) cap = 0;
    r->head = 0;
    r->tail = 0;
    r->count = 0;
    r->cap = cap;
}

bool sync_ring_empty(shared struct sync_ring *r) {
    return r->count <= 0;
}

bool sync_ring_full(shared struct sync_ring *r) {
    return r->cap <= 0 || r->count >= r->cap;
}

int sync_ring_size(shared struct sync_ring *r) {
    return r->count;
}

struct sync_ring_push_result {
    bool ok;
};

/* Non-blocking push; returns false when full or capacity is zero. */
struct sync_ring_push_result sync_ring_push(shared struct sync_ring *r,
                                            shared double *data, double value) {
    struct sync_ring_push_result out;
    out.ok = false;
    if (r->cap <= 0 || r->count >= r->cap) return out;
    data[r->tail] = value;
    r->tail = (r->tail + 1) % r->cap;
    r->count = r->count + 1;
    out.ok = true;
    return out;
}

struct sync_double_result {
    double value;
    bool ok;
};

/* Non-blocking pop; returns ok=false (value 0) when empty. */
struct sync_double_result sync_ring_pop(shared struct sync_ring *r, shared double *data) {
    struct sync_double_result out;
    out.value = 0.0;
    out.ok = false;
    if (r->count <= 0 || r->cap <= 0) return out;
    out.value = data[r->head];
    out.ok = true;
    r->head = (r->head + 1) % r->cap;
    r->count = r->count - 1;
    return out;
}

struct sync_double_result sync_ring_peek(shared struct sync_ring *r, shared double *data) {
    struct sync_double_result out;
    out.value = 0.0;
    out.ok = false;
    if (r->count <= 0 || r->cap <= 0) return out;
    out.value = data[r->head];
    out.ok = true;
    return out;
}

/* Read by logical offset from the head (0 = oldest) without removing it. */
struct sync_double_result sync_ring_get(shared struct sync_ring *r,
                                        shared double *data, int offset) {
    struct sync_double_result out;
    out.value = 0.0;
    out.ok = false;
    if (offset < 0 || offset >= r->count || r->cap <= 0) return out;
    int index = (r->head + offset) % r->cap;
    out.value = data[index];
    out.ok = true;
    return out;
}

#endif
