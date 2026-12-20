/* EXPECT: 12.50|-3.75|007|01:05|61:01|00ff|FF|25.0%|k: 3|k: 1.50 */
// BACKEND: accurate
// NO-MEMORY
// MIN-VERSION: 140
// SIZE-MAX: 750
#include "text.h"
auto device message1;

void main() {
    text_print_fixed(12.5, 2);
    print("|");
    text_print_fixed(-3.75, 2);
    print("|");
    text_print_pad_left(7.0, 0, 3, '0');
    print("|");
    text_print_time(65);
    print("|");
    text_print_time(3661);
    print("|");
    text_print_hex(255, 4);
    print("|");
    text_print_hex_upper(255, 2);
    print("|");
    text_print_percent(0.25, 1);
    print("|");
    text_print_kv("k", 3);
    print("|");
    text_print_kv_fixed("k", 1.5, 2);
    printflush(message1);
    stop();
}
