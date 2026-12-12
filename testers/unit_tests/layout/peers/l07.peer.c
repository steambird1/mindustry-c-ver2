/* The peer of l07: the same definition, so both sides initialize `counter`. */
auto device message1;

shared int counter = 0;

void main() {
    counter += 1;
    printflush(message1);
    stop();
}
