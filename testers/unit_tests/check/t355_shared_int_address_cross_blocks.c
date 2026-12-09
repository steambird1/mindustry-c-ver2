/*
Integer addresses are relative to their address space. `(int)p` on a shared
pointer must read the LANDING block's base (not a local link id), and casting
the address back to `shared T*` must walk the shared stable-id chain. The
address below is 12, which lands in bank3; the old private-chain walk stopped
in bank2 and read data[0] instead.
*/
/* EXPECT: 42 99 99 */
/* EMIT: set @counter ___sharedPointerForward */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int data[14];                 // bank2 4..15, bank3 4..5

void main() {
    data[0] = 7;
    data[12] = 42;

    shared int *p = &data[12];       // bank3 4
    int address = (int)p;            // flat shared address 12
    shared int *q = (shared int*)address;
    print(*q);                       // must cross into bank3

    *q = 99;
    print(data[12]);

    shared int *r = (shared int*)12; // literal address, same walk
    print(*r);

    printflush(message1);
    stop();
}
