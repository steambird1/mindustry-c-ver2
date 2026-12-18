/* EXPECT-APPROX: 1e-6 3 0 2 12.5 50 7 3 -3 2 330 0 -30 -170 -180 0 1 1 0 15 0 0 0 1 1 1 0 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 480
#include "control.h"
auto device message1;

void main() {
    print(ctl_clamp(5.0, 0.0, 3.0));
    print(" ");
    print(ctl_clamp(-1.0, 0.0, 3.0));
    print(" ");
    print(ctl_clamp(2.0, 0.0, 3.0));
    print(" ");
    print(ctl_lerp(10.0, 20.0, 0.25));
    print(" ");
    print(ctl_remap(5.0, 0.0, 10.0, 0.0, 100.0));
    print(" ");
    print(ctl_remap(5.0, 2.0, 2.0, 7.0, 9.0));
    print(" ");
    print(ctl_ramp_limit(0.0, 10.0, 3.0));
    print(" ");
    print(ctl_ramp_limit(0.0, -10.0, 3.0));
    print(" ");
    print(ctl_ramp_limit(0.0, 2.0, 3.0));
    print(" ");
    print(ctl_wrap_360(-30.0));
    print(" ");
    print(ctl_wrap_360(720.0));
    print(" ");
    print(ctl_wrap_angle(-30.0));
    print(" ");
    print(ctl_wrap_angle(190.0));
    print(" ");
    print(ctl_wrap_angle(180.0));
    print(" ");
    print((int)ctl_hysteresis(5.0, 2.0, 8.0, false));
    print(" ");
    print((int)ctl_hysteresis(9.0, 2.0, 8.0, false));
    print(" ");
    print((int)ctl_hysteresis(3.0, 2.0, 8.0, true));
    print(" ");
    print((int)ctl_hysteresis(1.0, 2.0, 8.0, true));
    print(" ");
    print(ctl_low_pass(10.0, 20.0, 0.5));

    struct ctl_debounce d = ctl_debounce_init(false, 0);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, true, 100, 50);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, true, 149, 50);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, true, 150, 50);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, false, 200, 50);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, false, 249, 50);
    print(" ");
    print((int)d.value);
    d = ctl_debounce_update(d, false, 250, 50);
    print(" ");
    print((int)d.value);

    printflush(message1);
    stop();
}
