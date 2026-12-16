/* VERSION: 149 */
/* MESSAGE: needs target version 150 or newer */
/*
A pointer to a handle cell stores the cell's register NAME, read with
`read / write @this <name>`, which arrived in v150. Below that version the
spelling has to be refused rather than compiled into a read of a register
nothing writes.
*/
void main() {
    int a[];
    int m[3];
    a = m;
    int (*p)[] = &a;
    (void)p;
}
