/*
The layouts agree, but both programs define (and therefore initialize) the same
shared object. Whichever one starts second overwrites the first one's state, so
the pairing tool has to warn even though the regions match.

This is exactly the mistake `shared extern` exists to prevent.
*/
/* LAYOUT: match */
/* LAYOUT-WARN: initialized by both programs */
/* PEER: other=peers/l07.peer.c */
// MEMORY: bank1=16:private, bank2=16:shared:1
auto device message1;

shared int counter = 0;

void main() {
    counter += 1;
    printflush(message1);
    stop();
}
