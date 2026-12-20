/* EXPECT: 5|3|122 */
// BACKEND: accurate
// WORLD: basic
// TICKS: 80
// NO-MEMORY
// SIZE-MAX: 160
#include "text.h"
auto device message1;

void main() {
    string_view original = sv_of_string("hello");
    string_view joined = text_concat_message(message1, "xy", "z");
    print(sv_len(original));
    print("|");
    print(text_view_len(joined));
    print("|");
    print((int)sv_at(joined, 2));
    printflush(message1);
    stop();
}
