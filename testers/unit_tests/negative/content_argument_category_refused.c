/*
A function parameter of a specific content type names a category. Passing a
different category gets the same refusal as an assignment.
*/
/* MESSAGE: Argument 1 of 'take_block' expects 'block_t', but got 'item_t' */
auto device message1;

void take_block(block_t b) {
    print((int)b);
}

void main() {
    take_block(@copper);
    printflush(message1);
    stop();
}
