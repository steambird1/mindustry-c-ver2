/* EXPECT: 7 2 */
/*
One struct definition serves both storage roles. An `auto` pointer member of
a shared instance settles on a shared pointer; the same member of a private
instance settles on an ordinary (or name) pointer.
*/
auto device message1;

struct Node {
    auto int *p;
    int n;
};

shared struct Node shared_box;
struct Node private_box;
shared int shared_value;
int private_value;

void main() {
    shared_value = 7;
    private_value = 3;

    shared_box.p = &shared_value;
    shared_box.n = 1;

    private_box.p = &private_value;
    private_box.n = 2;

    print(*shared_box.p);
    print(private_box.n);

    printflush(message1);
    stop();
}
