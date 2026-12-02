/*
The pointer OBJECT cannot be placed in shared memory by a member qualifier:
the containing object owns the member's storage. A shared POINTEE
(`shared int *p`) is different and is covered by the positive test.
*/
/* MESSAGE: is a shared member */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct S {
    int *shared p;
};

struct S s;

void main() {
    print(1);
    printflush(message1);
}
