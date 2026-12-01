/*
Dropping `shared` from a pointer changes the block half from a portable
building to this processor's local link id, so it must be explicit. Adding
`shared` (ordinary -> shared) stays implicit, like T* -> const T*.
*/
/* MESSAGE: Cannot initialize 'int\*' with 'shared int\*' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;
int data[4];

void main() {
    shared int *sp = &data[1];
    int *p = sp;
    print(*p);
    printflush(message1);
}
