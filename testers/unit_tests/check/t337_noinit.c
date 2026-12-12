/* EXPECT: 7 7 */
/*
`= noinit` suppresses the startup zeroing of ordinary globals and shared
objects. The program writes the cells itself before reading them.
*/
/* EMIT-NOT: write 0 bank1 4 */
/* EMIT-NOT: write 0 bank1 5 */
/* EMIT-NOT: write 0 bank2 4 */
/* EMIT-NOT: write 0 bank2 5 */
auto device message1;

int private_buf[4] = noinit;
shared int shared_buf[4] = noinit;

void main() {
    private_buf[1] = 7;
    shared_buf[1] = 7;

    print(private_buf[1]);
    print(shared_buf[1]);

    printflush(message1);
    stop();
}
