/* `veccpy` copies ELEMENTS into storage. An encoded table has no cells, so
   it cannot be a destination; before this check the copy reached the
   infrastructure and was reported as "Feature not implemented". */
/* MESSAGE: Cannot veccpy into 'table': it is an encoded constant table */
/* NOT-MESSAGE: Feature not implemented */
int table[4] = array("encoded", {1, 2, 3, 4});
int source[4] = {9, 9, 9, 9};

void main() {
    veccpy(table, source);
}
