/* EXPECT: 1 1 0 */
/*
A pointer to a handle cell (`int (*p)[] = &a;`) and a pointer to a handle
MEMBER (`int (*r)[] = &q.data;`) are one-word name pointers: no memory block
is needed to build or read them.
*/
auto device message1;

typedef struct {
    int data[];
} Queue;

void main() {
    int a[];
    int (*p)[] = &a;
    Queue q;
    int (*r)[] = &q.data;

    print(widthof(p));
    print(widthof(r));
    print(lenof(*p));

    printflush(message1);
    stop();
}
