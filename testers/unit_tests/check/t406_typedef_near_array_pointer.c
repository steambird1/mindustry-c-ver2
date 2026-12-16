/* EXPECT: 7 */
/* EMIT-NOT: __pointerForward */
/* `near` on a typedef base array transfers to a pointer built from it, in a
   local declaration, a typedef alias and a function parameter. */
auto device message1;
auto device cellA;
typedef near int intarr[3];
typedef intarr* pintarr;
#pragma noinline(bump)
void bump(intarr* p) {
    p[0][0] = 7;
}
void main() {
    pintarr p = (pintarr)memsp_near(cellA, 4);
    bump(p);
    print(p[0][0]);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
