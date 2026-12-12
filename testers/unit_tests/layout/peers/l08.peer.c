/* The peer of l08: the shared blocks are declared in reverse order. */
// MEMORY: bank3=16:shared:2, bank2=16:shared:1, bank1=16:private
auto device message1;

shared int data[20];

void main() {
    data[16] = 5;
    printflush(message1);
    stop();
}
