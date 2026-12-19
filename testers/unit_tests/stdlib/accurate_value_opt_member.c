/* EXPECT: 9 2 2 5 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 50
// EMIT-NOT: pid_step:p:0
// EMIT-NOT: make:p:0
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

struct pair make(struct pair p) {
    struct pair r;
    r.x = p.x + 1.0;
    r.y = p.y;
    return r;
}

struct ctl {
    struct pid loop;
    struct pair val;
    int n;
};

auto device message1;

void main() {
    struct ctl c;
    c.loop.kp = 2.0;
    c.loop.integral = 0.0;
    c.loop.out = 0.0;
    c.val.x = 1.0;
    c.val.y = 2.0;
    c.n = 5;
    c.loop = pid_step(c.loop, 3.0);
    c.val = make(c.val);
    print(c.loop.out);
    print(" ");
    print(c.val.x);
    print(" ");
    print(c.val.y);
    print(" ");
    print(c.n);
    printflush(message1);
    stop();
}
