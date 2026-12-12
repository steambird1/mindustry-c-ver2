/* MESSAGE: A content_t array cannot be kept in memory */
/*
`volatile` forces the traditional memory layout, where a content handle
cannot survive. The same rule covers a `shared` content array.
*/
auto device message1;

volatile content_t a[2];

void main() {
    a[0] = @thorium_reactor;
    print((int)a[0]);
    printflush(message1);
    stop();
}
