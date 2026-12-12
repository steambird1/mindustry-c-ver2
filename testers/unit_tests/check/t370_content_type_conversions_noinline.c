/*
The same content <-> numeric-id conversions as t369, but every function is
kept out of the inliner. The non-inlined path fills the parameter slots
through `deliverArgument`, which used to write an immediate `@name` verbatim
instead of converting it to the parameter's numeric representation.
*/
/* EXPECT: 81 50 81 1 50 1 */
#pragma noinline
auto device message1;

int block_id(block_t b) { return (int)b; }
content_t content_of(block_t b) { return b; }
block_t block_of(content_t c) { return c; }

void main() {
    print(block_id(@thorium_reactor));
    print(block_id((block_t)@router));
    print((int)content_of(@thorium_reactor));
    print(content_of(@thorium_reactor) == @thorium_reactor);
    print((int)block_of(@router));
    print(block_of(@router) == @router);

    printflush(message1);
    stop();
}
