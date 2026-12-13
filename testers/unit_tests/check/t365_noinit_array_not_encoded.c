/*
`= noinit` and the automatic array cost model. An encoded array IS its
constant contents, so it can only be built from a `const` initializer; a
noinit array has no values to encode and must not be folded into one. The
optimizer also refuses to treat it as a constant array. This pins the
boundary: `#pragma optimize(array)` may choose a register layout, but never
`array("encoded")`.
*/
/* EXPECT: 1 2 3 4 */
/* EMIT-NOT: __encoded */
/* Automatic lookup is reserved for constant arrays: a mutable noinit array
   must not be put in content registers. */
/* EMIT-NOT: ^set copper  */
/* EMIT-NOT: ^set lead  */
#pragma optimize(array)
// MEMORY: bank1=64:private, bank2=64:shared:1
auto device message1;

int buf[4] = noinit;

void main() {
    buf[0] = 1;
    buf[1] = 2;
    buf[2] = 3;
    buf[3] = 4;

    print(buf[0]);
    print(buf[1]);
    print(buf[2]);
    print(buf[3]);
    printflush(message1);
    stop();
}
