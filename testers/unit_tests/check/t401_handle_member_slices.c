/* EXPECT: 4 20 11 2 20 30 99 4 11 2 99 99 77 */
/*
A handle MEMBER (`int data[];` inside a struct) holds the packed handle in its
one cell. Binding it (`int b[] = q.data;`), slicing it (`slice(q.data, 1, 3)`),
passing it to a function, copying elements from it and aliasing it all reuse
the same packed word -- no member offset and no new helper.
*/
#pragma noinline
auto device message1;
struct Q { int data[]; int n; };

void show(int s[]) {
    print(lenof(s));
    print(s[0]);
}

void main() {
    int devs[4] = {10, 20, 30, 40};
    struct Q q;
    q.data = devs;
    q.n = 4;

    int b[] = q.data;
    print(lenof(b));
    print(b[1]);
    b[0] = 11;
    print(devs[0]);

    int s[] = slice(q.data, 1, 3);
    print(lenof(s));
    print(s[0]);
    print(s[1]);
    s[1] = 99;
    print(devs[2]);

    show(q.data);
    show(slice(q.data, 2, 4));

    int g[4];
    veccpy(g, q.data);
    print(g[2]);
    int a[];
    vecalias(&a, q.data);
    a[3] = 77;
    print(devs[3]);

    printflush(message1);
    stop();
}
