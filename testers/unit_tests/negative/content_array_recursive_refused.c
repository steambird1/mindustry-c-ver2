/* MESSAGE: A content_t array cannot be kept in memory */
/*
A local array in a recursive function has to live in the stack frame, which
is memory. A content handle cannot survive there, so the declaration is
refused instead of silently writing the handle into a cell.
*/
auto device message1;

int f(int n) {
    content_t a[2];
    a[n % 2] = @router;
    if (n > 0) return f(n - 1);
    return (int)a[0];
}

void main() {
    print(f(2));
    printflush(message1);
    stop();
}
