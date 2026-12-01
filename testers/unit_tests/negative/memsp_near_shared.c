/*
`memsp_near` is a near pointer: its offset is relative to one building and it
never crosses blocks. That is the opposite of a portable shared address, so
the cast is refused instead of silently dropping the near/shared distinction.
*/
/* MESSAGE: Cannot convert a 'near' pointer to 'shared' */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;
auto device bank1;

void main() {
    shared int *p = (shared int*)memsp_near(bank1, 8);
    *p = 42;
    printflush(message1);
}
