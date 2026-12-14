/* EXPECT: 6 6 3 3 */
/*
A handle whose ELEMENTS are block/position pointers (`tmpS *p[]`).

A pointer of this form is two cells (block and position), so it is just as
aggregate as a struct: the handle helper exposes the pointer cell's address
and the two cells are read as a pointer value. Dereferencing that element
(`h.p[i]->y`) then steps through the pointee, not through the handle.

The local array of pointers is an ordinary memory array; `h.p = ps` binds it
and `h.p[i]` produces the pointer stored at element `i`.
*/
typedef struct tmp {
    int x;
    int y;
} tmpS;

typedef struct {
    tmpS *p[];
} H;

auto device message1;

tmpS a[2];
tmpS b[2];
tmpS *ps[2];

void main() {
    H h;

    a[0].x = 1;
    a[0].y = 2;
    b[0].x = 3;
    b[0].y = 4;

    ps[0] = a;
    ps[1] = b;
    h.p = ps;

    h.p[1]->y = 6;
    print(b[0].y);
    print(h.p[1]->y);

    int i = 0;
    h.p[i]->x = 3;
    print(a[0].x);
    print(h.p[i]->x);

    printflush(message1);
    stop();
}
