/*
Two shared blocks cannot share a stable id: a serialized pointer would resolve
to whichever block the reader happens to try first.
*/
/* MESSAGE: Duplicate stable id 1 */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_MEMORY_CONFIGURATION */
// MEMORY: bank1=64:shared:1, bank2=64:shared:1
auto device message1;

void main() {
    print(1);
    printflush(message1);
}
