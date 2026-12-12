/* The peer of l03: same object, larger shared block. */
// MEMORY: bank1=32:private, bank2=64:shared:1
auto device message1;

shared int data[8];

void main() {
    data[0] = 7;
    printflush(message1);
    stop();
}
