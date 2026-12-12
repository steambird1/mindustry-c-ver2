/*
A case label has to name a content the compiler can map to an id. A name no
content table knows cannot be used as a numeric case value.
*/
/* MESSAGE: '@unknownThing' is not a known content constant */
auto device message1;

void main() {
    int x = 0;
    switch (x) {
        case @unknownThing: print(1); break;
        default: print(0);
    }
    printflush(message1);
    stop();
}
