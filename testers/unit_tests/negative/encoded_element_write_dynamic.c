/* The same rule for a run-time subscript. The dynamic form used to reach the
   generator and throw "an encoded array is constant and cannot be written to"
   as an infrastructure error. */
/* MESSAGE: Cannot assign to 'table': it is an encoded constant table */
/* NOT-MESSAGE: Internal compiler error */
int table[4] = array("encoded", {1, 2, 3, 4});

void main() {
    int i = 0;
    table[i] = 9;
}
