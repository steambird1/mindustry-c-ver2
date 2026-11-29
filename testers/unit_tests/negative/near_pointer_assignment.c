/* MESSAGE: Cannot store a near pointer into 'p' */
/*
A near pointer and a far pointer are stepped differently. Declaring `p`
without `near` and assigning a `memsp_near` value later would leave every
`p[i]` walking the block chain, so the mismatch is refused. Declaring
`near int *p;` or initialising it in the declaration is accepted.
*/
// LINKS: cellA=memory
auto device message1;
auto device cellA;
int *p;
void main() {
    p = (int*)memsp_near(cellA, 0);
    p[0] = 1;
    print(p[0]);
    printflush(message1);
    stop();
}
