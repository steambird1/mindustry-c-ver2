/*
A pointer object placed in shared memory is read by another processor, so its
landing block has to be shared too. `&data[1]` points into the private block:
serializing it would store stable id 0, and the reader would resolve `null`
instead of the data. A pointer variable is rejected by `RefPointerRet.set`,
but a slot stored in memory takes `MemPointerRet.set`; this case pins the
check there.
*/
/* MESSAGE: a shared pointer cannot refer to the private memory block 'bank1' */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_SHARED_POINTER_PRIVATE_BLOCK */
auto device message1;
int data[4];
shared int *shared slot = &data[1];

void main() {
    data[1] = 5;
    print(*slot);
    printflush(message1);
}
