/* MESSAGE: Cannot convert a near pointer to an integer address */
/*
A near pointer's offset is relative to one building. Reading it as an integer
address would take that building's slot 3 (user data) as a flat base, which
means nothing; only a far pointer belongs to the flat address space.
*/
// LINKS: cellA=memory
auto device message1;
auto device cellA;
void main() {
    near int *p = (near int*)memsp_near(cellA, 0);
    print((int)p);
    printflush(message1);
    stop();
}
