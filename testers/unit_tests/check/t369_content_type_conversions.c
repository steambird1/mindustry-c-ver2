/*
`content_t` is a HANDLE; `item_t` / `liquid_t` / `unit_t` / `block_t` are
its numeric ids. Every direction of that conversion has to agree:

- an initializer, assignment, cast, parameter and return value;
- a content constant spelled with underscores (`@thorium_reactor`);
- a member of a struct and an element of an array;
- a comparison against the symbolic content.

Several of these paths used to keep the handle where the type said "number"
(or the other way round), so the same source produced different output
depending on whether the call happened to be inlined.
*/
/* EXPECT: 81 1 81 1 50 1 50 1 81 1 50 1 81 50 50 50 1 7 1 0 1 0 1 81 1 81 1 50 */
auto device message1;

block_t block_of(content_t c) { return c; }
content_t content_of(block_t b) { return b; }
int block_id(block_t b) { return (int)b; }

void main() {
    content_t c = @thorium_reactor;
    block_t b = c;
    print((int)b);
    print(b == @thorium_reactor);

    block_t b2 = @thorium_reactor;
    content_t c2 = b2;
    print((int)c2);
    print(c2 == @thorium_reactor);

    block_t b3 = (block_t)@router;
    print((int)b3);
    print(b3 == @router);

    content_t c3 = (content_t)@router;
    print((int)c3);
    print(c3 == @router);

    print((int)block_of(@thorium_reactor));
    print(block_of(@thorium_reactor) == @thorium_reactor);
    print((int)content_of(@router));
    print(content_of(@router) == @router);

    print(block_id(@thorium_reactor));
    print(block_id((block_t)@router));

    struct S { content_t c; block_t b; item_t i; };
    struct S s;
    s.c = @router;
    s.b = s.c;
    s.i = @thorium;
    print((int)s.c);
    print((int)s.b);
    print(s.b == @router);
    print((int)s.i);
    print(s.i == @thorium);

    liquid_t l = @water;
    print((int)l);
    print(l == @water);
    unit_t u = (unit_t)@dagger;
    content_t cu = u;
    print((int)cu);
    print(cu == @dagger);

    content_t arr[2] = {@thorium_reactor, @router};
    print((int)arr[0]);
    print(arr[0] == @thorium_reactor);

    block_t barr[2] = {@thorium_reactor, @router};
    print((int)barr[0]);
    print(barr[0] == @thorium_reactor);
    print(block_id(arr[1]));

    printflush(message1);
    stop();
}
