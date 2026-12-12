/*
The other side of t353. This processor sees the memory blocks in REVERSED
`@links` order, so its local bank2/bank3 ids differ from the main program's.
It crosses bank2 -> bank3 through the shared stable-id chain and publishes the
resulting pointer in a shared slot. A local link id here would mean a
different building to the main processor.
*/
auto device message1;
shared volatile int main_ready = 0;
shared volatile int peer_done = 0;
shared int data[14];                 // bank2 4..15, bank3 4..5
shared int *shared volatile slot;

void main() {
    while (!main_ready) wait(0);
    shared int *p = &data[11];       // bank2 15
    p += 1;                          // bank3 4
    *p = 42;
    slot = p;
    peer_done = 1;
    printflush(message1);
    stop();
}
