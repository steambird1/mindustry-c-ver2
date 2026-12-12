/* EXPECT: 9 */
/*
`memsp` is a single-block address. A pointer initialized from it must keep
that property: `p[1]` only adds to the offset and must not walk the block
chain (`__pointerForward`).
*/
/* EMIT-NOT: ___pointerForward */
auto device message1;
auto device bank1;

void main() {
    int *p = (int*)memsp(bank1, 56);
    p[1] = 9;
    print(p[1]);
    printflush(message1);
    stop();
}
