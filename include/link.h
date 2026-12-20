/*
link.h : Processor link enumeration and type lookup.

Links are addressed by the processor's @links index, not by auto-linked
variable names. All operations are bounded by @links and use no memory blocks
or hidden state.
*/

#ifndef _MINDC_LINK_H
#define _MINDC_LINK_H

#include "mindc_min.h"

/* Number of linked buildings (@links). */
int link_count() {
    return (int)@links;
}

/*
Return the link at `index`, or null when the index is outside [0, @links).
The returned device is the same object used by sensor/control.
*/
device link_at(int index) {
    if (index < 0 || index >= link_count()) return (device)null;
    return getlink(index);
}

/*
Return the first linked building whose @type matches `type` exactly, or null.
Types use strict content comparison to avoid loose numeric equality.
*/
device link_find(block_t type) {
    int n = link_count();
    for (int i = 0; i < n; i++) {
        device candidate = getlink(i);
        if (stricteq(sensor(candidate, @type), type)) {
            return candidate;
        }
    }
    return (device)null;
}

/*
Value-style framed scanner. Create with link_scan_start(), then feed each
result back to link_scan_step() to inspect at most one link per call.

    struct link_scan s = link_scan_start();
    while (!s.done) {
        s = link_scan_step(s, @duo);
        // one link was visited; s.found is non-null when it matched
    }
*/
struct link_scan {
    int index;
    device found;
    bool done;
};

struct link_scan link_scan_start() {
    struct link_scan s;
    s.index = 0;
    s.found = (device)null;
    s.done = link_count() <= 0;
    return s;
}

/*
Visit the next link. If it matches `type`, store it in found and finish.
Otherwise advance index; reaching @links also marks the scan done.
*/
struct link_scan link_scan_step(struct link_scan s, block_t type) {
    if (s.done) return s;
    int n = link_count();
    if (s.index < 0 || s.index >= n) {
        s.done = true;
        return s;
    }
    device candidate = getlink(s.index);
    s.index++;
    if (stricteq(sensor(candidate, @type), type)) {
        s.found = candidate;
        s.done = true;
    } else if (s.index >= n) {
        s.done = true;
    }
    return s;
}

#endif
