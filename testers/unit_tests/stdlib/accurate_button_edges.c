/* EXPECT: 6|4|1|0|0|6|4|4|4|1 */
// BACKEND: accurate
// WORLD: basic
// TICKS: 160
// NO-MEMORY
// SIZE-MAX: 420
#include "button.h"
auto device message1;
auto device switch1;

void main() {
    struct button_edge edge = button_edge_init(false);
    control("enabled", switch1, true);
    struct button_edge_result r = button_edge_update(edge, switch1, false);
    edge = r.state;
    print((int)r.value * 4 + (int)r.pressed * 2 + (int)r.released);
    print("|");
    r = button_edge_update(edge, switch1, false);
    edge = r.state;
    print((int)r.value * 4 + (int)r.pressed * 2 + (int)r.released);
    print("|");
    control("enabled", switch1, false);
    r = button_edge_update(edge, switch1, false);
    print((int)r.value * 4 + (int)r.pressed * 2 + (int)r.released);
    print("|");

    struct button_debounce db = button_debounce_init(false, 0);
    control("enabled", switch1, true);
    struct button_debounce_result dr = button_debounce_update(db, switch1, false, 100, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    dr = button_debounce_update(db, switch1, false, 149, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    dr = button_debounce_update(db, switch1, false, 150, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    dr = button_debounce_update(db, switch1, false, 200, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    control("enabled", switch1, false);
    dr = button_debounce_update(db, switch1, false, 250, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    dr = button_debounce_update(db, switch1, false, 299, 50);
    db = dr.state;
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);
    print("|");
    dr = button_debounce_update(db, switch1, false, 300, 50);
    print((int)dr.value * 4 + (int)dr.pressed * 2 + (int)dr.released);

    printflush(message1);
    stop();
}
