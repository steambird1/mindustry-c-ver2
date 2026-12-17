/*
A `struct T *byname` parameter can be handed `&p` directly: the callee carries
one register name per member, so `p->m` is a `read/write @this` and no memory
block is needed. No `byname(&p)` call and no pragma is required.
*/
/* EXPECT: 0 0 0 3 0 6 0 */
/* EMIT: set [^ ]+pid_step:p:0\.integral "g:\.f:main\..*\.p\.integral" */
/* EMIT: read [^ ]+ @this [^ ]+pid_step:p:0\.integral */
/* EMIT: write [^ ]+ @this [^ ]+pid_step:p:0\.integral */
/* EMIT-NOT: getlink [^ ]*_block */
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
    print(p.integral);
    print(p.kp);
    print(p.out);
    pid_step(&p, 3);
    print(p.integral);
    print(p.kp);
    pid_step(&p, 3);
    print(p.integral);
    print(p.out);
    printflush(message1);
    stop();
}
