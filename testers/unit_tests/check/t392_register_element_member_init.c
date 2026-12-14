/* EXPECT: 3 4 4 5 7 8 3 4 4 5 7 5 6 */
/*
Initializer lists whose members come from a REGISTER array element.

`struct P c = { a[1].x, a[1].y };` used to emit NOTHING for c.x / c.y: the
element's member is a storage register (`a_1.x`) with no instruction of its
own, and the initializer path RENAMED it into `c.x` -- replacing a name that
occurs nowhere, so the value was silently dropped. The same happened to a
nested struct member (`{ q[1].p, 7 }`), and to a member reached with a RUNTIME
subscript (`a[i].x`), which is why `#pragma optimize(array)` could turn a
working memory-backed array into a broken register-backed one (t390).

The rule is now: a value is renamed into the member only when its own name
really occurs in its own instructions; anything else is copied explicitly.
`array("embedded_divided", ...)` forces the register layout WITHOUT a pragma,
so this file fails on a compiler that only handles the memory case.

A memory-backed element is kept in the same list: copying through its address
has to keep working (it is the branch that used to hide the bug).
*/
/* EMIT: set g:\.f:main\.b:1\.c\.x g:.*a_1\.x */
/* EMIT: set g:\.f:main\.b:1\.n\.p\.x g:.*q_1\.p\.x */
auto device message1;

struct P { int x; int y; };
struct Q { struct P p; int z; };
struct one { int x; };

struct P a[2] = array("embedded_divided", {{1, 2}, {3, 4}});
struct Q q[2] = array("embedded_divided", {{{1, 2}, 3}, {{4, 5}, 6}});
struct one ones[2] = array("embedded_divided", {{9}, {8}});

volatile int vi;

void main() {
    /* scalar members of a CONSTANT-index register element */
    struct P c = { a[1].x, a[1].y };
    print(c.x);
    print(c.y);

    /* a nested struct member taken from the same element */
    struct Q n = { q[1].p, 7 };
    print(n.p.x);
    print(n.p.y);
    print(n.z);

    /* a one-cell struct member: one copy, not a dropped value */
    struct one o = { ones[1].x };
    print(o.x);

    /* the same, with a subscript that cannot be folded */
    vi = 1;
    int i = vi;
    struct P d = { a[i].x, a[i].y };
    print(d.x);
    print(d.y);

    struct Q e = { q[i].p, 7 };
    print(e.p.x);
    print(e.p.y);
    print(e.z);

    /* a memory-backed element still copies through its address */
    struct P m[2];
    m[1].x = 5;
    m[1].y = 6;
    struct P mc = { m[1].x, m[1].y };
    print(mc.x);
    print(mc.y);

    printflush(message1);
    stop();
}
