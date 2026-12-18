/* EXPECT: 1 1 */
// BACKEND: accurate
// NO-MEMORY
// TICKS: 100
// SIZE-MAX: 80
#include "timer.h"
auto device message1;

void main() {
    long start = timer_now_ms();
    while (timer_now_ms() - start < 200) {
    }
    print((int)(timer_now_ms() - start >= 200));
    print(" ");
    print((int)(timer_now_seconds() > 0.0));
    printflush(message1);
    stop();
}
