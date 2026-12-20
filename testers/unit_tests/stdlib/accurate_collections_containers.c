/* EXPECT: 1|1|0|10|20|20|40|1|0|1|5|6|1|12|13|7 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 760
#include "collections.h"
auto device message1;

void main() {
    double buf[4] = array("embedded_divided", noinit);
    struct col_ring r = col_ring_bind(buf);
    struct col_ring_push_result push = col_ring_push(r, 10);
    print((int)push.ok);
    print("|");
    r = push.state;
    push = col_ring_push(r, 20);
    r = push.state;
    push = col_ring_push(r, 30);
    r = push.state;
    print((int)push.ok);
    print("|");
    print((int)col_ring_full(r));
    print("|");
    struct col_ring_pop_result pop = col_ring_pop(r);
    r = pop.state;
    print(pop.value);
    print("|");
    struct col_ring_value_result peek = col_ring_peek(r);
    print(peek.value);
    print("|");
    push = col_ring_push(r, 40);
    r = push.state;
    push = col_ring_push(r, 50);
    r = push.state;
    peek = col_ring_peek(r);
    print(peek.value);
    print("|");
    struct col_ring_value_result middle = col_ring_get(r, 2);
    print(middle.value);
    print("|");
    print((int)col_ring_full(r));
    print("|");
    push = col_ring_push(r, 60);
    print((int)push.ok);
    print("|");
    r = col_ring_clear(r);
    print((int)col_ring_empty(r));
    print("|");

    double rec[6] = array("embedded_divided", {1, 2, 3, 4, 5, 6});
    col_record_reverse(rec, 3, 2);
    print(rec[0]);
    print("|");
    print(rec[1]);
    print("|");
    print(rec[4]);
    print("|");
    double src_rec[4] = array("embedded_divided", {10, 11, 12, 13});
    col_record_copy(rec, src_rec, 2, 2);
    print(rec[2]);
    print("|");
    print(rec[3]);
    print("|");
    col_record_fill(rec, 2, 2, 7);
    print(rec[3]);

    printflush(message1);
    stop();
}
