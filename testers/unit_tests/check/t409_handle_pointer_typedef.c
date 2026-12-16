/* EXPECT: 2 3 3 1 */
/*
`typedef int harr[];` records its open dimension as `null`; a pointer to the
alias (`harr *p = &a;`) still points at the handle cell and is normalised to
the same one-word name pointer as `int (*p)[]`.
*/
auto device message1;

typedef int harr[];

void main() {
    int a[];
    int m[3];
    m[0] = 1; m[1] = 2; m[2] = 3;
    a = m;

    harr *p = &a;
    print((*p)[1]);
    print(lenof(*p));

    harr *q = p;
    print((*q)[2]);
    print(widthof(q));

    printflush(message1);
    stop();
}
