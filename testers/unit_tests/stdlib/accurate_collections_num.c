/* EXPECT: 27|1|9|2|4|1|9|4|-1 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 620
#include "collections.h"
auto device message1;

void main() {
    double nums[6] = array("embedded_divided", {5, 2, 9, 1, 7, 3});
    print(col_num_sum(nums, 6));
    print("|");
    print(col_num_min(nums, 6));
    print("|");
    print(col_num_max(nums, 6));
    print("|");
    print(col_num_find(nums, 9, 6));
    print("|");
    print(col_num_find_eps(nums, 7.001, 6, 0.01));
    print("|");
    col_num_sort(nums, 6);
    print(nums[0]);
    print("|");
    print(nums[5]);
    print("|");
    print(col_num_bsearch(nums, 7, 6));
    print("|");
    print(col_num_bsearch(nums, 4, 6));
    printflush(message1);
    stop();
}
