/* EXPECT: 9 9 4 */
/*
An integer cast to `shared T*` must start its walk at the first SHARED block,
not the first private one. When the address came from a shared pointer, the
old walk landed in private memory and the slot stored stable id 0, so reading
the slot back produced null.
*/
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;
shared int data[4];
shared int *shared slot;

void main() {
    shared int *p = &data[2];
    int address = (int)p;
    slot = (shared int*)address;
    *slot = 9;
    print(data[2]);
    print(*slot);

    int raw = 1;                             // shared address 1 is data[1]
    slot = (shared int*)raw;
    *slot = 4;
    print(data[1]);

    printflush(message1);
    stop();
}
