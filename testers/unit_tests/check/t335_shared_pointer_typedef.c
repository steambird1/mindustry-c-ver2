/* EXPECT: 7 */
/*
A typedef may name a pointer whose pointee is shared: that describes the
target, not the storage of the alias. Only `shared` on the OBJECT is refused
by the typedef check.
*/
auto device message1;

typedef shared int *shared_int_p;

shared int value;

void main() {
    value = 7;
    shared_int_p p = &value;
    print(*p);
    printflush(message1);
    stop();
}
