/* EXPECT: 30 3 99 20 3 77 50 */
/*
A handle bound to a slice carries its start offset in the packed word. A
pointer to that handle cell (`int (*p)[] = &h;`) inherits the offset promise --
directly and through a `int (*)[]` parameter -- so `(*p)[i]` reaches the
elements the slice names, and writes land in the sliced storage.
*/
auto device message1;

void show(int (*p)[]) {
    print((*p)[1]);
    print(lenof(*p));
    (*p)[1] = 77;
}

void main() {
    int m[6];
    for (int i = 0; i < 6; i++) m[i] = i * 10;

    int h[] = slice(m, 2, 5);
    int (*p)[] = &h;
    print((*p)[1]);
    print(lenof(*p));
    (*p)[1] = 99;
    print(m[3]);

    int k[] = slice(m, 1, 4);
    show(&k);
    print(m[2]);
    print(m[5]);

    printflush(message1);
    stop();
}
