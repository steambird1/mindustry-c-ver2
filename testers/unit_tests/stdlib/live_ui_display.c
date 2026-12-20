/* EXPECT: 1 */
// BACKEND: live
// LIVE: ticks=80 graphics=true
// LIVE-DEVICE: name=message1 block=message x=10 y=10
// LIVE-DEVICE: name=display1 block=logic-display x=12 y=10
// LIVE-LINK: proc1 message1 display1
// DISPLAY: display1 count 2
#include "ui.h"
auto device message1;
auto device display1;

void main() {
    double series[3] = array("embedded_divided", {0.0, 0.5, 1.0});
    ui_graph_draw(0, 0, 100, 50, series);
    display_flush(display1);
    print(1);
    printflush(message1);
    stop();
}
