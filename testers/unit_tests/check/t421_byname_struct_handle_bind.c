/*
Binding and reading a handle member through a name-packet pointer, with the
callee kept as a real call, and copying the handle member into another handle
variable (`double h[] = p->data`).
*/
/* EXPECT: 11 1 11 3 12 2 */
/* EMIT-NOT: getlink [^ ]*_block */
#pragma noinline(ring_push)
struct ring {
    double data[];
    int head;
    int size;
    int cap;
};

void ring_push(struct ring *byname r, double value) {
    r->data[r->size] = value;
    r->size = r->size + 1;
}

auto device message1;

void main() {
    double vals[3] = {0, 0, 0};
    struct ring a;
    struct ring *byname p = &a;
    p->data = vals;
    p->head = 0;
    p->size = 0;
    p->cap = 3;

    ring_push(p, 11);
    print(a.data[0]);
    print(a.size);

    double h[] = p->data;
    print(h[0]);
    print(lenof(h));

    ring_push(p, 12);
    print(a.data[1]);
    print(a.size);

    printflush(message1);
    stop();
}
