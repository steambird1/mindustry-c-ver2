/* EXPECT: 5 6 */
/* The same slot rule outside recursion: a volatile near pointer is stored in
   and read back from memory. */
auto device message1;
auto device cellA;

near int * volatile p;

void main() {
    p = (near int*)memsp_near(cellA, 4);
    p[0] = 5;
    p[1] = 6;
    print(p[0]);
    print(p[1]);
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
