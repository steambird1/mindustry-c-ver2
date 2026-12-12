/*
A shared object whose template struct is NESTED: `Outer` itself has no
`auto` member, only its `Inner inner` does. The shared specialization walks
into the member (and into an array of the same nested type) so the inner
pointer becomes a shared pointer instead of staying an undecided pattern.
*/
/* EXPECT: 42 2 7 3 */
auto device message1;

struct Inner { auto int *p; };
struct Outer { struct Inner inner; int n; };

shared struct Outer one;
shared struct Outer many[1];
shared int v1;
shared int v2;

void main() {
    v1 = 42;
    v2 = 7;

    one.inner.p = &v1;
    one.n = 2;
    many[0].inner.p = &v2;
    many[0].n = 3;

    print(*one.inner.p);
    print(one.n);
    print(*many[0].inner.p);
    print(many[0].n);
    printflush(message1);
    stop();
}
