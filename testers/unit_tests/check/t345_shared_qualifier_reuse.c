/*
`shared` on a struct object must survive when the same struct type was used
privately first. Taking an address builds a memory-backed type variant; those
variants used to be cached by the struct NAME alone, so the shared object
reused the private variant and was silently allocated in a private block.
*/
/* EMIT: set g:\.pstraddling_block bank1_id */
/* EMIT: set g:\.sdata_block bank2_id */
/*
The access-through-pointer cache holds THIS processor's link id, so it stays
in private memory even for a shared aggregate. Putting it in the shared cursor
would also make the cross-program layout depend on whether a program took the
address of the object.
*/
/* EMIT: set g:\.sdata\.__pointer_block bank1b_id */
/* EMIT-NOT: set g:\.sdata\.__pointer_block bank2_id */
/* EMIT-NOT: set g:\.sdata_block bank1 */
// MEMORY: bank1=16:private, bank1b=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct Pair {
    int a;
    int b;
};

int pfill[11];                               // bank1 4..14
struct Pair pstraddling;                     // bank1 15 + bank1b 4
struct Pair *pp = &pstraddling;

shared int sfill[6];                         // bank2 4..9
shared struct Pair sdata;                    // bank2 10..11
shared struct Pair *sp = &sdata;

void main() {
    pstraddling.a = 1;
    sdata.a = 3;
    print(pstraddling.a);
    print(sdata.a);
    printflush(message1);
    stop();
}
/* EXPECT: 1 3 */
