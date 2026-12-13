/*
`noinit` and an initializer list occupy the same position in `array(...)`:
one skips the startup writes, the other supplies the values to write.
*/
/* MESSAGE: cannot take both an initializer list and noinit */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

int a[4] = array("embedded_divided", noinit, {1, 2, 3, 4});

void main() {
    print(a[0]);
    printflush(message1);
}
