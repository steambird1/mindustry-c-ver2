/*
`extern` already defers initialization to the owner. Asking for `= noinit` on
top of that is contradictory.
*/
/* MESSAGE: extern objects are already initialized */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

extern int value = noinit;

void main() {
    print(1);
    printflush(message1);
}
