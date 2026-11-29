/* EXPECT: 3 */
/*
A recursive pointer parameter used to arrive as block 0: the caller delivered
`&g[0]` (whose `_block` is the BUILDING) into the parameter registers, the
callee's prologue allocated the new frame but never copied those registers into
the parameter's save slot, and the body then read the slot. The delivery now
serializes the building to `g_id`, and the prologue copies it in.
*/
auto device message1;
int g[4];

int rec(int n, int *p) {
    p[0] = n;
    if (n <= 0) return 0;
    return rec(n - 1, p) + n;
}

void main() {
    print(rec(2, &g[0]));
    printflush(message1);
    stop();
}
