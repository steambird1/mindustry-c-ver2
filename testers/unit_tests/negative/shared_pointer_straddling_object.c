/*
A shared object that straddles two blocks has no single building+offset
address. Direct member access is fine (the memory manager can walk the chain),
but a shared pointer to it cannot be represented, so the address is refused.
*/
/* MESSAGE: shared pointer needs a target in a fixed memory block */
/* NOT-MESSAGE: Internal compiler error */
// KNOWN-GAP: a straddling aggregate is accepted through its extra __pointer slot, which is zeroed after the address initializer
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct Pair {
    int a;
    int b;
};

shared int fill[11];
shared struct Pair straddling;

void main() {
    shared struct Pair *p = &straddling;
    p->a = 1;
    print(p->a);
    printflush(message1);
}
