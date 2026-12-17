/* EXPECT: 3 0 */
/*
The exact `struct pid *byname` + `pid_step(&p, ...)` form, with no memory
block linked: the pointer is a packet of member register names.
*/
auto device message1;
struct pid {
    double kp;
    double integral;
    double out;
};

void pid_step(struct pid *byname p, double err) {
    p->integral = p->integral + err;
}

void main() {
    struct pid p;
    p.kp = 0;
    p.integral = 0;
    p.out = 0;
    pid_step(&p, 3);
    print(p.integral);
    print(p.kp);
    printflush(message1);
    stop();
}
