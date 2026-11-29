/* EXPECT: 3 */
/* A NEAR pointer parameter goes through the same delivery and save-slot path;
   its near flag has to survive into the callee. */
auto device message1;
auto device cellA;

int rec(int n, near int *p) {
    p[0] = n;
    if (n <= 0) return 0;
    return rec(n - 1, p) + n;
}

void main() {
    near int *p = (near int*)memsp_near(cellA, 4);
    print(rec(2, p));
    printflush(message1);
    stop();
}
// LINKS: cellA=memory
