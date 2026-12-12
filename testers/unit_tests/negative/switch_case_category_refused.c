/*
A `block_t` switch selects from the block id space. An item constant has its
own id space, so even the same number would mean a different content.
*/
/* MESSAGE: Case label '@copper' is a 'item_t' content, but the switch value is 'block_t' */
auto device message1;

void main() {
    block_t b = @router;
    switch (b) {
        case @copper: print(1); break;
        default: print(0);
    }
    printflush(message1);
    stop();
}
