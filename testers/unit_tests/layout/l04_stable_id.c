/*
The same block size under a different stable id. Shared pointers store the
stable id, not the local link id, so the two programs would resolve the same
stored value to a different block.
*/
/* LAYOUT: mismatch */
/* LAYOUT-WHY: shared block #1 */
/* PEER: other=peers/l04.peer.c */
// MEMORY: bank1=32:private, bank2=32:shared:1
auto device message1;

shared int data[8];

void main() {
    data[0] = 7;
    printflush(message1);
    stop();
}
