/* MESSAGE: A content_t array cannot use the 'traditional' layout */
/*
A memory cell can hold a number, not a content handle. Asking for the
traditional (memory) layout explicitly has to be refused; the default is the
embedded register layout.
*/
auto device message1;

const content_t a[2] = array("traditional", {@thorium_reactor, @router});

void main() {
    print((int)a[0]);
    printflush(message1);
    stop();
}
