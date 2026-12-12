/*
`memsp` is single-block, so an address past the starting block's usable area
is a compile-time error even when another block follows it.
*/
/* MESSAGE: is past the end of block 'bank1' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;
auto device bank1;

void main() {
    int *p = (int*)memsp(bank1, 60);
    print((int)p);
    printflush(message1);
}
