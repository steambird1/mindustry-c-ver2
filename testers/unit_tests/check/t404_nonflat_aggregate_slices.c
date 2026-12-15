/* EXPECT: 2 7 9 2 11 33 1 4 5 6 2 5 6 */
/*
Non-flat aggregates in memory still slice: a union array, a struct whose
element has an inner array member, and a pointer array all travel through the
memory handle's element ADDRESS path (`__arrid` / `__arrpos`) instead of the
flat cell-slot helper.

The `struct Grid` with a `[2][3]` member also pins the frame-size fix for
multidimensional array members: before it, the member size was NaN, which made
the frame walker step NaN and silently dropped `___stackframe_forward`.
*/
#pragma noinline
auto device message1;
union U { int i; int f; };
struct Inner { int a[2]; int b; };
struct Grid { int cells[2][3]; };

void main() {
    struct Grid g;
    g.cells[0][0] = 1; g.cells[0][1] = 2; g.cells[0][2] = 3;
    g.cells[1][0] = 7; g.cells[1][1] = 8; g.cells[1][2] = 9;
    print(lenof(g.cells));
    int row[] = g.cells[1];
    print(row[0]);
    print(row[2]);

    union U ua[2];
    ua[0].i = 11;
    ua[1].i = 22;
    int uh[] = slice(ua, 0, 2);
    print(lenof(uh));
    print(uh[0].i);
    uh[1].i = 33;
    print(ua[1].i);

    struct Inner ia[2];
    ia[0].a[0] = 1; ia[0].a[1] = 2; ia[0].b = 3;
    ia[1].a[0] = 4; ia[1].a[1] = 5; ia[1].b = 6;
    int ih[] = slice(ia, 1, 2);
    print(lenof(ih));
    print(ih[0].a[0]);
    print(ih[0].a[1]);
    print(ih[0].b);

    int x = 5; int y = 6;
    int *pa[2];
    pa[0] = &x; pa[1] = &y;
    int *ph[] = slice(pa, 0, 2);
    print(lenof(ph));
    print(*ph[0]);
    print(*ph[1]);
    printflush(message1);
    stop();
}
