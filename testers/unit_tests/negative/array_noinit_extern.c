/*
`extern` already defers initialization to the owner. `noinit` in an
`array(...)` request does not change that.
*/
/* MESSAGE: extern objects are already initialized */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

extern int a[4] = array("embedded_divided", noinit);

void main() {
    print(a[0]);
    printflush(message1);
}
