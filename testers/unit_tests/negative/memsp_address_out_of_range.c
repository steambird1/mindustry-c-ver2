/* MESSAGE: is past the end of block 'bank1' */
/*
`memsp` is a single-block address. Bank1 has 60 usable cells, so address 120
is off the end; a constant address is refused at compile time instead of
running off the chain.
*/
auto device message1;
auto device bank1;
void main() {
    int *p = (int*)memsp(bank1, 120);
    print((int)p);
    printflush(message1);
    stop();
}
