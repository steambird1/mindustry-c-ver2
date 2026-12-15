/* EXPECT: 3 10 12 55 3 200 202 66 8 3 2 1 2 7 2 2 21 2 101 2 88 9 3 23 31 44 23 99 */
/*
A FIXED-SIZE array member is an element sequence like any other: the storage
belongs to the enclosing object, so a view snapshots the member's address and
travels as an ordinary packed handle.

Covered here:
- multidimensional member row (`int row[] = o.grid[1]`);
- computed nested root (`o.inner[1].row`);
- direct nested member (`o.one.row`, `o.grid[0]`);
- slices of member arrays (`slice(o.grid[0], 1, 3)`, `slice(o.one.row, 0, 2)`);
- write-through (`b[1] = ...`, `row[1] = ...`);
- passing a member array and a slice of one to a function;
- assigning a member array to an existing handle (`h = o.tail`);
- pointer-rooted member access (`p->one.row`, `p->tail`) -- the address is
  snapshotted when bound, so rebinding the pointer later cannot retarget it;
- `veccpy` and `vecalias` with member arrays.
*/
#pragma noinline
auto device message1;
struct Inner { int row[3]; int tag; };
struct Outer { int grid[2][3]; struct Inner inner[2]; struct Inner one; int tail[2]; };

void show(int s[], int n) {
    print(n);
    print(s[0]);
}

void main() {
    struct Outer o;
    for (int i = 0; i < 2; i++)
        for (int j = 0; j < 3; j++)
            o.grid[i][j] = i * 10 + j;
    o.inner[0].row[0] = 100; o.inner[0].row[1] = 101; o.inner[0].row[2] = 102;
    o.inner[1].row[0] = 200; o.inner[1].row[1] = 201; o.inner[1].row[2] = 202;
    o.one.row[0] = 7; o.one.row[1] = 8; o.one.row[2] = 9;
    o.tail[0] = 21; o.tail[1] = 22;

    int row[] = o.grid[1];
    print(lenof(row)); print(row[0]); print(row[2]);
    row[1] = 55;
    print(o.grid[1][1]);

    int b[] = o.inner[1].row;
    print(lenof(b)); print(b[0]); print(b[2]);
    b[1] = 66;
    print(o.inner[1].row[1]);

    int one[] = o.one.row;
    print(one[1]); print(lenof(one));

    int part[] = slice(o.grid[0], 1, 3);
    print(lenof(part)); print(part[0]); print(part[1]);

    int part2[] = slice(o.one.row, 0, 2);
    print(part2[0]); print(lenof(part2));

    show(o.tail, lenof(o.tail));
    show(slice(o.inner[0].row, 1, 3), 2);

    int h[];
    h = o.tail;
    print(lenof(h));
    h[0] = 88;
    print(o.tail[0]);

    struct Outer *p = &o;
    int pr[] = p->one.row;
    int pt[] = p->tail;
    print(pr[2]); print(lenof(pr));
    pt[1] = 23;
    print(o.tail[1]);
    /* Rebinding the pointer must not retarget an existing member view. */
    struct Outer o2;
    o2.one.row[1] = 44;
    p = &o2;
    pr[1] = 31;
    print(o.one.row[1]);
    print(o2.one.row[1]);

    int copy[2];
    veccpy(copy, o.tail);
    print(copy[1]);
    int av[];
    vecalias(&av, o.tail);
    av[1] = 99;
    print(o.tail[1]);

    printflush(message1);
    stop();
}
