/*
A shared instance's `auto` pointer member is a shared pointer. Pointing it at
an ordinary/private object would store a processor-local link id in shared
memory, so the assignment is refused.
*/
/* MESSAGE: shared pointer needs a target in a fixed memory block */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct Node {
    auto int *p;
};

shared struct Node box;
int ordinary;

void main() {
    box.p = &ordinary;
    print(*box.p);
    printflush(message1);
}
