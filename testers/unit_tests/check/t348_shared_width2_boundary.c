/*
A two-word shared slot may straddle a block boundary. The first word is at
bank2 15 and the second at bank3 4. Reading and writing such a slot through a
run-time shared pointer must use the shared chain for the second cell, and
must serialize the stored pointer as a stable id.
*/
/* EXPECT: 42 42 42 43 */
/* EMIT: set g:\.node_pos 15 */
/* EMIT: set @counter ___sharedPointerForward */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct Node {
    shared int *p;
    int x;
};

shared int data[4];                  // bank2 4..7 (+ pointer slot 8..9)
shared int fill[5];                  // bank2 10..14
shared struct Node node;             // bank2 15 + bank3 4..5
shared struct Node *q = &node;

void main() {
    q->p = &data[2];                 // two-word slot across bank2 15 / bank3 4
    *q->p = 42;
    q->x = 7;
    print(data[2]);
    print(*q->p);

    node.p = &data[3];               // direct member, same boundary
    *node.p = 43;
    print(data[2]);
    print(*node.p);

    printflush(message1);
    stop();
}
