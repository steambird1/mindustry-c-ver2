/*
A member has no storage of its own; the containing object decides where it
lives. Writing `shared` on a member is therefore meaningless and would
silently disagree with the object's role.
*/
/* MESSAGE: is a shared member */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

struct S {
    shared int a;
    int b;
};

struct S s;

void main() {
    print(1);
    printflush(message1);
}
