/* EXPECT: 0|1 */
// BACKEND: accurate
// TICKS: 120
// NO-MEMORY
// SIZE-MAX: 450
#include "merui.h"
auto device message1;

void main() {
    mCoreRet ret = get_core_once(false);
    print((int)ret.found);
    print("|");
    print((int)stricteq(ret.core, null));
    printflush(message1);
    stop();
}
