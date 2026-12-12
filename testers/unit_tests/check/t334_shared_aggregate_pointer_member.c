/* EXPECT: 7 3 7 */
/*
A shared object may contain shared pointers: the pointer member describes a
target in shared memory, and the object's storage is the containing shared
block. The same struct used privately keeps its shared pointer member.
*/
auto device message1;

struct SharedBox {
    shared int *p;
    int n;
};

struct PrivateBox {
    shared int *p;
};

shared struct SharedBox box;
struct PrivateBox private_box;
shared int value;

void main() {
    value = 7;

    box.p = &value;
    box.n = 3;
    print(*box.p);
    print(box.n);

    private_box.p = &value;
    print(*private_box.p);

    printflush(message1);
    stop();
}
