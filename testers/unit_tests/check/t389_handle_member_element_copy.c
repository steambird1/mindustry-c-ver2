/* EXPECT: 7 8 7 8 9 9 5 5 */
/*
Whole-element copy and a LOCAL bound array.

`h.s[2] = v` stores every cell of the struct element; a scalar-only path would
write just the first. The array is local, so its handle takes the far form
(block/position chain) rather than the near form used by a global array --
the address the helper exposes must be correct in both.

A one-cell struct element needs no address at all: it still travels in the
helper's result register, and that path must stay intact.
*/
typedef struct tmp {
    int x;
    int y;
} tmpS;

typedef struct one {
    int x;
} oneS;

typedef struct {
    tmpS s[];
} H;

typedef struct {
    oneS o[];
} O;

auto device message1;

void main() {
    tmpS arr[8];
    H h;

    h.s = arr;
    tmpS v;
    v.x = 7;
    v.y = 8;
    h.s[2] = v;
    print(arr[2].x);
    print(arr[2].y);
    print(h.s[2].x);
    print(h.s[2].y);

    h.s[4].y = 9;
    print(arr[4].y);
    print(h.s[4].y);

    oneS ones[8];
    O o;
    o.o = ones;
    o.o[3].x = 5;
    print(ones[3].x);
    print(o.o[3].x);

    printflush(message1);
    stop();
}
