/*
`#pragma id` wins over the built-in content table for switch case labels too.
The same numeric id is used by the assignment/cast path, so both must agree.
*/
/* EXPECT: 75 300 1 2 0 */
#pragma id(block, @thorium_reactor:75)
#pragma id(block, @my_block:300)
auto device message1;

int classify(block_t b) {
    switch (b) {
        case @thorium_reactor: return 1;
        case @my_block: return 2;
        default: return 0;
    }
}

void main() {
    print((int)@thorium_reactor);
    print((int)@my_block);
    print(classify(@thorium_reactor));
    print(classify(@my_block));
    print(classify(@router));
    printflush(message1);
    stop();
}
