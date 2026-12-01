/* EXPECT: 42 7 */
/*
`memsp(bank1, 8)` has a literal address and a configured starting block, so
the landing block and slot are known at compile time. Casting it to `shared`
must keep the building directly: no run-time stable-id select and no
`getlink` to rediscover the block.
*/
/* EMIT: set g:.f:main.b:1.p_block bank2 */
/* EMIT-NOT: select g:.f:main.b:1.p_block */
auto device message1;
auto device bank2;

void main() {
    shared int *p = (shared int*)memsp(bank2, 8);
    *p = 42;
    print(*p);

    *p = 7;
    print(*(int*)memsp(bank2, 8));

    printflush(message1);
    stop();
}
