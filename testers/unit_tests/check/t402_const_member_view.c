/* EXPECT: 5 3 5 2 4 6 */
/*
A `const` struct owns read-only storage; a member array view and a slice of it
can be bound to a read-only handle (`const int h[]`), and the values remain
readable through the packed handle.
*/
auto device message1;
struct Inner { int row[3]; int tag; };

void main() {
    const struct Inner o = {{4, 5, 6}, 0};
    const int b[] = o.row;
    const int c[] = slice(o.row, 1, 3);
    print(b[1]); print(lenof(b));
    print(c[0]); print(lenof(c));
    print(b[0]); print(b[2]);
    printflush(message1);
    stop();
}
