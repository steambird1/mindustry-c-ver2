/* EXPECT: 7 7 */
/*
A shared scalar is a fixed object in a shared block, so its address is a
shared pointer. `&scalar` used to lose the fixed block and be refused as a
run-time address; it must carry the building exactly like an array element or
an aggregate address does.
*/
auto device message1;

shared int scalar;
shared int *shared slot;

void main() {
    scalar = 7;

    shared int *p = &scalar;
    print(*p);

    slot = &scalar;
    print(*slot);

    printflush(message1);
    stop();
}
