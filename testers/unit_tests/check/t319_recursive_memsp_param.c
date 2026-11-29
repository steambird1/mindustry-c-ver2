/* EXPECT: 3 */
/* A far `memsp` pointer passed through a recursive function: the block half
   is already a number, so the save-slot copy is a plain pair. */
auto device message1;
auto device bank1;

int rec(int n, int *p) {
    p[0] = n;
    if (n <= 0) return 0;
    return rec(n - 1, p) + n;
}

void main() {
    int *p = (int*)memsp(bank1, 100);
    print(rec(2, p));
    printflush(message1);
    stop();
}
