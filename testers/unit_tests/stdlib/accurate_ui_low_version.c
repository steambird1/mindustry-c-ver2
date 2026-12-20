/* EXPECT: 4|2 */
// BACKEND: accurate
// WORLD: ui_panel
// VERSION: 148
// MIN-VERSION: 140
// NO-MEMORY
// SIZE-MAX: 420
#include "ui.h"
auto device message1;
auto device display1;

void main() {
    struct ui_list s = ui_list_init(3);
    s = ui_list_move(s, 4, 5);
    print(s.selected);
    print("|");
    print(s.top);
    double series[2] = array("embedded_divided", {0.0, 1.0});
    ui_graph_draw(0, 0, 80, 80, series);
    display_flush(display1);
    printflush(message1);
    stop();
}
