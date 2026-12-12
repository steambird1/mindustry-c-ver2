/*
`include/mindc.h` is for ordinary C syntax highlighting. The compiler defines
`__MINDUSTRY__` and must skip the whole header, so including it neither
declares the linter aliases nor interferes with the built-in content names.
*/
/* EXPECT: 81 */
#include <mindc.h>

auto device message1;

void main() {
    block_t b = @thorium_reactor;
    print((int)b);
    printflush(message1);
    stop();
}
