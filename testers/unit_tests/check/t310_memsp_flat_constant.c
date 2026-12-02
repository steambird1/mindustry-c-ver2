/* EXPECT: 58 111 222 */
/*
`memsp(bank1, 0)` is bank1's first usable slot. `memsp` is a single-block
address: it does not cross into the next block. Address 58 is the last
two-cell value bank1 can hold, and `(int)p` reads the same block-relative
address back from the block's base slot.
*/
auto device message1;
auto device bank1;
void main() {
    int *a = (int*)memsp(bank1, 0);
    int *b = (int*)memsp(bank1, 58);
    a[0] = 1;
    b[0] = 111;
    b[1] = 222;
    print((int)b);
    print(b[0]);
    print(b[1]);
    printflush(message1);
    stop();
}
