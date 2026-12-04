/*
The same cross-block walk on a single processor whose memory blocks are linked
in reverse order. bank3's local id is now 1 instead of 3, so a walker that
mistook the stable id for a local link id would write into bank2 instead.
*/
/* EXPECT: 42 42 */
/* LINK-ORDER: reverse */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int data[14];                 // bank2 4..15, bank3 4..5

void main() {
    shared int *p = &data[11];       // bank2 15
    p += 1;                          // bank3 4
    *p = 42;
    print(*p);
    print(data[12]);

    printflush(message1);
    stop();
}
