/* EXPECT: 42 7 7 */
/*
A shared pointer and an ordinary pointer describe the same memory address
with different block halves. `shared -> ordinary` needs an explicit cast
because the stored block half changes from a building to a local link id.
The payload and the offset survive the conversion, so writing through the
ordinary pointer changes the shared cell.

The reverse direction (`ordinary -> shared`) is implicit for a statically
known address; t271/t272/t288 cover the array/aggregate forms.
*/
auto device message1;
shared int data[4];

void main() {
    data[1] = 42;
    shared int *sp = &data[1];

    int *p = (int*)sp;
    print(*p);

    *p = 7;
    print(data[1]);

    shared int *q = &data[1];
    print(*q);

    printflush(message1);
    stop();
}
