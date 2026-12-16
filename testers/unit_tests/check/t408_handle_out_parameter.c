/* EXPECT: 4 6 3 7 2 42 9 4 4 3 */
/*
Passing `&handle` to an out-parameter `int (*dst)[]`: the pointer names the
caller's handle cell (a register name), the callee rebinds it with `*dst = src`,
and the caller's handle now reaches the new array. A global unbound handle is
bound the same way, and no read-before-bind error fires because `&gh` is a
binding point.
*/
auto device message1;

int gh[];

void bind(int (*dst)[], int src[]) {
    *dst = src;
}

void main() {
    int m[3];
    m[0] = 4; m[1] = 5; m[2] = 6;
    bind(&gh, m);
    print(gh[0]);
    print(gh[2]);
    print(lenof(gh));

    int o[2];
    o[0] = 7; o[1] = 8;
    bind(&gh, o);
    print(gh[0]);
    print(lenof(gh));

    gh[1] = 42;
    print(gh[1]);

    int z[4];
    z[3] = 9;
    bind(&gh, z);
    print(gh[3]);
    print(lenof(gh));

    int (*pp)[] = &gh;
    bind(pp, m);
    print(gh[0]);
    print(lenof(gh));

    printflush(message1);
    stop();
}
