/*
A `byname` pointer leaf is one flat slot too. Reading through the slice
yields the name pointer, writing replaces the name cell, and whole-struct
copies carry the name leaf along with the ordinary members.
*/
/* EXPECT: 7 2 8 2 8 9 8 9 */
#pragma noinline
auto device message1;
volatile int vi;

int x = 7;
int y = 8;
struct Ptr { int *byname p; int n; };
struct Ptr a[2] = array("embedded_divided",
    {{{byname(&x)}, 1}, {{byname(&y)}, 2}});

void show(struct Ptr s[]) {
    print(*s[1].p);
    print(s[1].n);
}

void main() {
    int i = vi;
    struct Ptr s[] = slice(a, i, 2);
    print(*s[0].p);
    print(s[1].n);
    show(s);
    s[0].p = byname(&y);
    print(*a[0].p);
    s[1].n = 9;
    print(a[1].n);
    struct Ptr tmp = s[1];
    print(*tmp.p);
    print(tmp.n);
    printflush(message1);
    stop();
}
