/* MESSAGE: the parameter is a sized array */
/*
A handle travels as ONE packed word. A SIZED array parameter (`int s[4]`) is
read as a block/offset pointer, so handing it a handle would make the callee
read the packed helper as an address. The open form (`int s[]`) is the one
that takes a handle.
*/
typedef struct {
    int data[];
} Queue;

void sized(int s[4]) {
    s[0] = 1;
}

void main() {
    int devs[4];
    Queue q;
    q.data = devs;
    sized(q.data);
}
