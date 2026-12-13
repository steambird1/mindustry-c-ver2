/* MESSAGE: A handle member cannot be initialized by an initializer list */
/*
An initializer list fills members with VALUES. A handle member is a cell that
has to be BOUND to an array after the object exists (`q.data = devs;`), so an
initializer list would have nothing meaningful to store in it.
*/
typedef struct {
    int data[];
    int n;
} Queue;

void main() {
    int devs[3];
    Queue q = {devs, 3};
    (void)q;
}
