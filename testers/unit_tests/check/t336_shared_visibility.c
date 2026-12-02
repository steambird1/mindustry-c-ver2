/* EXPECT: 1 */
/*
Shared memory is observable by another processor. A write must survive even
when this program never reads it back -- for a direct shared object and for a
dereference through a private pointer to shared memory.
*/
/* EMIT: write 1 bank2 4 */
/* EMIT: write 2 g:\.p_block g:\.p_pos */
auto device message1;

shared int flag;
shared int *p = &flag;

void main() {
    flag = 1;
    *p = 2;

    print(1);
    printflush(message1);
    stop();
}
