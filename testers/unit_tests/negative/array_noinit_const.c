/*
A const object has to be initialized. The `array(..., noinit)` spelling is
still `noinit`, so the const refusal applies exactly as for `= noinit`.
*/
/* MESSAGE: cannot use '= noinit' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

const int a[4] = array("embedded_lookup_item", noinit);

void main() {
    print(a[0]);
    printflush(message1);
}
