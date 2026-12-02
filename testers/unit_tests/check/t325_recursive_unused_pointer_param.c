/* EXPECT: 0 */
/*
The same drop happened for a pointer PARAMETER that the body never reads
(`p` is not forwarded to the recursive call either). The frame allocation
still copies the incoming pair into `p.__pointer`, which walks with
`__pointerForward`; that copy is emitted after the helper's own chunk, so the
helper has to be marked used from the stack layout.
*/
auto device message1;
int g[4];

int rec(int n, int *p) {
    if (n <= 0) return 0;
    return rec(n - 1, &g[1]);   /* `p` is never read */
}

void main() {
    print(rec(2, &g[0]));
    printflush(message1);
    stop();
}
