/* EXPECT: 11 12 13 */
/* EMIT-NOT: __pointerForward */
/*
`near` on a function return type is a NEAR POINTER. The caller below does not
repeat `near`: its type is inferred from the call. If the return type lost the
qualifier, `q` would be a far pointer and `q[i]` would call
`__pointerForward`; the output could even stay the same inside one block, so
the EMIT assertion is what really pins the type. Before the fix the parser saw
`near int *f()` as a variable declaration and failed on the body.
*/
#pragma noinline(pick)
auto device message1;
auto device cellA;

near int *pick(near int *p) {
    return p;
}

void main() {
    near int *base = (near int*)memsp_near(cellA, 4);
    base[0] = 11;
    base[1] = 12;
    base[2] = 13;

    int *q = pick(base);
    print(q[0]);
    print(q[1]);
    print(q[2]);

    printflush(message1);
    stop();
}
// LINKS: cellA=memory
