/* EXPECT: 5 6 5 6 5 6 5 6 7 1 2 3 4 1 2 5 1 2 3 */
/*
Struct VARIABLES initialised from a value that lives behind an ADDRESS.

`tmpS w = arr[2];` delivers the element as an address pair. The declaration
path used to RENAME that temporary into `w` -- which only moved
`<temp>_block` / `<temp>_pos`, leaving `w.x` / `w.y` untouched, so the copy
read zeroes. The value is now copied cell by cell through the address,
exactly like `w = arr[2]` (assignment) already did.

The same applies to
  - a member reached through a pointer (`ps->p`, `(*ps).p`),
  - an initializer list whose member comes from an element
    (`struct S s = { arr[2], 7 };`),
  - a struct array initialised element by element
    (`tmpS ws[2] = { arr[0], arr[1] };`),
  - a one-cell struct element, which needs the same copy but only one cell,
  - a three-cell element, whose trailing member must not be dropped.

A registry-struct member (`w = s.p`) keeps its zero-copy rename: it is a
group of registers, not an address.
*/
struct tmp {
    int x;
    int y;
};
typedef struct tmp tmpS;

struct S {
    struct tmp p;
    int k;
};

struct one {
    int x;
};

struct three {
    int a;
    int b;
    int c;
};

auto device message1;

void main() {
    tmpS arr[4];
    arr[0].x = 1;
    arr[0].y = 2;
    arr[1].x = 3;
    arr[1].y = 4;
    arr[2].x = 5;
    arr[2].y = 6;

    /* direct initialisation from a memory array element */
    tmpS w = arr[2];
    print(w.x);
    print(w.y);

    /* the same element reached through a pointer member */
    struct S s;
    struct S *ps = &s;
    ps->p.x = 5;
    ps->p.y = 6;
    tmpS wp = ps->p;
    print(wp.x);
    print(wp.y);

    /* and through a whole-struct dereference */
    tmpS wd = (*ps).p;
    print(wd.x);
    print(wd.y);

    /* initializer list: one member comes from an element */
    tmpS fromelem[4];
    fromelem[2].x = 5;
    fromelem[2].y = 6;
    struct S built = { fromelem[2], 7 };
    print(built.p.x);
    print(built.p.y);
    print(built.k);

    /* struct array built element by element */
    tmpS ws[2] = { arr[0], arr[1] };
    print(ws[0].x);
    print(ws[0].y);
    print(ws[1].x);
    print(ws[1].y);

    /* a one-cell struct element still travels as one copy */
    struct one ones[4];
    ones[0].x = 1;
    ones[1].x = 2;
    ones[2].x = 5;
    struct one ows[2] = { ones[0], ones[1] };
    print(ows[0].x);
    print(ows[1].x);
    struct one ow = ones[2];
    print(ow.x);

    /* and a three-cell element keeps every member */
    struct three threes[3];
    threes[1].a = 1;
    threes[1].b = 2;
    threes[1].c = 3;
    struct three tw = threes[1];
    print(tw.a);
    print(tw.b);
    print(tw.c);

    printflush(message1);
    stop();
}
