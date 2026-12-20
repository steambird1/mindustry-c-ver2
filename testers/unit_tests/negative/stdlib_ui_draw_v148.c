// VERSION: 148
/* MESSAGE: [Uu]ndeclared */
#include "ui.h"
auto device message1;
auto device display1;

void main() {
    struct ui_list s = ui_list_init(1);
    ui_list_draw(display1, 0, 0, 10, 10, s, null, null);
    printflush(message1);
    stop();
}
