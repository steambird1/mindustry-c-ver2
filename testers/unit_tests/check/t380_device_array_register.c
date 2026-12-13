/*
`device` is a handle and cannot survive a trip through memory. An array asked
for the embedded register layout keeps its elements in registers, where a
device is perfectly fine, so the "cannot be stored in memory" warning must NOT
fire for it. The default (memory) layout still cannot hold devices and must
keep warning -- and so must a `volatile` array, which the generator forces into
memory whatever `array(...)` asks for.
*/
/* EXPECT: 1 1 */
/* EMIT: set g:\.q_0 @this */
/* WARN: q2 \(with type device\[2\]\) cannot be stored in memory */
/* WARN: qv \(with type volatile device\[2\]\) cannot be stored in memory */
/* WARN-NOT: q \(with type device\[2\]\) cannot be stored in memory */

auto device message1;
device q[2] = array("embedded_divided");
device q2[2];
volatile device qv[2] = array("embedded_divided");

void main() {
    q[0] = @this;
    q[1] = q[0];
    print(q[0] == @this);
    print(q[1] == @this);
    printflush(message1);
    stop();
}
