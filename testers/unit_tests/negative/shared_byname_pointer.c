/*
`shared` on the pointee and `byname` on the pointer are two different address
spaces. They cannot be combined by a declaration any more than by a cast.
*/
/* MESSAGE: combines a shared pointee with a name pointer */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

shared int *byname p;

void main() {
    print(1);
    printflush(message1);
}
