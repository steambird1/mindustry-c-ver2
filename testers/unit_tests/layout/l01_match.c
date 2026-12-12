/*
Two programs that declare the same shared objects, in the same order, against
the same shared block. Their manifests must hash identically; the printed code
is irrelevant to this runner.
*/
/* LAYOUT: match */
/* PEER: other=peers/l01.peer.c */
// MEMORY: bank1=32:private, bank2=32:shared:1
auto device message1;

shared int data[8];
shared int *shared slot;

void main() {
    data[2] = 42;
    slot = &data[2];
    printflush(message1);
    stop();
}
