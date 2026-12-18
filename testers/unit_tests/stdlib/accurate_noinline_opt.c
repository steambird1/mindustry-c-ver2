/* EXPECT: 10 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 42
// EMIT-NOT: __tempsym_0\.kp
#pragma noinline(pid_step)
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

auto device message1;

void main() {
    struct pid p;
    p.kp = 2.0;
    p.integral = 1.0;
    p.out = 0.0;
    p = pid_step(p, 3.0);
    print(p.out);
    printflush(message1);
    stop();
}
