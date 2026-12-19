/* EXPECT: 2 2 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 30
// EMIT-NOT: make:p:0
// EMIT-NOT: \.b:1\.r
// EMIT-NOT: set (\S+) \1$
struct pair {
    double x;
    double y;
};

struct pair make(struct pair p) {
    struct pair r;
    r.x = p.x + 1.0;
    r.y = p.y;
    return r;
}

auto device message1;

void main() {
    struct pair p;
    p.x = 1.0;
    p.y = 2.0;
    p = make(p);
    int i = 0;
    i = i;
    print(p.x);
    print(" ");
    print(p.y);
    printflush(message1);
    stop();
}
