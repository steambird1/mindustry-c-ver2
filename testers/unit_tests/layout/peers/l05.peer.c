/* The peer of l05: the same straddling shared array, as the non-owner. */
auto device message1;

shared extern int data[20];
shared extern int *shared slot;

void main() {
    print(data[16]);
    slot = &data[16];
    printflush(message1);
    stop();
}
