/* A slice of an encoded table is a read-only view: the helper has no `set`
   entry point. The declaration has to say `const`, and a write through the
   view is refused like any other write to a read-only handle. */
/* MESSAGE: Cannot assign to const variable */
const int table[4] = array("encoded", {1, 2, 3, 4});

void main() {
    const int view[] = slice(table, 1, 3);
    view[0] = 9;
}
