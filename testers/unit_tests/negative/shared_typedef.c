/*
`shared` places an object in a shared block; a typedef has no object to place.
Allowing it would make `typedef shared int sint` silently mean "always in a
shared block", which is not a property of the type.
*/
/* MESSAGE: is a shared type alias */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

typedef shared int sint;

void main() {
    print(1);
    printflush(message1);
}
