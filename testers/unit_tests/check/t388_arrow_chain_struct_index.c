/* EXPECT: 9 9 7 7 */
/*
`o.p->arr[3].y`: a pointer member reached through `->`, then a fixed array
member of the pointee, then a constant subscript.

Every step is a dereference: `->` reads the pointer's value and `[3]` steps
from THAT value. Folding either offset into `o` walked the wrong object
(`o` + 7). The same expression inside a function that the optimizer inlines
must keep working after parameter substitution.
*/
struct T {
    int x;
    int y;
};

struct S {
    T arr[4];
};

struct O {
    S *p;
};

auto device message1;

void sety(struct O *q) {
    q->p->arr[2].y = 7;
}

void main() {
    S s;
    O o;
    o.p = &s;

    o.p->arr[3].y = 9;
    print(s.arr[3].y);
    print(o.p->arr[3].y);

    sety(&o);
    print(s.arr[2].y);
    print(o.p->arr[2].y);

    printflush(message1);
    stop();
}
