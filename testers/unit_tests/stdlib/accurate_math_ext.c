/* EXPECT-APPROX: 1e-6 25 5 90 180 0 3 12.5 0.15625 0 1 330 -170 -180 -180 180 3.141592653589793 1 1 5 4 -2 11 5 */
// BACKEND: accurate
// NO-MEMORY
// SEED: 7
// SIZE-MAX: 340
// EMIT: op len
// EMIT: op angle
#include "math.h"
auto device message1;

void main() {
    print(math_dist2(1, 2, 4, 6));
    print(" ");
    print(math_len(3, 4));
    print(" ");
    print(math_angle_to(0, 0, 0, 5));
    print(" ");
    print(math_angle_to(0, 0, -5, 0));
    print(" ");
    print(math_clamp(-2, 0, 3));
    print(" ");
    print(math_clamp(5, 0, 3));
    print(" ");
    print(math_lerp(10, 20, 0.25));
    print(" ");
    print(math_smoothstep(0, 1, 0.25));
    print(" ");
    print(math_smoothstep(2, 2, 1));
    print(" ");
    print(math_smoothstep(2, 2, 3));
    print(" ");
    print(math_wrap_360(-30));
    print(" ");
    print(math_wrap_angle(190));
    print(" ");
    print(math_wrap_angle(-180));
    print(" ");
    print(math_wrap_angle(180));
    print(" ");
    print(math_rad_to_deg(deg_to_rad(180)));
    print(" ");
    print(math_deg_to_rad(180));
    print(" ");
    double lo = 10.0;
    double hi = 0.0;
    double r = math_rand_range(lo, hi);
    print((int)(r >= hi && r < lo));
    print(" ");
    double same = math_rand_range(4.0, 4.0);
    print((int)(same == 4.0));
    print(" ");
    struct math_vec2 a = math_vec2_make(3, 4);
    struct math_vec2 b = math_vec2_make(1, 2);
    print(math_vec2_len(a));
    print(" ");
    struct math_vec2 s = math_vec2_add(a, b);
    print(s.x);
    print(" ");
    struct math_vec2 d = math_vec2_sub(b, a);
    print(d.x);
    print(" ");
    print(math_vec2_dot(a, b));
    print(" ");
    print(math_vec2_dist(a, math_vec2_make(0, 0)));
    printflush(message1);
    stop();
}
