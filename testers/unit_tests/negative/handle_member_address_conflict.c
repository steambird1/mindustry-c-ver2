/* MESSAGE: a handle member of it is reached through a name pointer */
/*
A name pointer to `q.data` needs q's member registers to stay in registers;
taking the struct's own address would move q into memory and invalidate the
name. The two cannot coexist.
*/
typedef struct {
    int data[];
} Queue;

void main() {
    int m[3];
    Queue q;
    q.data = m;
    int (*p)[] = &q.data;
    Queue *r = &q;
    (void)p;
    (void)r;
}
