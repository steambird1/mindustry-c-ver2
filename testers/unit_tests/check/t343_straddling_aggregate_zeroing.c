/*
Startup zeroing runs through the DATA cells of an address-taken aggregate.
The extra `.__pointer` slot only stores the live address; clearing it made a
pointer to the object read the slot as if it were the object (and the address
initializer's write was lost). The private aggregate below straddles two
blocks, so this also pins the walk across the boundary. The shared aggregate
is inside one block but still has a slot that must survive.

Only the generated stores matter here; the runtime pointer path for an
address-taken aggregate is a separate concern, so the output is not compared.
*/
/* EMIT: write 0 bank1 15 */
/* EMIT: write 0 bank1b 4 */
/* EMIT-NOT: write 0 bank1b 5 */
/* EMIT: write 0 bank2 10 */
/* EMIT: write 0 bank2 11 */
/* EMIT-NOT: write 0 bank2 12 */
// MEMORY: bank1=16:private, bank1b=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct PrivatePair {
    int a;
    int b;
};

struct SharedPair {
    int a;
    int b;
};

int pfill[11];                               // bank1 4..14
struct PrivatePair pstraddling;              // bank1 15 + bank1b 4
struct PrivatePair *pstraddling_ptr = &pstraddling;

shared int sfill[6];                         // bank2 4..9
shared struct SharedPair sdata;              // bank2 10..11
shared struct SharedPair *sdata_ptr = &sdata;

void main() {
    pstraddling.a = 1;
    pstraddling.b = 2;
    sdata.a = 3;
    sdata.b = 4;
    print(pstraddling.a);
    print(pstraddling.b);
    print(sdata.a);
    print(sdata.b);
    printflush(message1);
    stop();
}
