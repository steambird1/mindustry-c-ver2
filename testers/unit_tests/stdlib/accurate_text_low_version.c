/* EXPECT: 12.50|-3.5|007|01:05|00ff|25.0% */
// BACKEND: accurate
// NO-MEMORY
// VERSION: 148
// MIN-VERSION: 140
// SIZE-MAX: 650
#include "text.h"
auto device message1;

void main() {
    text_print_fixed(12.5, 2);
    print("|");
    text_print_fixed(-3.5, 1);
    print("|");
    text_print_pad_left(7.0, 0, 3, '0');
    print("|");
    text_print_time(65);
    print("|");
    text_print_hex(255, 4);
    print("|");
    text_print_percent(0.25, 1);
    printflush(message1);
    stop();
}
