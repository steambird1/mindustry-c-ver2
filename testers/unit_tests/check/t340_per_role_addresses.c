/* EXPECT: 4 0 7 9 */
/*
Private and shared blocks have independent base addresses. Bank1's usable
area is 4 cells, so bank2 (private) starts at flat address 4, while bank3
(shared) starts at 0. Casting an address back to a pointer picks the chain
from the target type: private for `int*`, shared for `shared int*`.
*/
// MEMORY: bank1=8:private, bank2=8:private, bank3=8:shared:1
auto device message1;
auto device bank2;
auto device bank3;

void main() {
    print((int)memsp(bank2, 0));
    print((int)memsp(bank3, 0));

    int address = (int)memsp(bank2, 0);
    int *p = (int*)address;
    *p = 7;
    print(*p);

    int shared_address = (int)memsp(bank3, 0);
    shared int *sp = (shared int*)shared_address;
    *sp = 9;
    print(*sp);

    printflush(message1);
    stop();
}
