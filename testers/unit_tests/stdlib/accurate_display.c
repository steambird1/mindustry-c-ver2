/* EXPECT: 06 */
// BACKEND: accurate
// WORLD: basic
// TICKS: 40
// NO-MEMORY
// ACTION: ^draw clear 0 0 0
// ACTION: ^draw color 255 0 0 255
// ACTION: ^draw stroke 2
// ACTION: ^draw line 0 0 40 40
// ACTION: ^draw rect 10 10 30 20
// ACTION: ^draw reset
// ACTION-COUNT: 6
#include "display.h"
auto device message1;

void main() {
    display_clear(0, 0, 0);
    display_color(255, 0, 0, 255);
    display_stroke(2);
    display_line(0, 0, 40, 40);
    display_rect(10, 10, 30, 20);
    display_reset();
    print((int)display_width((device)null));
    print(6);
    printflush(message1);
    stop();
}
