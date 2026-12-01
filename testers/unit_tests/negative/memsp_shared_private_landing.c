/*
`memsp(bank1, 60)` crosses bank1's 60 usable slots and lands in bank2. The
test harness configures bank2 as private, so a shared pointer must be refused
at compile time rather than handing another processor a private address.
*/
/* MESSAGE: a shared pointer cannot land in the private memory block 'bank2' */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_SHARED_POINTER_PRIVATE_BLOCK */
auto device message1;
auto device bank1;

void main() {
    shared int *p = (shared int*)memsp(bank1, 60);
    *p = 42;
    printflush(message1);
}
