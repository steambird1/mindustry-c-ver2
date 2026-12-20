/* MESSAGE: read-only|const|writable */
#include "collections.h"
auto device message1;

void main() {
    const int table[3] = array("encoded", {3, 2, 1});
    col_num_sort(table, 3);
    printflush(message1);
    stop();
}
