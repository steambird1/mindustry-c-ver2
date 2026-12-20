/*
sync.h : Shared-memory locks, heartbeats/watchdogs and queue helpers.

Two-process Peterson and N-process Filter locks operate on caller-declared
shared integer arrays:

    shared int flags[2] = noinit;
    shared int turn = noinit;              // or shared int turn[1]

    shared int levels[4] = noinit;
    shared int turns[4] = noinit;

Functions with `_wait` in their name block using wait(0); try-lock and queue
operations never block. Heartbeats store a monotonically increasing value and
the last-beat millisecond timestamp in a shared struct.

Filter lock arrays must have `total` entries: level[total] and turn[total]
(turn[0] is unused; turn[1..total-1] are the per-level victim slots).

These protocols assume every participating processor uses the same shared
block configuration/stable ids and the same declaration order (verify with
`--check-layout` / layout.mjs). Shared memory is not atomic; the algorithms
below are the standard mutual-exclusion protocols and still rely on ordinary
sequential consistency of each processor's reads and writes. Use one lock for
all shared state that must be updated together.

shared_queue.h (included below) provides the mailbox and ring queue helpers.
*/

#ifndef _MINDC_SYNC_H
#define _MINDC_SYNC_H

#include "mindc_min.h"
#include "shared_queue.h"

/* ------------------------------------------------------------------ *
 * Two-process Peterson lock
 * ------------------------------------------------------------------ */

#pragma noinline(sync_peterson_init, sync_peterson_trylock, sync_peterson_lock_wait, sync_peterson_unlock)
void sync_peterson_init(shared int *flag, shared int *turn) {
    flag[0] = 0;
    flag[1] = 0;
    turn[0] = 0;
}

/*
Non-blocking attempt. `me` is 0 or 1. On failure the caller's flag is cleared
and acquisition must be retried later.
*/
bool sync_peterson_trylock(shared int *flag, shared int *turn, int me) {
    if (me != 0 && me != 1) return false;
    int other = 1 - me;
    flag[me] = 1;
    turn[0] = other;
    if (flag[other] != 0 && turn[0] == other) {
        flag[me] = 0;
        return false;
    }
    return true;
}

/* Blocking acquire: spins with wait(0) until the other side releases. */
void sync_peterson_lock_wait(shared int *flag, shared int *turn, int me) {
    if (me != 0 && me != 1) return;
    int other = 1 - me;
    flag[me] = 1;
    turn[0] = other;
    while (flag[other] != 0 && turn[0] == other) {
        wait(0);
    }
}

void sync_peterson_unlock(shared int *flag, int me) {
    if (me == 0 || me == 1) flag[me] = 0;
}

/* ------------------------------------------------------------------ *
 * N-process Filter lock
 * ------------------------------------------------------------------ */

#pragma noinline(sync_filter_init, sync_filter_lock_wait, sync_filter_unlock)
void sync_filter_init(shared int *level, shared int *turn, int total) {
    for (int i = 0; i < total; i++) {
        level[i] = 0;
        turn[i] = 0;
    }
}

/* Blocking Filter lock for `me` in [0, total). */
void sync_filter_lock_wait(shared int *level, shared int *turn, int me, int total) {
    if (total <= 1 || me < 0 || me >= total) return;
    for (int i = 1; i < total; i++) {
        level[me] = i;
        turn[i] = me;
        while (turn[i] == me) {
            bool higher_waiting = false;
            for (int j = 0; j < total; j++) {
                if (j != me && level[j] >= i) {
                    higher_waiting = true;
                    break;
                }
            }
            if (!higher_waiting) break;
            wait(0);
        }
    }
    level[me] = total;
}

void sync_filter_unlock(shared int *level, int me) {
    if (me >= 0) level[me] = 0;
}

/* ------------------------------------------------------------------ *
 * Value-style heartbeat and shared watchdog
 * ------------------------------------------------------------------ */

struct sync_heartbeat {
    int value;
    long last_ms;
};

#pragma noinline(sync_heartbeat_init, sync_heartbeat_beat, sync_heartbeat_read)
void sync_heartbeat_init(shared struct sync_heartbeat *h) {
    h->value = 0;
    h->last_ms = (long)@time;
}

void sync_heartbeat_beat(shared struct sync_heartbeat *h, long now_ms) {
    h->value = h->value + 1;
    h->last_ms = now_ms;
}

struct sync_heartbeat sync_heartbeat_read(shared struct sync_heartbeat *h) {
    struct sync_heartbeat out;
    out.value = h->value;
    out.last_ms = h->last_ms;
    return out;
}

/* Value-style timeout check; non-positive timeout counts as expired. */
bool sync_watchdog_expired(struct sync_heartbeat h, long now_ms, long timeout_ms) {
    if (timeout_ms <= 0) return true;
    return now_ms - h.last_ms >= timeout_ms;
}

/* Read and check a shared heartbeat in one call. */
bool sync_watchdog_shared_expired(shared struct sync_heartbeat *h,
                                  long now_ms, long timeout_ms) {
    return sync_watchdog_expired(sync_heartbeat_read(h), now_ms, timeout_ms);
}

#endif
