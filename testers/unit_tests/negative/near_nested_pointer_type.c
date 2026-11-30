/* MESSAGE: Cannot assign 'int' to 'int\* near \*' */
/*
The type printer has to keep a qualifier in its own level. `int* near*`
would read back as "near on the OUTER pointer"; the canonical spelling of
this type (`int *near *p`) is `int* near *`. This assertion pins the spacing
that makes nested pointer qualifiers round-trip.
*/
void main() {
    int *near *p;
    p = 3;
}
