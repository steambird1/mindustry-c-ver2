/*
Copying a memory-implemented struct that straddles two shared blocks. `s1`
starts at bank2 15 and continues at bank3 4..7; assigning a private source
into it uses the mixed private/shared helper, then `s2 = s1` uses the
shared/shared helper. The second copy starts at bank3 8 and does not cross,
while the first one does.
*/
/* EXPECT: 10 20 30 40 5 */
/* EMIT: ___memcpySharedShared */
/* EMIT: ___memcpyFarShared */
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

struct S { int a[4]; int n; };

shared int fill[11];
shared struct S s1;                  // bank2 15, bank3 4..7
shared struct S s2;                  // bank3 8..11

void main() {
    struct S src;
    src.a[0] = 10; src.a[1] = 20; src.a[2] = 30; src.a[3] = 40;
    src.n = 5;

    s1 = src;                        // private -> shared, crossing bank2 15
    s2 = s1;                         // shared -> shared

    print(s2.a[0]);
    print(s2.a[1]);
    print(s2.a[2]);
    print(s2.a[3]);
    print(s2.n);
    printflush(message1);
    stop();
}
