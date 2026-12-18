/* EXPECT: 1 0 0 */
// BACKEND: accurate
// WORLD: basic
// NO-MEMORY
// SIZE-MAX: 80
#include "button.h"
auto device message1;
auto device switch1;

void main() {
    button_t b = createButton(switch1, true);
    control("enabled", switch1, true);
    bool first = hasPressed(b);
    bool second = hasPressed(b);
    print((int)first);
    print(" ");
    print((int)second);
    print(" ");
    print((int)(bool)sensor(switch1, @enabled));
    printflush(message1);
    stop();
}
