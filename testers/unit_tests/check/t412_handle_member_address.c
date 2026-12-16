/* EXPECT: 44 4 99 7 2 4 9 4 */
/* EMIT-NOT: q_block */
/* EMIT-NOT: q\.__pointer */
/*
A handle MEMBER of a register struct is one named register (`q.data`), so
`&q.data` is the same one-word name pointer `&h` produces and the struct stays
in registers (no `__pointerForward`). Reading, writing, rebinding, `lenof` and
passing it to a `int (*dst)[]` parameter all go through that name.
*/
auto device message1;

typedef struct {
    int data[];
    int n;
} Queue;

void bind(int (*dst)[], int src[]) {
    *dst = src;
}

void main() {
    int m[4];
    m[0] = 11; m[1] = 22; m[2] = 33; m[3] = 44;
    Queue q;
    q.n = 4;
    q.data = m;

    int (*p)[] = &q.data;
    print((*p)[3]);
    print(lenof(*p));
    (*p)[1] = 99;
    print(q.data[1]);

    int o[2];
    o[0] = 7; o[1] = 8;
    bind(&q.data, o);
    print(q.data[0]);
    print(lenof(q.data));
    print(q.n);

    int (*r)[] = &q.data;
    (*r)[1] = 9;
    print(q.data[1]);
    print(q.n);

    printflush(message1);
    stop();
}
