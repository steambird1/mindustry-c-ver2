/* EXPECT: 77 */
/* EMIT-NOT: __pointerForward */
/*
`near int **f()` puts `near` on the OUTER pointer. `pp[0]` therefore has to
step with `op add`; if the return type text lost `near`, it would call
`__pointerForward` and read the block chain instead. `pp[0][0]` still uses the
far pointer stored in slot 10, which is the inner level.
*/
#pragma noinline(pick)
auto device message1;
auto device bank1;

near int **pick(int i) {
    return (near int**)memsp_near(bank1, 10 + i);
}

void main() {
    int **pp = pick(0);
    pp[0] = (int*)memsp(bank1, 30);
    pp[0][0] = 77;
    print(pp[0][0]);
    printflush(message1);
    stop();
}
