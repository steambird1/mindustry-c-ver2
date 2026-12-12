/*
Publishing a shared pointer through a slot that STRADDLES a block boundary
(bank2 15 + bank3 4). Writing the pair is two cells, so it can tear if the
reader looks before the writer is done. The handshake on `peer_ready` is the
contract: the producer writes both cells first, then raises the flag.

The consumer's links are REVERSED, so the stable id in the slot has to be
resolved against its own building order, not the producer's.
*/
/* EXPECT: 42 42 */
/* NO-INVARIANT */
// PEER: processorA=peers/t364.peer.c
// LINK-ORDER: main=reverse
// INTERLEAVE
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device processorA;
auto device message1;

shared volatile int main_ready = 0;
shared volatile int peer_ready = 0;
shared int fill[9];                  // bank2 6..14
shared int *shared volatile slot;    // bank2 15 + bank3 4 (straddling)
shared int data[11];                 // bank3 5..15

void main() {
    main_ready = 1;
    while (!peer_ready) wait(0);
    print(*slot);                    // stable id -> this processor's bank3
    print(data[10]);                 // bank3 15, the same cell
    printflush(message1);
    stop();
}
