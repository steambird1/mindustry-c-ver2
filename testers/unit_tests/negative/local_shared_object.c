/*
A local object lives in the current stack frame; its offset changes with every
call, so it cannot be placed in a shared block. A shared pointer TARGET may be
local? No: it also needs a fixed building. Here the OBJECT itself is marked
shared, which is the simpler form of the same restriction.
*/
/* MESSAGE: is a local shared object */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

void main() {
    shared int x = 1;
    print(x);
    printflush(message1);
}
