/* EXPECT: 1 0 */
/*
`&q.data` names the handle member's register; reading through the pointer is
one `read @this <name>`, so a program with no memory block linked works.
*/
auto device message1;

typedef struct {
    int data[];
} Queue;

void main() {
    Queue q;
    int (*p)[] = &q.data;
    print(widthof(p));
    print(lenof(*p));
    printflush(message1);
    stop();
}
