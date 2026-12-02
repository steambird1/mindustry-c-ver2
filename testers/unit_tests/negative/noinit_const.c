/*
A const object has to be initialized, so it cannot opt out of initialization.
*/
/* MESSAGE: cannot use '= noinit' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

const int value = noinit;

void main() {
    print(1);
    printflush(message1);
}
