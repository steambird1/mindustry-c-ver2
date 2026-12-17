/*
The same `&p` argument with the callee kept as a real function call: the
packet's member names are copied into the parameter's member-name registers.
*/
/* EXPECT: 0 3 0 7 */
/* EMIT: set [^ ]*pid_step[^ ]*\.p\.integral "g:\.f:main\..*\.p\.integral" */
/* EMIT: read [^ ]+ @this [^ ]*pid_step[^ ]*\.p\.integral */
/* EMIT-NOT: getlink [^ ]*_block */
#pragma noinline(pid_step)
struct pid {
    double kp;
    double integral;
    double out;
};

void pid_step(struct pid *byname p, double err) {
    p->integral = p->integral + err;
}

auto device message1;

void main() {
    struct pid p;
    p.kp = 0;
    p.integral = 0;
    p.out = 0;
    pid_step(&p, 3);
    print(p.kp);
    print(p.integral);
    print(p.out);
    pid_step(&p, 4);
    print(p.integral);
    printflush(message1);
    stop();
}
