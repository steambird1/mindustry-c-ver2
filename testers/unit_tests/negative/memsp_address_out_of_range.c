/* MESSAGE: is past the end of the configured memory */
/*
Two 64-slot blocks give 120 usable cells. Address 120 is off the end, and a
constant address is refused at compile time instead of running off the chain.
*/
auto device message1;
auto device bank1;
void main() {
    int *p = (int*)memsp(bank1, 120);
    print((int)p);
    printflush(message1);
    stop();
}
