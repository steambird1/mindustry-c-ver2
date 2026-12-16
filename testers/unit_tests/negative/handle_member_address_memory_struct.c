/* MESSAGE: lives in memory, so the cell has an address rather than a register name */
/*
Once the struct lives in memory (here its address is taken for `f`), its
handle member is a cell at an address, not a named register. A one-word name
pointer has no name to hold, so the address of the member is refused and the
workaround is a local handle copy.
*/
typedef struct {
    int data[];
} Queue;

void f(Queue *q) {
    (void)q;
}

void main() {
    int m[3];
    Queue q;
    q.data = m;
    f(&q);
    int (*p)[] = &q.data;
    (void)p;
}
