/* EXPECT: 3 */
/*
A NEAR pointer local in a recursive function reads its value out of the
save slot. The slot is an ADDRESS in the frame, not the near pointee, so the
slot's second word has to be reached with the block chain (`__pointerForward`)
even though the pointer value itself is near.
*/
auto device message1;
auto device cellA;

int rec(int n) {
    int *p = (int*)memsp_near(cellA, 4);
    p[0] = n;
    if (n <= 0) return 0;
    return rec(n - 1) + n;
}

void main() {
    print(rec(2));
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
