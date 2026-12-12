/*
Copying a register/private struct through a shared pointer whose target
straddles a block boundary steps each member address through the shared
chain. The second member lands in bank3 while the first is at bank2 15.
*/
/* EXPECT: 3 4 7 8 */
/* EMIT: set g:\.dst_pos 15 */
/* EMIT: set @counter ___sharedPointerForward */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;
struct S { int a; int b; };
shared int fill[11];
shared struct S dst;                 // bank2 15 + bank3 4
void main() {
    struct S src;
    src.a = 3;
    src.b = 4;
    shared struct S *p = &dst;
    *p = src;
    print(dst.a);
    print(dst.b);
    struct S src2;
    src2.a = 7;
    src2.b = 8;
    *p = src2;
    print(dst.a);
    print(dst.b);
    printflush(message1);
    stop();
}
