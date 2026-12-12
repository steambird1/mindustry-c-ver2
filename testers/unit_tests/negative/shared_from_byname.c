/*
A `byname` pointer is the NAME of a register, not a (block, offset) memory
address. There is no building to serialize, so it cannot become a shared
pointer even with an explicit cast.
*/
/* MESSAGE: Cannot convert a 'name' pointer to 'shared' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;
int x;

void main() {
    int *byname bp = byname(&x);
    shared int *sp = (shared int*)bp;
    print(*sp);
    printflush(message1);
}
