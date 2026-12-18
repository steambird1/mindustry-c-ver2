/* EXPECT-APPROX: 1e-9 3.5 4 -8.5 2 10 2 0 10 -5 5 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 400
#include "pid.h"
auto device message1;

void main() {
    struct pid p = pid_new(2.0, 1.0, 0.5, -10.0, 10.0);

    p = pid_step(p, 1.0, 1.0);
    print(p.out);
    print(" ");

    p = pid_step(p, 1.0, 1.0);
    print(p.out);
    print(" ");

    p = pid_step(p, -4.0, 1.0);
    print(p.out);
    print(" ");
    print(p.integral);
    print(" ");

    p = pid_step(p, 20.0, 1.0);
    print(p.out);
    print(" ");
    print(p.integral);
    print(" ");

    p = pid_reset(p);
    print(p.out);
    print(" ");

    p = pid_step(p, 100.0, 0.0);
    print(p.out);
    print(" ");

    struct pid r = pid_new(1.0, 0.0, 0.0, 5.0, -5.0);
    print(r.out_min);
    print(" ");
    print(r.out_max);

    printflush(message1);
    stop();
}
