/*
A row of a variable-length array has a shape only known at run time: the
inner stride and row count depend on values that are not constant. The packed
handle cannot carry a runtime stride, so binding a fixed handle to a VLA row is
refused with a diagnostic naming the VLA rather than being half-supported.
*/
/* MESSAGE: Cannot bind 'row' to a row of variable-length array 'a' */
/* MESSAGE: cannot carry a runtime stride */
/* NOT-MESSAGE: Internal */
void main() {
    int n = 2;
    int a[n][3];
    a[0][0] = 1;
    int row[] = a[0];
    print(row[0]);
    stop();
}
