/*
A single-register packed struct is a width-1 lookup element, so its slice
uses the same slot contract and bitfield extraction as any other element.
*/
/* EXPECT: 2 1 6 2 2 */
#pragma noinline
auto device message1;

struct Bits { int a:3; int b:4; };
struct Bits bs[2] = array("embedded_lookup", {{3, 5}, {1, 2}});

void showBits(struct Bits s[]) {
    print(s[1].b);
}

void main() {
    struct Bits bp[] = slice(bs, 0, 2);
    print(lenof(bp));
    print(bp[1].a);
    bp[0].a = 6;
    print(bs[0].a);
    print(bp[1].b);
    showBits(bp);

    printflush(message1);
    stop();
}
