/*
A shared pointer may only reach shared memory. An aggregate that straddles
two PRIVATE blocks has no fixed shared building, and resolving it at run time
would let another processor reach private storage, so the address is refused
instead of being serialized as stable id 0.
*/
/* MESSAGE: shared pointer needs a target in a fixed memory block */
/* NOT-MESSAGE: Internal compiler error */
// MEMORY: bank1=16:private, bank1b=16:private, bank2=16:shared:1
auto device message1;

struct Pair {
    int a;
    int b;
};

int pfill[11];                        // bank1 4..14
struct Pair pstraddling;              // bank1 15 + bank1b 4

void main() {
    shared struct Pair *p = &pstraddling;
    p->a = 1;
    print(p->a);
    printflush(message1);
    stop();
}
