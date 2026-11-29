/* EXPECT: 5 6 7 */
/*
`memsp_near` is a NEAR pointer: subscripting it only adds to the offset. On a
user-owned cell the block-chain slots (1/2) hold user data, so walking them
would end the program or jump into another building.
*/
/* EMIT-NOT: ___pointerForward */
auto device message1;
auto device cellA;
void main() {
    int *p = (int*)memsp_near(cellA, 10);
    p[0] = 5;
    p[1] = 6;
    p[2] = 7;
    print(p[0]);
    print(p[1]);
    print(p[2]);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
