/*
An encoded array IS its constant contents: there is no startup write that
`noinit` could skip, so the request contradicts itself.
*/
/* MESSAGE: encoded constant table and has no startup initialization */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

int a[4] = array("encoded", noinit);

void main() {
    print(1);
    printflush(message1);
}
