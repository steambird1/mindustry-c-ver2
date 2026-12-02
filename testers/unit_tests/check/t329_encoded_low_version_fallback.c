/*
`encoded` reads its elements out of a base-57 string with the v150 string
instructions, so the layout needs v150. Two independent selectors must agree:
the cost model (`#pragma optimize(array)`, below) and the optimizer's own
`finalizeConstantArrays`, which turns a foldable LOCAL array into a constant
table. Neither may pick `encoded` below v150.

The dynamic accesses make the selectors prefer `encoded` at v150 (the
generated code there is a string `read`); at v149 the assertion below fails if
a string read appears.
*/
/* VERSION: 149 */
/* EXPECT: 29 41 30 42 */
/* EMIT-NOT: read .*" */
auto device message1;

#pragma optimize(array)
const int table[8] = {5, 17, 3, 29, 41, 2, 33, 11};

#pragma noinline
int pick(int i) {
    return i;
}

void main() {
    const int local[8] = {6, 18, 4, 30, 42, 3, 34, 12};

    print(table[pick(3)]);
    print(table[pick(4)]);
    print(local[pick(3)]);
    print(local[pick(4)]);
    printflush(message1);
    stop();
}
