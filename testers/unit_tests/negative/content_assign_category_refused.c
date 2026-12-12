/*
A specific content type is the numeric shadow of ONE category. An item id and
a block id are different things even when the numbers happen to be equal, so
the wrong-category constant must not be accepted silently.
*/
/* MESSAGE: Cannot initialize 'block_t' with 'item_t' */
/* MESSAGE: Cannot assign 'block_t' to 'item_t' */
auto device message1;
void main() {
    block_t b = @copper;
    item_t i;
    i = @router;
    printflush(message1);
    stop();
}
