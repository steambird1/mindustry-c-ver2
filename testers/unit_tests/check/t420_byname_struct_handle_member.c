/*
An open array member (`double data[]`) is a HANDLE: one register holding the
packed get/set helpers, length and slice offset. A `struct ring *byname` name
packet can carry the NAME of that one register like any other leaf, so the
ring can be driven through the pointer with no memory block.
*/
/* EXPECT: 5 6 2 4 5 7 2 */
/* EMIT-NOT: getlink [^ ]*_block */
struct ring {
    double data[];
    int head;
    int size;
    int cap;
};

void ring_init(struct ring *byname r, double src[], int cap) {
    r->data = src;
    r->head = 0;
    r->size = 0;
    r->cap = cap;
}

void ring_push(struct ring *byname r, double value) {
    r->data[r->size] = value;
    r->size = r->size + 1;
}

double first(double s[]) {
    return s[0];
}

auto device message1;

void main() {
    double vals[4] = {1, 2, 3, 4};
    double other[2] = {7, 8};
    struct ring r;

    ring_init(&r, vals, 4);
    ring_push(&r, 5);
    ring_push(&r, 6);

    print(r.data[0]);
    print(r.data[1]);
    print(r.size);
    print(lenof(r.data));
    print(first(r.data));

    struct ring *byname p = &r;
    p->data = other;
    print(p->data[0]);
    print(lenof(p->data));

    printflush(message1);
    stop();
}
