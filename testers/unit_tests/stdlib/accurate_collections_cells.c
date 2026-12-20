/* EXPECT: 9|9|1|3|7|9|8|3|1|1|1|1|bb|1|1 */
// BACKEND: accurate
// WORLD: basic
// NO-MEMORY
// SIZE-MAX: 650
#include "collections.h"
auto device message1;
auto device switch1;

void main() {
    int a[4] = array("embedded_divided", {1, 2, 3, 4});
    null_t h[] = a;
    col_cell_reverse(h, 4);
    col_cell_rotate(h, 4, 1);
    col_cell_swap(h, 0, 3);
    col_cell_fill(h, 2, 9);
    print(a[0]);
    print("|");
    print(a[1]);
    print("|");
    print(a[2]);
    print("|");
    print(a[3]);
    print("|");

    const int enc[3] = array("encoded", {7, 8, 9});
    const null_t eh[] = enc;
    col_cell_copy(h, eh, 3);
    null_t s[] = slice(h, 1, 3);
    col_cell_reverse(s, 2);
    print(a[0]);
    print("|");
    print(a[1]);
    print("|");
    print(a[2]);
    print("|");
    print(a[3]);
    print("|");

    col_cell_rotate(s, 2, -1);
    print((int)(col_cell_find(h, h[1], 4) == 1));
    print("|");
    col_cell_fill(s, 2, h[0]);
    print((int)(a[1] == 7 && a[2] == 7));
    print("|");

    content_t cs[2] = array("embedded_divided", {@copper, @lead});
    null_t ch[] = cs;
    col_cell_swap(ch, 0, 1);
    print((int)stricteq(cs[0], @lead));
    print("|");
    print((int)stricteq(cs[1], @copper));
    print("|");

    string_t ss[2] = array("embedded_divided", {"aa", "bb"});
    null_t sh[] = ss;
    col_cell_reverse(sh, 2);
    print(sh[0]);
    print("|");

    device ds[2] = array("embedded_divided", {switch1, (device)null});
    null_t dh[] = ds;
    col_cell_swap(dh, 0, 1);
    print((int)stricteq(ds[0], null));
    print("|");
    print((int)stricteq(ds[1], switch1));

    printflush(message1);
    stop();
}
