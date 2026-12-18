/* EXPECT: 0 1 1250 0 1100 1 1200 1 1400 0 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 220
#include "timer.h"
auto device message1;

void main() {
    print((int)timer_reached(1000, 999));
    print(" ");
    print((int)timer_reached(1000, 1000));
    print(" ");
    print(timer_next(1000, 250));

    struct timer_periodic p = timer_periodic_start(1000, 100);
    struct timer_periodic_result r = timer_periodic_poll(p, 1099);
    p = r.state;
    print(" ");
    print((int)r.due);
    print(" ");
    print(p.next_ms);

    r = timer_periodic_poll(p, 1100);
    p = r.state;
    print(" ");
    print((int)r.due);
    print(" ");
    print(p.next_ms);

    r = timer_periodic_poll(p, 1350);
    p = r.state;
    print(" ");
    print((int)r.due);
    print(" ");
    print(p.next_ms);

    struct timer_periodic disabled = timer_periodic_start(1000, 0);
    r = timer_periodic_poll(disabled, 5000);
    print(" ");
    print((int)r.due);

    printflush(message1);
    stop();
}
