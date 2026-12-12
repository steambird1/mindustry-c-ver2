/*
`memcpy` between two shared arrays. `b + 1` starts at bank2 13, so the copy
uses the last cell of bank2 (15) and continues at bank3 4. The shared helper
must map the stable id back to this processor's building, and it must not skip
the last cell. `a` and `b` are both fixed shared arrays, so their `_block` is a
local link id that has to be serialized before the helper starts.
*/
/* EXPECT: 0 10 11 12 13 14 15 16 */
/* EMIT: op add ___memcpySharedShared @counter 1 */
/* EMIT-NOT: getlink __srcblock __curb */
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int a[8];                     // bank2 4..11
shared int b[8];                     // bank2 12..15, bank3 4..7

void main() {
    int i;
    for (i = 0; i < 7; i++) a[i] = i + 10;
    memcpy(b + 1, a, 7);             // b[1..7], crossing at bank2 15

    for (i = 0; i < 8; i++) {
        print(b[i]);
    }
    printflush(message1);
    stop();
}
