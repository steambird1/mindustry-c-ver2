/* The peer of l06: `second` is missing. */
auto device message1;

shared int first[4];

void main() {
    first[0] = 1;
    printflush(message1);
    stop();
}
