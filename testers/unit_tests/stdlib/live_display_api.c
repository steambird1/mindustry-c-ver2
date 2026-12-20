/* EXPECT: 80|176 */
// LIVE: ticks=12 graphics=true
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=display1 block=logic-display x=12 y=10
// LIVE-DEVICE: name=display2 block=large-logic-display x=14 y=16
// LIVE-LINK: proc1 message1 display1 display2
// DISPLAY: display1 count 5
#include "display.h"
auto device message1;
auto device display1;
auto device display2;

void main() {
    display_clear(0, 0, 0);
    display_color(255, 0, 0, 255);
    display_stroke(2);
    display_line(0, 0, 40, 40);
    display_rect(10, 10, 30, 20);
    display_flush(display1);
    display_reset();
    print(display_size(display1));
    print("|");
    print(display_size(display2));
    printflush(message1);
    stop();
}