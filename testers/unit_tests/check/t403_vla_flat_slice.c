/* EXPECT: 2 4 5 55 2 4 */
/*
A variable-length array is a runtime-strided memory array, but its innermost
element sequence is still contiguous cells. `slice(vla, ...)` produces the
same packed memory handle as a fixed array; only the row-level slice has a
runtime shape and is refused (see negative/vla_row_binding_refused.c).
*/
#pragma noinline
auto device message1;

void show(int s[]) {
    print(lenof(s));
    print(s[0]);
}

void main() {
    int n = 2;
    int a[n][3];
    a[0][0] = 1; a[0][1] = 2; a[0][2] = 3;
    a[1][0] = 4; a[1][1] = 5; a[1][2] = 6;
    int h[] = slice(a, 3, 5);
    print(lenof(h));
    print(h[0]);
    print(h[1]);
    h[1] = 55;
    print(a[1][1]);
    show(h);
    printflush(message1);
    stop();
}
