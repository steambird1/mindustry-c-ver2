/*
`content_t` is a HANDLE, not a number. Switching on it needs an explicit
numeric conversion or a specific content type.
*/
/* MESSAGE: A switch on a 'content_t' handle needs a number */
auto device message1;

void main() {
    content_t c = @router;
    switch (c) {
        case @router: print(1); break;
        default: print(0);
    }
    printflush(message1);
    stop();
}
