/* EXPECT: 1 1 20 77 5 6 2 42 2 */
/* EMIT-NOT: p_block */
/*
`int (*p)[]` points at the ONE register holding a packed handle, so it is a
one-word name pointer (`byname`), not a block/offset pair. `*p` reads that
handle (not a raw number), `(*p)[i]` indexes through its helper, and `*p = src`
REBINDS the handle cell. `lenof(*p)` reads the packed length at run time.
*/
auto device message1;

void main() {
    int a[];
    int m[4];
    for (int i = 0; i < 4; i++) m[i] = (i + 1) * 10;
    a = m;
    int (*p)[] = &a;

    print(widthof(p));
    print(widthof(*p));
    print((*p)[1]);

    (*p)[2] = 77;
    print(a[2]);

    int o[2];
    o[0] = 5;
    o[1] = 6;
    *p = o;
    print((*p)[0]);
    print((*p)[1]);
    print(lenof(*p));

    a[0] = 42;
    print(a[0]);
    print(lenof(a));

    printflush(message1);
    stop();
}
