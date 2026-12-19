/* EXPECT: 2 7 */
// BACKEND: accurate
// MEMORY: bank1=64:private
// SIZE-MAX: 160
// EMIT-NOT: bump:h:0
// EMIT-NOT: bump:p:0
struct holder {
    int data[];
    int n;
};

struct holder bump(struct holder h) {
    h.n = h.n + 1;
    return h;
}

auto device message1;

void main() {
    int buf[2];
    struct holder h;
    h.data = buf;
    h.n = 1;
    h = bump(h);
    buf[0] = 7;
    print(h.n);
    print(" ");
    print(h.data[0]);
    printflush(message1);
    stop();
}
