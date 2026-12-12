/*
The producer side of t364. Its `slot` also straddles bank2 15 / bank3 4, so
the block half and the position half are two separate cells. It writes where
the pointer points first, then raises `peer_ready`; the consumer must not read
the slot before that.
*/
auto device message1;

shared volatile int main_ready = 0;
shared volatile int peer_ready = 0;
shared int fill[9];
shared int *shared volatile slot;
shared int data[11];

void main() {
    while (!main_ready) wait(0);
    data[10] = 42;
    shared int *p = &data[10];       // bank3 15
    slot = p;
    peer_ready = 1;
    printflush(message1);
    stop();
}
