/* MESSAGE: memsp\(\) starts from a configured memory block */
/*
`memsp` walks the compiler's block chain, which only exists for the configured
memory blocks. A user-owned cell has no chain metadata, so the raw-slot form
`memsp_near` is the one that applies.
*/
// LINKS: cellA=memory
auto device message1;
auto device cellA;
void main() {
    int *p = (int*)memsp(cellA, 0);
    print((int)p);
    printflush(message1);
    stop();
}
