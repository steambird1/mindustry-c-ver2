/* EXPECT-APPROX: 1e-9 9 3 5 1 5 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 40
// EMIT-NOT: pid_step:p:0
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
    p = pid_step(p, 3.0);
    print(p.out);
    print(" ");
    print(p.integral);
    print(" ");
    p = pid_step(p, -2.0);
    print(p.integral);
    print(" ");
    print(p.out);
    print(" ");
    print(p.integral);
    printflush(message1);
    stop();
}
