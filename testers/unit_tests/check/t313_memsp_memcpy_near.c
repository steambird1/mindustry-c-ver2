/* EXPECT: 11 22 33 */
/*
`memcpy` with near pointers must not read slots 1/2 of the user cell as chain
metadata: their copy loop is a plain `pos + 1` on each side.
*/
/* EMIT-NOT: ___pointerForward */
auto device message1;
auto device cellA;
void main() {
    int *src = (int*)memsp_near(cellA, 0);
    int *dst = (int*)memsp_near(cellA, 20);
    src[0] = 11;
    src[1] = 22;
    src[2] = 33;
    memcpy(dst, src, 3);
    print(dst[0]);
    print(dst[1]);
    print(dst[2]);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
