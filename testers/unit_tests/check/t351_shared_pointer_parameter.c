/*
A shared pointer parameter has no static building alias in the callee, so
stepping it there must use the shared chain. A crossed pointer stored into a
shared slot is serialized from the building it actually landed in.
*/
/* EXPECT: 5 0 6 6 */
/* EMIT: set @counter ___sharedPointerForward */
/* EMIT: select [^ ]+ equal [^ ]+ 2 bank3 [^ ]+ */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;
shared int data[14];
shared int *shared slot;

#pragma noinline(bump)
#pragma noinline(save)
void bump(shared int *p) {
    p += 12;
    *p = 5;
}
void save(shared int *p) {
    slot = p;
}

void main() {
    shared int *start = &data[0];
    bump(start);
    print(data[12]);
    print(*start);                   // start itself was not moved

    shared int *crossed = &data[12];
    save(crossed);
    *slot = 6;
    print(data[12]);
    print(*slot);

    printflush(message1);
    stop();
}
