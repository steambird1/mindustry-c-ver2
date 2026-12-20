/* EXPECT: 4|2|1|1|1|0|0|1|1|2|1|1|2|1 */
// BACKEND: accurate
// WORLD: ui_panel
// TICKS: 200
// NO-MEMORY
// SIZE-MAX: 850
// ACTION: ^draw rect
// ACTION: ^draw print
// ACTION: ^draw line
#include "ui.h"
#include "string.h"
auto device message1;
auto device switch1;
auto device switch2;
auto device switch3;
auto device display1;

void main() {
    struct ui_list s = ui_list_init(3);
    s = ui_list_move(s, 4, 5);
    print(s.selected);
    print("|");
    print(s.top);
    print("|");
    s = ui_list_page(s, -1, 5);
    print(s.selected);
    print("|");
    print(s.top);
    print("|");

    struct ui_list input_state = ui_list_init(2);
    control("enabled", switch1, true);
    struct ui_list_input_result up = ui_list_input(input_state, switch1, switch2, switch3, 5);
    print((int)(up.action == UI_LIST_UP));
    print("|");
    print(up.state.selected);
    print("|");
    print((int)(bool)sensor(switch1, @enabled));
    print("|");

    control("enabled", switch2, true);
    struct ui_list_input_result down = ui_list_input(up.state, switch1, switch2, switch3, 5);
    print((int)(down.action == UI_LIST_DOWN));
    print("|");
    print(down.state.selected);
    print("|");

    control("enabled", switch2, true);
    down = ui_list_input(down.state, switch1, switch2, switch3, 5);
    print(down.state.selected);
    print("|");
    print(down.state.top);
    print("|");

    control("enabled", switch3, true);
    struct ui_list_input_result ok = ui_list_input(down.state, switch1, switch2, switch3, 5);
    print((int)(ok.action == UI_LIST_CONFIRM));
    print("|");
    print(ok.state.selected);
    print("|");
    print((int)(!((bool)sensor(switch1, @enabled) || (bool)sensor(switch2, @enabled) || (bool)sensor(switch3, @enabled))));
    printflush(message1);

    string_view items[3];
    items[0] = sv_of_string("one");
    items[1] = sv_of_string("two");
    items[2] = sv_of_string("three");
    struct ui_list view = ui_list_select(ui_list_init(2), 1, 3);
    struct ui_style style = ui_style_default();
    ui_list_draw(display1, 0, 0, 100, 20, view, items, style);

    double series[3] = array("embedded_divided", {0.0, 0.5, 1.0});
    ui_graph_draw(0, 0, 100, 50, series);
    display_flush(display1);

    stop();
}
