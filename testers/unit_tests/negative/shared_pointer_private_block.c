/*
A shared pointer has to name a block that another processor can resolve. A
private block has no program-level stable id, so a shared pointer aimed at an
ordinary global in the private block must be refused.
*/
/* MESSAGE: a shared pointer cannot refer to the private memory block 'bank1' */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_SHARED_POINTER_PRIVATE_BLOCK */
auto device message1;
int data[4];

void main() {
    shared int *p = &data[1];
    print(*p);
    printflush(message1);
}
