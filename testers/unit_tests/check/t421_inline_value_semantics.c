/* EXPECT: 13 3 12 3 */
/* Inlining a value-style function that modifies its parameter must not
   change the caller's source struct when the result goes to another target. */
struct pair {
    int x;
    int y;
};

struct pair bump(struct pair p, int d) {
    p.x = p.x + d;
    return p;
}

auto device message1;

void main() {
    struct pair a;
    a.x = 12;
    a.y = 3;
    struct pair b;
    b = bump(a, 1);
    print(b.x);
    print(b.y);
    print(a.x);
    print(a.y);
    printflush(message1);
    stop();
}
