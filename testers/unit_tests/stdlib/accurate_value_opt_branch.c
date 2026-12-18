/* EXPECT-APPROX: 1e-9 9 3 5 1 5 */
// BACKEND: accurate
// WORLD: basic
// NO-MEMORY
// SIZE-MAX: 80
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
auto device switch1;

void main() {
    struct pid p;
    p.kp = 2.0;
    p.integral = 0.0;
    p.out = 0.0;

    /* Runtime values keep both the branch and the inline scalar alias. */
    double positive = (bool)sensor(message1, @enabled) ? 3.0 : -3.0;
    double negative = (bool)sensor(switch1, @enabled) ? 3.0 : -2.0;

    p = pid_step(p, positive);
    print(p.out);
    print(" ");
    print(p.integral);
    print(" ");
    p = pid_step(p, negative);
    print(p.integral);
    print(" ");
    print(p.out);
    print(" ");
    print(p.integral);
    printflush(message1);
    stop();
}
