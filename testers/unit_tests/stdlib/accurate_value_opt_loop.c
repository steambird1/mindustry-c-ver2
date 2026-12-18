/* EXPECT-APPROX: 1e-9 15 9 */
// BACKEND: accurate
// WORLD: basic
// NO-MEMORY
// SIZE-MAX: 90
// EMIT-NOT: pid_step:err:0
struct pid {
    double kp;
    double integral;
    double out;
};

struct pid pid_step(struct pid p, double err) {
    if (err > 0.0) {
        p.integral = p.integral + err;
    } else {
        p.integral = p.integral - err;
    }
    p.out = p.kp * err + p.integral;
    return p;
}

auto device message1;

void main() {
    struct pid p;
    p.kp = 2.0;
    p.integral = 0.0;
    p.out = 0.0;
    double err = (bool)sensor(message1, @enabled) ? 3.0 : -3.0;
    int i;
    for (i = 0; i < 3; i++) {
        p = pid_step(p, err);
    }
    print(p.out);
    print(" ");
    print(p.integral);
    printflush(message1);
    stop();
}
