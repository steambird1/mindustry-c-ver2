/* EXPECT-APPROX: 1e-6 1 0 0 1 0.5 0.25 0.25 0.25 1 1 0 0 0 1 0 0 0 1 1 1 0.5 1 0 1 0.5 1 1 1 1 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 380
#include "mcolor.h"
auto device message1;

void main() {
    colorinfo_t red = rgba(1.0f, 0.0f, 0.0f, 1.0f);
    print(red.r);
    print(" ");
    print(red.g);
    print(" ");
    print(red.b);
    print(" ");
    print(red.alpha);
    print(" ");
    print(color_with_alpha(red, 0.5).alpha);
    print(" ");

    colorinfo_t mixed = color_lerp(color_black(), color_white(), 0.25);
    print(mixed.r);
    print(" ");
    print(mixed.g);
    print(" ");
    print(mixed.b);
    print(" ");
    print(mixed.alpha);
    print(" ");

    colorinfo_t c0 = color_hsv(0, 1, 1, 1);
    print(c0.r);
    print(" ");
    print(c0.g);
    print(" ");
    print(c0.b);
    print(" ");

    colorinfo_t c1 = color_hsv(120, 1, 1, 1);
    print(c1.r);
    print(" ");
    print(c1.g);
    print(" ");
    print(c1.b);
    print(" ");

    colorinfo_t c2 = color_hsv(240, 1, 1, 1);
    print(c2.r);
    print(" ");
    print(c2.g);
    print(" ");
    print(c2.b);
    print(" ");

    colorinfo_t c3 = color_hsv(60, 0.5, 1, 1);
    print(c3.r);
    print(" ");
    print(c3.g);
    print(" ");
    print(c3.b);
    print(" ");

    colorinfo_t c4 = color_hsv(-60, 1, 1, 0.5);
    print(c4.r);
    print(" ");
    print(c4.g);
    print(" ");
    print(c4.b);
    print(" ");
    print(c4.alpha);
    print(" ");

    colorinfo_t gray = color_gray(2.0);
    print(gray.r);
    print(" ");
    print(gray.g);
    print(" ");
    print(gray.b);
    print(" ");
    print(gray.alpha);
    printflush(message1);
    stop();
}
