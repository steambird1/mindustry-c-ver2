/*
The peer forgets one shared object. Everything it does declare lands where the
main program expects it, so only the missing region reveals the disagreement.
*/
/* LAYOUT: mismatch */
/* LAYOUT-WHY: object 'second' is only in the left program */
/* PEER: other=peers/l06.peer.c */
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
