/*
The same rule for an assignment after the declaration. The initializer and
the assignment share the pointer-slot write path, so both have to refuse a
private landing block.
*/
/* MESSAGE: a shared pointer cannot refer to the private memory block 'bank1' */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_SHARED_POINTER_PRIVATE_BLOCK */
auto device message1;
int data[4];
shared int *shared slot;

void main() {
    slot = &data[1];
    print(*slot);
    printflush(message1);
}
