/*
`noinit` is an initializer directive, not a value: it cannot appear inside a
larger expression.
*/
/* MESSAGE: Expected ';' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

int value = noinit + 1;

void main() {
    print(1);
    printflush(message1);
}
