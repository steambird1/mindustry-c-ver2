/*
A `byname` member carries a register name. Another processor cannot resolve
that name, so it cannot live in shared memory -- even though the member's
declared pointee is ordinary and the object itself is what is shared.
*/
/* MESSAGE: a name pointer cannot be stored in shared memory */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct S {
    int *byname p;
};

shared struct S s;

void main() {
    print(1);
    printflush(message1);
}
