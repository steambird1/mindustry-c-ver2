/* EXPECT: 42 7 42 */
/*
Object-level storage now decides the region:
  shared int data[4]          -- in the shared block (bank2)
  int private_data[4]         -- in the private block (bank1)
  shared int *shared slot     -- the pointer object itself is shared
The ordinary array must not be moved into the shared block just because the
program uses shared pointers.
*/
/* EMIT: set g:.shared_data_block bank2 */
/* EMIT: set g:.private_data_block bank1 */
/* EMIT: set g:.slot.__pointer_block bank2_id */
auto device message1;

shared int shared_data[4];
int private_data[4];
shared int *shared volatile slot;

void main() {
    shared_data[1] = 42;
    private_data[1] = 7;
    slot = &shared_data[1];
    print(*slot);
    print(private_data[1]);

    shared_data[2] = 42;
    slot = &shared_data[2];
    print(*slot);

    printflush(message1);
    stop();
}
