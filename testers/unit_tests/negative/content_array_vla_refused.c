/* MESSAGE: A content_t array cannot be a variable-length array */
/*
A VLA's length is only known at run time, so its storage is memory. Memory
cells cannot keep a content handle; a fixed-length embedded array is needed.
*/
auto device message1;

void main() {
    int n = 2;
    content_t a[n];
    a[0] = @router;
    print((int)a[0]);
    printflush(message1);
    stop();
}
