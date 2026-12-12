/*
A device handle names a building on this processor. Storing it in shared
memory would hand the other processor a handle that means nothing there.
*/
/* MESSAGE: a device handle cannot be stored in shared memory */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct S {
    device d;
    int n;
};

shared struct S s;

void main() {
    print(1);
    printflush(message1);
}
