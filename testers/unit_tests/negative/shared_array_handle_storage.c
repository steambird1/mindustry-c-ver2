/*
A packed array handle carries the get/set helper line numbers of THIS
program. Storing it in shared memory would make another processor jump to
whatever its own instructions happen to be at those addresses, so the
declaration is refused before allocation.
*/
/* MESSAGE: an array handle cannot be stored in shared memory */
/* MESSAGE: line numbers local to one program */
/* NOT-MESSAGE: Internal compiler error */
// MEMORY: bank1=64:private, bank2=64:shared:1
auto device message1;

shared int a[16];
shared int h[];                      // one-register handle in shared storage

void main() {
    h = a;
    h[0] = 1;
}
