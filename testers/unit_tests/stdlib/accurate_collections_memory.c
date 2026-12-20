/* EXPECT: 1|9|16|2|3|1|9 */
// BACKEND: accurate
// MEMORY: bank1=64:private
// SIZE-MAX: 650
#include "collections.h"
auto device message1;

void main() {
    int mem[4] = {4, 1, 9, 2};
    col_num_sort(mem, 4);
    print(mem[0]);
    print("|");
    print(mem[3]);
    print("|");
    print(col_num_sum(mem, 4));
    print("|");
    print(col_num_bsearch(mem, 4, 4));
    print("|");
    print(col_num_find(mem, 9, 4));
    print("|");

    null_t h[] = mem;
    col_cell_rotate(h, 4, 1);
    col_cell_reverse(h, 4);
    col_cell_swap(h, 1, 2);
    print(mem[0]);
    print("|");
    print(mem[2]);
    printflush(message1);
    stop();
}
