/* The peer of l04: the same block under stable id 7 instead of 1. */
// MEMORY: bank1=32:private, bank2=32:shared:7
auto device message1;

shared int data[8];

void main() {
    data[0] = 7;
    printflush(message1);
    stop();
}
