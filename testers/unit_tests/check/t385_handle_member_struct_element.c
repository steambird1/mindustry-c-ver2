/* EXPECT: 33 44 33 44 0 0 1 2 15 30 */
/*
A handle member whose elements are STRUCTS of several cells.

`tmpS s[]` names an array of `tmpS`, and one `tmpS` is two cells, so the
handle's helper cannot return it in its single result register. The helper
hands back the element's ADDRESS instead (block number + position), and the
member access runs through the same memory reference an ordinary `arr[i]`
gets. Without that, `delg.s[i].x` read the handle cell as if it were the
struct and trapped on an uninitialised block.

Both a constant subscript (folded by the semantic layer) and a dynamic one
(consumed by the helper) must reach element `i`; the writes are checked
through the handle and through the bound array.
*/
typedef struct tmp {
    int x;
    int y;
} tmpS;

typedef struct {
    tmpS s[];
    int len;
} tmpArr;

auto device message1;

tmpS arr[16];
extern tmpArr delg;

void main() {
    delg.s = arr;

    delg.s[3].x = 33;
    delg.s[3].y = 44;
    print(delg.s[3].x);
    print(delg.s[3].y);
    print(arr[3].x);
    print(arr[3].y);

    int i;
    for (i = 0; i < 16; i++) {
        delg.s[i].x = i;
        delg.s[i].y = i * 2;
    }

    print(delg.s[0].x);
    print(delg.s[0].y);
    print(delg.s[1].x);
    print(delg.s[1].y);
    print(arr[15].x);
    print(arr[15].y);

    printflush(message1);
    stop();
}
