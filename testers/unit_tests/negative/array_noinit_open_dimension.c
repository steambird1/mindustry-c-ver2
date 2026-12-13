/*
`array(...)` describes a layout, not a length. With `noinit` there are no
values to count and no array to bind to, so an open dimension has no source.
*/
/* MESSAGE: Cannot deduce dimension 1 of array 'a': array\("..."\) gives a layout, not a length */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

int a[] = array("embedded_divided", noinit);

void main() {
    print(1);
    printflush(message1);
}
