// BACKEND: accurate
// WORLD: basic
// TICKS: 30
// NO-MEMORY
// ACTION: ^draw print 4 5 0
#include "display.h"
auto device message1;

void main() {
    display_text(4, 5, "hi", 0);
    stop();
}
