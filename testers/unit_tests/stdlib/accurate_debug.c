/* EXPECT: 250|0.25|1|0|1|0|1|3|3|20|40|0|20 30 40|a=7|b=true|[debug] hi */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 900
#include "debug.h"
auto device message1;

void main() {
    struct debug_timer t = debug_timer_start_at(1000);
    print(debug_timer_elapsed(t, 1250));
    print("|");
    print(debug_timer_elapsed_seconds(t, 1250));
    print("|");

    struct debug_heartbeat hb = debug_heartbeat_init(1000);
    print((int)debug_watchdog_expired(hb, 1500, 500));
    print("|");
    print((int)debug_watchdog_expired(hb, 1499, 500));
    print("|");
    hb = debug_heartbeat_beat(hb, 1600);
    print((int)(hb.value == 1));
    print("|");
    print((int)debug_watchdog_expired(hb, 2000, 500));
    print("|");
    print((int)debug_watchdog_expired(hb, 2100, 500));
    print("|");

    double buf[3] = array("embedded_divided", noinit);
    struct debug_log log = debug_log_bind(buf);
    log = debug_log_write(log, 10);
    log = debug_log_write(log, 20);
    log = debug_log_write(log, 30);
    log = debug_log_write(log, 40);
    print(debug_log_count(log));
    print("|");
    print(debug_log_capacity(log));
    print("|");
    print(debug_log_at(log, 0).value);
    print("|");
    print(debug_log_at(log, 2).value);
    print("|");
    print((int)debug_log_at(log, 3).ok);
    print("|");
    debug_log_dump(log);
    print("|");

    debug_print_value("a", 7);
    print("|");
    debug_print_bool("b", true);
    print("|");
    debug_warn("hi");
    debug_assert(1, "ok");

    printflush(message1);
    stop();
}
