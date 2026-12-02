/*
`g[i]` drops a dimension, so a row of a multi-dimensional `encoded` table is
a view of the flattened remainder: 2x3 encoded, one subscript -> a 3-element
read-only row. A run-time index only moves the offset; the helper is shared
with the whole table.
*/
/* EXPECT: 4 3 5 1 3 4 3 */
auto device message1;

const int grid[2][3] = array("encoded", {{1, 2, 3}, {4, 5, 6}});

#pragma noinline
int pick(int i) {
    return i;
}

void main() {
    /* A constant row, read through the view. */
    const int second[] = grid[1];
    print(second[0]);
    print(lenof(second));
    print(grid[1][1]);

    /* A row at a run-time index. */
    const int first[] = grid[pick(0)];
    print(first[0]);
    print(lenof(first));

    /* An explicit range over the flattened table. */
    const int tail[] = slice(grid, 3);
    print(tail[0]);
    print(lenof(tail));

    printflush(message1);
    stop();
}
