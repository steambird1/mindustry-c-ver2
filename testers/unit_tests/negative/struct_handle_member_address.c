/* MESSAGE: a handle cell is pointed at by a pointer-to-handle */
/*
`&q.data` is allowed now: a handle member of a register struct is one named
register, and its address is a one-word name pointer. What an ordinary
`int *` cannot do is hold that pointer -- a handle is pointed at by
`int (*p)[]`, and `*p = src` rebinds the handle through it. Storing the
address in `int *p` would also let `*p = 3` overwrite the handle cell with a
bare integer, bypassing the handle representation entirely.
*/
typedef struct {
    int data[];
} Queue;

void main() {
    int devs[3];
    Queue q;
    q.data = devs;
    int *p = &q.data;
    (void)p;
}
