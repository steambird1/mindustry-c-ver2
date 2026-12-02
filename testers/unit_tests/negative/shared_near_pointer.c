/*
`shared` on the pointee and `near` on the pointer are two different address
spaces. `near` never crosses a building, `shared` needs a stable block; a
declaration that asks for both is refused.
*/
/* MESSAGE: combines a shared pointee with a near pointer */
/* NOT-MESSAGE: Internal compiler error */
auto device message1;

shared int *near p;

void main() {
    print(1);
    printflush(message1);
}
