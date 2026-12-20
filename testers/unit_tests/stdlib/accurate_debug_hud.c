/* EXPECT: ab2|k=71 */
// BACKEND: accurate
// WORLD: basic
// TICKS: 100
// NO-MEMORY
// SIZE-MAX: 800
// ACTION: ^draw print
// ACTION-COUNT: 3
#include "debug.h"
auto device message1;

void main() {
    struct debug_hud hud = debug_hud_start(4, 5, 10, 0);
    hud = debug_hud_text(message1, hud, "a");
    hud = debug_hud_text(message1, hud, "b");
    print(hud.line);
    print("|");
    hud = debug_hud_value(message1, hud, "k", 7);
    print((int)(hud.line == 3));
    printflush(message1);
    stop();
}
