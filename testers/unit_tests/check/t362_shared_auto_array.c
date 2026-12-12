/*
A shared ARRAY of a template struct. `arr` is shared storage, so every
element's `auto` pointer member has to settle on a shared pointer. The
variant is applied to the element type and the array keeps its shape; the
previous pass only looked at a symbol whose own type was the template.
*/
/* EXPECT: 11 1 22 2 */
auto device message1;

struct Node { auto int *p; int n; };

shared struct Node arr[2];
shared int v1;
shared int v2;

void main() {
    v1 = 11;
    v2 = 22;

    arr[0].p = &v1;
    arr[0].n = 1;
    arr[1].p = &v2;
    arr[1].n = 2;

    print(*arr[0].p);
    print(arr[0].n);
    print(*arr[1].p);
    print(arr[1].n);
    printflush(message1);
    stop();
}
