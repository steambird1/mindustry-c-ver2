/*
A pointer object can be placed in shared memory with `int *shared p`, but its
VALUE is then read by another processor. If it points to ordinary (private)
memory, the stored link id is processor-local and meaningless over there. The
portable spelling is `shared T *shared p`; this form is refused.
*/
/* MESSAGE: is stored in shared memory but points to ordinary memory */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;
int data[4];
int *shared slot;

void main() {
    slot = &data[1];
    printflush(message1);
}
