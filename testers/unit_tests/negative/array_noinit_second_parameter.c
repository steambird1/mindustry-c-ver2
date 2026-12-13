/*
The second parameter of `array(...)` is an initializer directive: a list of
values or `noinit`. An arbitrary expression is not one.
*/
/* MESSAGE: second parameter of array\(\) must be an initializer list or noinit */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

int a[4] = array("embedded_divided", 5);

void main() {
    print(a[0]);
    printflush(message1);
}
