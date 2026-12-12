/*
`#pragma shared_layout("hash")` pins the manifest hash this program was written
against. The hash here is deliberate: if a change moves `data` or changes its
size, this file stops compiling and the author has to make the corresponding
change in the peer program too.
*/
/* EXPECT: 42 */
/* EMIT: set g:\.data_pos 4 */
#pragma shared_layout("45cbf7ba4202f80e")
// MEMORY: bank1=16:private, bank2=16:shared:1
auto device message1;

shared int data[4];                  // bank2 4..7

void main() {
    data[2] = 42;
    print(data[2]);
    printflush(message1);
    stop();
}
