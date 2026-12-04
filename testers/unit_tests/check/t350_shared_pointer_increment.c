/*
`p++` / `p--` on a shared pointer must walk the shared stable-id chain, not
the private link chain. The pointer starts in the last cell of bank2 and both
operators cross the boundary into bank3.
*/
/* EXPECT: 2 1 2 */
/* EMIT: set @counter ___sharedPointerForward */
/* EMIT: set @counter ___sharedPointerBackward */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int data[14];                 // bank2 4..15, bank3 4..5

void main() {
    shared int *p = &data[11];       // bank2 15
    *p = 1;
    p++;                             // bank3 4
    *p = 2;
    print(data[12]);
    p--;
    print(*p);
    p++;
    print(*p);

    printflush(message1);
    stop();
}
