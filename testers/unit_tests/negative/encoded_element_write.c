/* An encoded table is read-only BY CONSTRUCTION, even without `const`: its
   elements are the base-57 representation itself, so there is no cell for the
   value to land in. Before this check the constant-index form reached the
   generator as an immediate and crashed with "Invalid cast". */
/* MESSAGE: Cannot assign to 'table': it is an encoded constant table */
/* NOT-MESSAGE: Internal compiler error */
int table[4] = array("encoded", {1, 2, 3, 4});

void main() {
    table[0] = 9;
}
