/* MESSAGE: A content_t array cannot use the 'encoded' layout */
/*
An encoded table is a string of numeric cells. A content handle is not a
number, so the array has to use the embedded register layout instead.
*/
auto device message1;

const content_t a[2] = array("encoded", {@thorium_reactor, @router});

void main() {
    print((int)a[0]);
    printflush(message1);
    stop();
}
