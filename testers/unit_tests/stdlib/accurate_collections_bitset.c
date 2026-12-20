/* EXPECT: 1|1|0|1|0|2|0|1 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 520
#include "collections.h"
auto device message1;

void main() {
    int words[3] = array("embedded_divided", {0, 0, 0});
    col_bitset_clear(words, 3);
    col_bitset_set(words, 0);
    col_bitset_set(words, 31);
    col_bitset_set(words, 33);
    print((int)col_bitset_test(words, 0));
    print("|");
    print((int)col_bitset_test(words, 31));
    print("|");
    print((int)col_bitset_test(words, 32));
    print("|");
    print((int)col_bitset_test(words, 33));
    print("|");
    col_bitset_toggle(words, 33);
    print((int)col_bitset_test(words, 33));
    print("|");
    print(col_bitset_count(words, 3));
    print("|");
    col_bitset_reset(words, 0);
    print((int)col_bitset_test(words, 0));
    print("|");
    print(col_bitset_count(words, 3));
    printflush(message1);
    stop();
}
