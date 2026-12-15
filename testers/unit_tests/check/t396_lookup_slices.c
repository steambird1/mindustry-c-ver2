/*
Lookup tables are slice roots too: the lookup layout stores element i at
content id i, so the handle offset adds to the content id.
*/
/* EXPECT: 2 20 99 2 20 */
#pragma noinline
auto device message1;

int items[4] = array("embedded_lookup_item", {10, 20, 30, 40});

void show(int s[]) {
    print(lenof(s));
    print(s[0]);
}

void main() {
    int part[] = slice(items, 1, 3);
    print(lenof(part));
    print(part[0]);
    part[1] = 99;
    print(items[2]);
    show(part);

    printflush(message1);
    stop();
}
