/* EXPECT: 6 4 */
// BACKEND: accurate
// NO-MEMORY
// SIZE-MAX: 19
// EMIT-NOT: op add _pid_step
// EMIT-NOT: set @counter _pid_step
// EMIT-NOT: pid_step:p:
// EMIT-NOT: :@[0-9]+:
// EMIT-NOT: __tempsym
// EMIT-NOT: set .*\.p\.(?:integral|out) .*:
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
    p.integral = 0.0;
    p.out = 0.0;
    p = pid_step(pid_step(p, 3.0), 1.0);
    print(p.out);
    print(" ");
    print(p.integral);
    printflush(message1);
    stop();
}
