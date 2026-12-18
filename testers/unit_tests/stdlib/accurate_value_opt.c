/* EXPECT: 10 4 13 12 3 23 3 13 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 45
// EMIT-NOT: pid_step:p:0
// EMIT-NOT: pair_inc:p:0
// EMIT-NOT: pair_inc:r
struct pid {
    double kp;
    double integral;
    double out;
};

struct pid pid_step(struct pid p, double err) {
    p.integral = p.integral + err;
    p.out = p.kp * err + p.integral;
    return p;
}

struct pair {
    double x;
    double y;
};

struct pair pair_inc(struct pair s) {
    struct pair r;
    r.x = s.x + 1;
    r.y = s.y;
    return r;
}

struct pair pair_add(struct pair p, double d) {
    p.x = p.x + d;
    return p;
}

auto device message1;

void main() {
    struct pid p;
    p.kp = 2;
    p.integral = 1;
    p.out = 0;
    p = pid_step(p, 3);
    print(p.out);
    print(" ");
    print(p.integral);

    struct pair a;
    a.x = 12;
    a.y = 3;
    struct pair b;
    b = pair_inc(a);
    print(" ");
    print(b.x);
    print(" ");
    print(a.x);
    print(" ");
    print(b.y);

    struct pair c;
    c = pair_add(b, 10);
    print(" ");
    print(c.x);
    print(" ");
    print(c.y);
    print(" ");
    print(b.x);

    printflush(message1);
    stop();
}
