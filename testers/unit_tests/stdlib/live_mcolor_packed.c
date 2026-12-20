/* EXPECT-APPROX: 0.005 1 0 0 1 0.5 0.25 0 0 1 */
// BACKEND: live
// LIVE: ticks=150
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-LINK: proc1 message1
#include "mcolor.h"
auto device message1;

void main() {
    color_t red = packcolor(color_hsv(0, 1, 1, 1));
    colorinfo_t u = unpackcolor(red);
    print(u.r);
    print(" ");
    print(u.g);
    print(" ");
    print(u.b);
    print(" ");
    print(u.alpha);
    print(" ");
    color_t half = color_with_alpha_packed(red, 0.5);
    colorinfo_t uh = unpackcolor(half);
    print(uh.alpha);
    print(" ");
    color_t mixed = color_lerp_packed(packcolor(color_black()), packcolor(color_white()), 0.25);
    colorinfo_t um = unpackcolor(mixed);
    print(um.r);
    print(" ");
    colorinfo_t blue = unpackcolor(color_pack_hsv(240, 1, 1, 1));
    print(blue.r);
    print(" ");
    print(blue.g);
    print(" ");
    print(blue.b);
    printflush(message1);
    stop();
}
