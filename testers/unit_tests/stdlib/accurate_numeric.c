/* EXPECT-APPROX: 1e-6 0.3333333333333333 2 */
// BACKEND: accurate
// SIZE-MAX: 60
auto device message1;

void main() {
    double x = 1.0;
    print(x / 3.0);
    print(" ");
    print(floor(2.9));
    printflush(message1);
    stop();
}
