/*
A shared aggregate that straddles two blocks has no single static building,
but it does have a live block/offset pair. A shared pointer to it starts at
the aggregate's first block and uses the shared chain to reach the members in
the next block. Direct member access must follow the same chain.
*/
/* EXPECT: 1 2 1 2 */
/* EMIT: set @counter ___sharedPointerForward */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct Pair {
    int a;
    int b;
};

shared int fill[11];                  // bank2 4..14
shared struct Pair straddling;        // bank2 15 + bank3 4

void main() {
    shared struct Pair *p = &straddling;
    p->a = 1;
    p->b = 2;
    print(p->a);
    print(p->b);
    print(straddling.a);
    print(straddling.b);

    printflush(message1);
    stop();
}
