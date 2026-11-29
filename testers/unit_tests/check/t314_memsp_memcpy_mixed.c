/* EXPECT: 7 8 9 */
/*
A mixed copy: the source is a NEAR pointer into a user cell, the destination
is the far address of a fixed array (a building-backed pointer, so its block
half has to be serialized to `bank1_id` before the helper starts).
*/
auto device message1;
auto device cellA;
int out[4];
void main() {
    int *src = (int*)memsp_near(cellA, 0);
    src[0] = 7;
    src[1] = 8;
    src[2] = 9;
    memcpy(&out[0], src, 3);
    print(out[0]);
    print(out[1]);
    print(out[2]);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
