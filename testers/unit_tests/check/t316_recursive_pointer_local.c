/* EXPECT: 3 */
/*
A pointer LOCAL in a recursive function lives in a save slot too. Storing
`&g[0]` into it has to serialize the building; the old path wrote the building
object into memory, which reads back as block 0 (`message1`).
*/
auto device message1;
int g[4];

int rec(int n) {
    int *p = &g[0];
    p[0] = n;
    if (n <= 0) return 0;
    return rec(n - 1) + n;
}

void main() {
    print(rec(2));
    printflush(message1);
    stop();
}
