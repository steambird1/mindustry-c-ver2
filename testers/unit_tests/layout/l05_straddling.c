/*
A shared object that straddles two blocks. The manifest records the starting
block and cell plus the size, and both programs compute the same crossing, so
their hashes must agree.
*/
/* LAYOUT: match */
/* PEER: other=peers/l05.peer.c */
// MEMORY: bank1=32:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int data[20];                 // bank2 4..15, bank3 4..11
shared int *shared slot;

void main() {
    data[16] = 5;                    // the second block
    slot = &data[16];
    printflush(message1);
    stop();
}
