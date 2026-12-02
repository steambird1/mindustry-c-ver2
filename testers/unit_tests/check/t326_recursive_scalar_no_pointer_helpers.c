/* EXPECT: 3 */
/*
The other half of the same rule: a recursive function with no pointer-valued
stack symbol must NOT drag the pointer walkers in. Bumping them for "any
stack" would emit three unused helpers here; the condition is the stack
LAYOUT (recursive + a save-slot pointer), not the mere presence of a frame.
*/
/* EMIT-NOT: op add ___pointerForward @counter 1 */
/* EMIT-NOT: op add ___pointerBackward @counter 1 */
/* EMIT-NOT: op add ___nearFit @counter 1 */
auto device message1;

int rec(int n) {
    int x;
    x = n;
    if (n <= 0) return 0;
    return rec(n - 1) + x;
}

void main() {
    print(rec(2));
    printflush(message1);
    stop();
}
