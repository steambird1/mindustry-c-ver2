/* The peer of l02: the shared arrays are swapped. */
auto device message1;

shared int second[4];
shared int first[4];

void main() {
    second[0] = 2;
    first[0] = 1;
    printflush(message1);
    stop();
}
