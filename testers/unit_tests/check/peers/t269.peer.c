/*
The other side of t269: wait until the main processor has finished booting,
put 42 into the shared array, and publish its address through the shared
pointer slot as a stable id + offset.
*/
auto device message1;
shared volatile int main_ready = 0;
shared volatile int peer_done = 0;
shared int shared_data[4];
shared int *shared volatile shared_slot;

void main() {
    while (!main_ready) wait(0);
    shared_data[1] = 42;
    shared_slot = &shared_data[1];
    peer_done = 1;
    printflush(message1);
    stop();
}
