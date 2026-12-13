/* MESSAGE: Cannot take the address of the handle member 'q.data' */
/*
`&q.data` would point at the one cell holding the packed handle, and a
pointer to a handle is not a representation this dialect has. The binding
spelling is the assignment `q.data = devs;`.
*/
typedef struct {
    int data[];
} Queue;

void main() {
    int devs[3];
    Queue q;
    int *p = &q.data;
    (void)p;
}
