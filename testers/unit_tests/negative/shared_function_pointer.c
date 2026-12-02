/*
A function pointer is a line number in this program. Another processor's
program may lay its functions out differently, so the value cannot be shared.
*/
/* MESSAGE: a function pointer cannot be stored in shared memory */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

typedef void (*fn)(void);

shared fn callback;

void main() {
    print(1);
    printflush(message1);
}
