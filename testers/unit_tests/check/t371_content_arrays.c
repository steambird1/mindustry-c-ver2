/*
`content_t` is a handle and cannot live in memory or in an encoded table, so
an array of it defaults to the embedded register layout. Initializer lists
must keep the HANDLE there (not turn it into an id), while arrays of the
numeric content types (`item_t`, `block_t`, ...) still store ids.

The parameter form travels as a handle; the getter has to return the handle
unchanged, not the numeric shadow.
*/
/* EXPECT: 81 50 1 81 50 1 81 81 7 0 81 81 */
auto device message1;

int first_content(content_t a[]) { return (int)a[0]; }
int first_block(block_t a[]) { return (int)a[0]; }

void main() {
    content_t a[2] = {@thorium_reactor, @router};
    print((int)a[0]);
    print((int)a[1]);
    print(a[0] == @thorium_reactor);

    content_t b[2] = array("embedded_divided", {@thorium_reactor, @router});
    print((int)b[0]);
    print((int)b[1]);
    print(b[1] == @router);

    content_t c[2];
    c[0] = @thorium_reactor;
    print((int)c[0]);
    print(first_content(a));

    item_t items[2] = array("encoded", {@thorium, @copper});
    print((int)items[0]);
    print((int)items[1]);

    block_t blocks[2] = array("embedded_divided", {@thorium_reactor, @router});
    print(first_block(blocks));

    static content_t s[1] = {@thorium_reactor};
    print((int)s[0]);

    printflush(message1);
    stop();
}
