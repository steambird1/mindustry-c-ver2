/* EXPECT: 10 20 40 20 4 7 2 8 */
/*
A struct member written with an OPEN dimension (`int data[];`) is a HANDLE,
not an array of storage: one cell holding the packed get / set helper entry
points, the length and the slice offset. The struct stays a register struct,
because a handle member does not force memory the way a fixed array does.

`q.data = devs;` binds the member exactly like `int h[]; h = devs;`. After
that the member is usable everywhere a handle is: subscript, `lenof`, an
open-dimension parameter, and a copy into another handle.

The struct also keeps ordinary scalar members (`front`, `back`); they are
untouched by the handle and prove the layout puts the handle in one cell.
*/
typedef struct {
    int data[];
    int front;
    int back;
} Queue;

auto device message1;

void show(int s[]) {
    print(s[1]);
}

void main() {
    int devs[4] = {10, 20, 30, 40};
    int other[2] = {7, 8};

    Queue q;
    q.data = devs;
    q.front = 0;
    q.back = 4;

    print(q.data[0]);
    print(q.data[1]);
    print(q.data[3]);

    show(q.data);
    print(lenof(q.data));

    /* Re-binding keeps the one cell and changes the array behind it. */
    q.data = other;
    print(q.data[0]);
    print(lenof(q.data));

    int h[];
    h = q.data;
    print(h[1]);

    printflush(message1);
    stop();
}
