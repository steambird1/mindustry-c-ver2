/* WARN: points at this function's own copy of the handle parameter */
/* EXPECT: 9 2 5 */
/*
Taking the address of a handle PARAMETER is allowed but warned: the parameter
is the callee's own copy of the caller's handle, so rebinding through the
pointer changes only what this function sees. The caller's array stays on its
handle (`m[0]` is still 5).
*/
auto device message1;

void f(int s[]) {
    int (*p)[] = &s;
    int o[2];
    o[0] = 9; o[1] = 8;
    *p = o;
    print((*p)[0]);
    print(lenof(*p));
}

void main() {
    int m[3];
    m[0] = 5; m[1] = 6; m[2] = 7;
    f(m);
    print(m[0]);
    printflush(message1);
    stop();
}
