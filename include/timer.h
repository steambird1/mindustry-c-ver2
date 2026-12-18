/*
timer.h : Millisecond time helpers and periodic scheduling.

All values are plain numbers; state is held by caller-owned value structs so
these helpers use no memory blocks and no hidden globals. State structs are
returned by value and are intended to stay in registers. Times are in
milliseconds and advance at 60 ticks per second in Mindustry.
*/

#ifndef _MINDC_TIMER_H
#define _MINDC_TIMER_H

#include "mindc_min.h"

long timer_now_ms() {
    return (long)@time;
}

double timer_now_seconds() {
    return (double)@time / 1000.0;
}

bool timer_reached(long deadline_ms, long now_ms) {
    return now_ms >= deadline_ms;
}

long timer_next(long now_ms, long period_ms) {
    if (period_ms <= 0) return now_ms;
    return now_ms + period_ms;
}

struct timer_periodic {
    long next_ms;
    long period_ms;
};

/*
Start a periodic schedule whose first firing is one period after now_ms.
A non-positive period makes every poll return due=false.
*/
struct timer_periodic timer_periodic_start(long now_ms, long period_ms) {
    struct timer_periodic p;
    p.period_ms = period_ms;
    if (period_ms > 0) {
        p.next_ms = now_ms + period_ms;
    } else {
        p.next_ms = now_ms;
    }
    return p;
}

bool timer_periodic_due(struct timer_periodic p, long now_ms) {
    if (p.period_ms <= 0) return false;
    return now_ms >= p.next_ms;
}

struct timer_periodic_result {
    struct timer_periodic state;
    bool due;
};

/*
Poll a periodic schedule. When due, due=true and next_ms advances to the next
future deadline (skipping missed periods without a loop). The caller assigns
the returned state back when it wants to keep the schedule advancing:

    struct timer_periodic p = timer_periodic_start(timer_now_ms(), 1000);
    struct timer_periodic_result r = timer_periodic_poll(p, timer_now_ms());
    p = r.state;
    if (r.due) { ... }
*/
struct timer_periodic_result timer_periodic_poll(struct timer_periodic p, long now_ms) {
    struct timer_periodic_result r;
    r.state = p;
    r.due = false;
    if (p.period_ms > 0 && now_ms >= p.next_ms) {
        r.due = true;
        long skipped = (now_ms - p.next_ms) / p.period_ms;
        r.state.next_ms = p.next_ms + (skipped + 1) * p.period_ms;
    }
    return r;
}

#endif
