/*
A run-time `memsp` address may land in a different block than the starting
one, and the compiler cannot prove that the landing block is shared. A shared
pointer needs a statically known landing block, so this form is refused.
*/
/* MESSAGE: a shared memsp\(\) needs a literal address */
/* NOT-MESSAGE: Internal compiler error */
/* CODE: E_SHARED_POINTER_DYNAMIC_TARGET */
auto device message1;
auto device bank1;
int at;

void main() {
    at = 8;
    shared int *p = (shared int*)memsp(bank1, at);
    *p = 42;
    printflush(message1);
}
