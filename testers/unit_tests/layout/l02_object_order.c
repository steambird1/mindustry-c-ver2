/*
Same blocks, same objects, but the two shared arrays are declared in the
opposite order. `first` therefore lands at a different offset, which is exactly
the silent misread the manifest exists to catch.
*/
/* LAYOUT: mismatch */
/* LAYOUT-WHY: object 'first' offset */
/* PEER: other=peers/l02.peer.c */
// MEMORY: bank1=32:private, bank2=32:shared:1
auto device message1;

shared int first[4];
shared int second[4];

void main() {
    first[0] = 1;
    second[0] = 2;
    printflush(message1);
    stop();
}
