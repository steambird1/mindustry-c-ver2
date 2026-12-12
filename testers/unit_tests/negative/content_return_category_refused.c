/*
A return value is checked after the returned expression is visited, so the
category annotation on `@copper` is available to the compatibility check.
*/
/* MESSAGE: Return type mismatch: expected 'block_t', but got 'item_t' */
auto device message1;

block_t wrong() {
    return @copper;
}

void main() {
    print((int)wrong());
    printflush(message1);
    stop();
}
