/* EXPECT: 7 9 3 */
/*
`noinit` is the alternative to an initializer list in `array(...)`: the
layout request stays, the startup element writes go away. This covers both
register layouts -- divided (one register per element) and lookup (elements
named after a content table) -- because both normally write their elements
at startup.
*/
/* EMIT-NOT: ^set copper 0$ */
/* EMIT-NOT: ^set lead 0$ */
/* EMIT-NOT: ^set g:\.divided_0 0$ */
auto device message1;

int names[4] = array("embedded_lookup_item", noinit);
int divided[4] = array("embedded_divided", noinit);

void main() {
    names[0] = 7;
    names[3] = 9;
    divided[2] = 3;

    print(names[0]);
    print(names[3]);
    print(divided[2]);
    printflush(message1);
    stop();
}
