/* EXPECT: 60 111 222 */
/*
`memsp(bank1, 0)` is the flat address of bank1's first usable slot. Address
60 is past bank1's 60 usable slots, so it lands at bank2's slot 4, and
`(int)p` reads the same flat address back from the block's base slot.
*/
auto device message1;
auto device bank1;
void main() {
    int *a = (int*)memsp(bank1, 0);
    int *b = (int*)memsp(bank1, 60);
    a[0] = 1;
    b[0] = 111;
    b[1] = 222;
    print((int)b);
    print(b[0]);
    print(b[1]);
    printflush(message1);
    stop();
}
