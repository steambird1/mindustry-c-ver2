/*
A local `struct T *byname` declared with `&p`, assigned later, and handed to a
byname parameter. Every field of the packet is rewritten by `q = &r`.
*/
/* EXPECT: 3 7 15 7 16 */
/* EMIT: set [^ ]+q\.integral "g:\.f:main\..*\.p\.integral" */
/* EMIT: set [^ ]+q\.integral "g:\.f:main\..*\.r\.integral" */
/* EMIT-NOT: getlink [^ ]*_block */
#pragma noinline(step)
struct pid {
    double kp;
    double integral;
    double out;
};

void step(struct pid *byname p, double err) {
    p->integral = p->integral + err;
}

auto device message1;

void main() {
    struct pid p;
    struct pid r;
    struct pid *byname q = &p;
    p.integral = 1;
    r.integral = 10;
    q->integral = q->integral + 2;
    print(p.integral);
    step(q, 4);
    print(p.integral);
    q = &r;
    q->integral = q->integral + 5;
    print(r.integral);
    print(p.integral);
    struct pid *byname z;
    z = &r;
    step(z, 1);
    print(r.integral);
    printflush(message1);
    stop();
}
