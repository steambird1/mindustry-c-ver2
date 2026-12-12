/*
An address-taken aggregate's address is its DATA cells, not the extra
`.__pointer` slot that records where those cells are. The private aggregate
straddles bank1/bank1b; the two slot words are poisoned so an access that
still starts at the slot cannot pass. The shared aggregate is single-block but
goes through the same live-pair path.
*/
/* EMIT: set g:\.pstraddling_pos 15 */
/* EMIT: set g:\.pstraddling\.__pointer_pos 5 */
// MEMORY: bank1=16:private, bank1b=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;
auto device bank1;
auto device bank1b;
auto device bank2;

struct Pair {
    int a;
    int b;
};

volatile int pfill[11];                     // bank1 4..14
struct Pair pstraddling;                     // bank1 15 + bank1b 4
struct Pair *pp = &pstraddling;

shared int sfill[6];                         // bank2 4..9
shared struct Pair sdata;                    // bank2 10..11
shared struct Pair *sp = &sdata;

void main() {
    pp->a = 42;
    pp->b = 7;
    print(read(bank1, 15));                  // the data cells, not the slot
    print(read(bank1b, 4));

    write(99, bank1b, 5);                    // poison the `.__pointer` slot
    write(99, bank1b, 6);
    print(pp->a);
    print(pp->b);
    print(pstraddling.a);
    print(pstraddling.b);

    sp->a = 11;
    sp->b = 12;
    write(99, bank2, 12);                    // and its slot as well
    write(99, bank2, 13);
    print(sp->a);
    print(sp->b);
    print(sdata.a);
    print(sdata.b);

    printflush(message1);
    stop();
}
/* EXPECT: 42 7 42 7 42 7 11 12 11 12 */
