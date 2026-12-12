/*
Two processors share the same memory blocks but see DIFFERENT `@links` orders.
The peer writes a cross-block shared pointer into a shared slot as a stable id;
the main processor has to resolve it against its own building order. If the
slot held the peer's local link id, the main processor would dereference the
wrong block and data[12] would stay 0.
*/
/* EXPECT: 42 42 */
/* NO-INVARIANT */
// PEER: processorA=peers/t353.peer.c
// LINK-ORDER: processorA=reverse
// INTERLEAVE
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device processorA;
auto device message1;
shared volatile int main_ready = 0;
shared volatile int peer_done = 0;
shared int data[14];                 // bank2 4..15, bank3 4..5
shared int *shared volatile slot;

void main() {
    main_ready = 1;
    while (!peer_done) wait(0);
    print(*slot);                    // stable id -> this processor's bank3
    print(data[12]);                 // the same cell, read directly
    printflush(message1);
    stop();
}
