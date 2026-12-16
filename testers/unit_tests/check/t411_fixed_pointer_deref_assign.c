/* EXPECT: 1 2 3 6 5 4 9 3 */
/*
`*p = b` where `p` is `int (*p)[N]` writes through a pointer to a fixed memory
array: following the dialect's array-assignment rule (the same as `a = b` for a
concrete array) it COPIES the elements, unlike the handle-cell pointer
(`int (*p)[]`) where the same spelling rebinds. `(*p)[i]` and `veccpy(*p, ...)`
address the target storage directly.
*/
auto device message1;

void main() {
    int m[3];
    int b[3];
    b[0] = 1; b[1] = 2; b[2] = 3;
    int (*p)[3] = &m;
    *p = b;
    print(m[0]);
    print(m[1]);
    print(m[2]);

    int c[3];
    c[0] = 6; c[1] = 5; c[2] = 4;
    veccpy(*p, c);
    print(m[0]);
    print(m[1]);
    print(m[2]);

    (*p)[1] = 9;
    print(m[1]);
    print(lenof(*p));

    printflush(message1);
    stop();
}
