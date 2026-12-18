/* EXPECT: 5 2 5 3 */
/* An inlined value-style function that modifies a struct parameter and
   returns it must return the modified copy, not alias the caller variable. */
struct pid {
    int x;
    int y;
};

struct pid bump(struct pid p) {
    p.x = p.x + 4;
    return p;
}

struct pid bump_copy(struct pid p) {
    struct pid r = p;
    r.y = r.y + 1;
    return r;
}

auto device message1;

void main() {
    struct pid p;
    p.x = 1;
    p.y = 2;
    p = bump(p);
    print(p.x);
    print(p.y);
    p = bump_copy(p);
    print(p.x);
    print(p.y);
    printflush(message1);
    stop();
}
