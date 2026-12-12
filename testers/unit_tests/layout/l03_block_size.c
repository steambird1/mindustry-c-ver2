/*
Same declarations on both sides, but the peer configures its shared block with a
different size. The block list is part of the ABI because `(int)p` accumulates
bases in that list, so this must be rejected even though the objects agree.
*/
/* LAYOUT: mismatch */
/* LAYOUT-WHY: shared block #1 */
/* PEER: other=peers/l03.peer.c */
// MEMORY: bank1=32:private, bank2=32:shared:1
auto device message1;

shared int data[8];

void main() {
    data[0] = 7;
    printflush(message1);
    stop();
}
