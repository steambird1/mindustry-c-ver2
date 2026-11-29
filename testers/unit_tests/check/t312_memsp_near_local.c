/* EXPECT: 7 */
/*
A function-local `auto device` has no start-up `__linkid` register (only the
global declaration is scanned), so it must go through the run-time link
search. The old static path handed the write an uninitialised block number.
*/
auto device message1;
void main() {
    auto device cellA;
    int *p = (int*)memsp_near(cellA, 3);
    (*p) = 7;
    print(*p);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
