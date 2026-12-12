/*
The peer of l01: identical shared declarations, different code. `extern` says
this program is the non-owner: it uses the cells the owner placed but must not
initialize them.
*/
auto device message1;

shared extern int data[8];
shared extern int *shared slot;

void main() {
    data[3] = 1;
    printflush(message1);
    stop();
}
