/*
An `auto` parameter needs function overloading; with `#pragma overload(auto)`
turned off it has no per-call representation to choose from. This is the
PARAMETER path, distinct from a function POINTER signature (which is refused
even with overloads, because a pointer only carries a line number).
*/
/* MESSAGE: 'auto' parameter needs function overloading */
/* NOT-MESSAGE: Internal compiler error */
#pragma overload(none)
auto device message1;

void setp(auto int *p) {
    (*p) = 7;
}

void main() {
    int x = 0;
    setp(&x);
    print(x);
    printflush(message1);
    stop();
}
