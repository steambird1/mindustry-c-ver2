/*
Category checking is shared with comparison, not limited to assignment: two
specific content types name different id spaces and cannot be compared as if
they were the same number.
*/
/* MESSAGE: Operator '==' cannot be applied to types 'item_t' and 'block_t' */
auto device message1;

void main() {
    item_t item = @copper;
    block_t block = @router;
    print(item == block);
    printflush(message1);
    stop();
}
