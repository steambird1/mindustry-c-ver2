/* EXPECT: 33 44 33 44 9 9 */
/*
A POINTER member (`tmpS *s`) addressed with a subscript.

The subscript starts at the pointer's VALUE, not at the member's own cell.
Folding the constant offset into the enclosing struct (`delg + 6`) addressed
whatever followed `delg` instead of element 3 of `arr`; a dynamic index did
not fold, which is why only the constant form looked wrong.

Both forms have to agree and be visible through the bound array.
*/
typedef struct tmp {
    int x;
    int y;
} tmpS;

typedef struct {
    tmpS *s;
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

    int i = 5;
    delg.s[i].y = 9;
    print(delg.s[i].y);
    print(arr[5].y);

    printflush(message1);
    stop();
}
