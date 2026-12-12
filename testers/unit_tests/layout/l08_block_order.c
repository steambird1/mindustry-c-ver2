/*
Two programs declare the same shared blocks under the same stable ids, but in
the opposite ORDER. `(int)p` accumulates block bases in declaration order, so
the same shared object lands on a different logical block even though every id
and size agrees. This is the case a stable-id-only comparison would miss.
*/
/* LAYOUT: mismatch */
/* LAYOUT-WHY: object 'data' stableId */
/* PEER: other=peers/l08.peer.c */
// MEMORY: bank2=16:shared:1, bank3=16:shared:2, bank1=16:private
auto device message1;

shared int data[20];                 // bank2 4..15, bank3 4..11

void main() {
    data[16] = 5;
    printflush(message1);
    stop();
}
