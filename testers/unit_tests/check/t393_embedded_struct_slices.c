/*
Slices of divided flat-struct arrays use the flat-slot helper:
slot = element * width + leaf. Constant access still names the register
directly, writes through the view reach the root, and reslicing composes the
element offsets. Nested structs, bitfields, whole-element copies and
non-inline parameters all share the same slot convention.
*/
/* EXPECT: 3 2 2 6 99 4 1 99 77 99 3 4 99 77 99 40 60 22 1 2 6 9 5 7 3 8 5 6 3 99 8 */
#pragma noinline
auto device message1;
volatile int vi;

struct P { int x; int y; };
struct Q { struct P p; int z; };
struct Bits { int a:3; int b:4; };
struct Mixed { int x; int a:3; int y; int b:4; };

struct P a[4] = array("embedded_divided", {{1, 2}, {3, 4}, {5, 6}, {7, 8}});
struct Q q[2] = array("embedded_divided", {{{10, 20}, 30}, {{40, 50}, 60}});
struct Bits bits[2] = array("embedded_divided", {{3, 5}, {1, 2}});
struct Mixed mixed[1] = array("embedded_divided", {{7, 3, 8, 5}});

void show(struct P s[]) {
    print(lenof(s));
    print(s[1].y);
}

void main() {
    int i = vi;
    struct P b[] = slice(a, 1, 3);
    print(b[0].x);
    print(lenof(b));
    show(b);
    b[1].x = 99;
    print(a[2].x);
    print(a[1].y);

    struct P c[] = slice(b, 1);
    print(lenof(c));
    print(c[0].x);
    c[0].y = 77;
    print(a[2].y);

    struct P d[] = i ? slice(a, 0, 2) : slice(a, 2, 4);
    print(d[0].x);

    struct P tmp = b[0];
    print(tmp.x);
    print(tmp.y);
    b[0] = b[1];
    print(b[0].x);
    print(b[0].y);
    print(a[1].x);

    struct Q qs[] = slice(q, 0, 2);
    print(qs[1].p.x);
    print(qs[1].z);
    qs[0].p.y = 22;
    print(q[0].p.y);

    struct Bits bs[] = slice(bits, 0, 2);
    print(bs[1].a);
    print(bs[1].b);
    bs[1].a = 6;
    bs[1].b = 9;
    print(bits[1].a);
    print(bits[1].b);
    print(bs[0].b);

    struct Mixed ms[] = slice(mixed, 0, 1);
    print(ms[0].x);
    print(ms[0].a);
    print(ms[0].y);
    print(ms[0].b);
    ms[0].a = 6;
    print(mixed[0].a);

    int j = vi + 1;
    struct P e[] = slice(a, j, 4);
    print(lenof(e));
    print(e[0].x);
    print(e[2].y);

    printflush(message1);
    stop();
}
