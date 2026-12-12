/*
`#pragma shared_layout("hash")` is only useful if a stale hash is a hard
error: the program was written against a layout that no longer exists, and
every shared read would use the wrong cell.

MESSAGE: Shared layout is 45cbf7ba4202f80e
MESSAGE: expects 0000000000000000
*/
#pragma shared_layout("0000000000000000")
// MEMORY: bank1=16:private, bank2=16:shared:1

shared int data[4];

void main() {
    data[0] = 1;
}
