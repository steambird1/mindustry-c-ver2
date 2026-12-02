/*
A shared object may not contain an ordinary pointer: the stored block half
would be a local link id, meaningless to the other processor. The pointer
member has to name a shared target too.
*/
/* MESSAGE: a pointer stored in shared memory must point at shared memory */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct S {
    int *p;
};

shared struct S s;
int ordinary;

void main() {
    s.p = &ordinary;
    print(*s.p);
    printflush(message1);
}
