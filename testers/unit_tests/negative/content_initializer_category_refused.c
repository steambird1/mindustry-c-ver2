/*
Initializer lists do not go through the ordinary assignment compatibility
check, so the category is checked explicitly. Both an array element and a
struct member of a specific content type reject an item constant.
*/
/* MESSAGE: Cannot initialize a 'block_t' with 'item_t' */
auto device message1;

struct S {
    block_t b;
};

void main() {
    block_t a[1] = {@copper};
    struct S s = {@copper};
    print((int)a[0]);
    print((int)s.b);
    printflush(message1);
    stop();
}
