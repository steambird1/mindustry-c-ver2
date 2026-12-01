/* EXPECT: 42 42 7 */
/*
A shared pointer and an ordinary pointer describe the same memory address
with different block halves. An explicit cast in either direction changes the
representation:
  shared -> ordinary : building -> local link id
  ordinary -> shared : local link id -> building
The payload and the offset survive both conversions.
*/
auto device message1;
shared int data[4];

void main() {
    data[1] = 42;
    shared int *sp = &data[1];

    int *p = (int*)sp;
    print(*p);

    shared int *sp2 = (shared int*)p;
    print(*sp2);

    *sp2 = 7;
    print(data[1]);

    printflush(message1);
    stop();
}
