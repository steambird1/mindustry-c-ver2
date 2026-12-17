/* EXPECT: 5 1 4 */
/*
A handle member of a byname struct pointer with no memory block linked: the
packet names the caller's handle register, which holds the packed helpers.
*/
auto device message1;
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

void main() {
    double vals[4] = {0, 0, 0, 0};
    struct ring r;
    r.data = vals;
    r.head = 0;
    r.size = 0;
    r.cap = 4;
    ring_push(&r, 5);
    print(r.data[0]);
    print(r.size);
    print(lenof(r.data));
    printflush(message1);
    stop();
}
