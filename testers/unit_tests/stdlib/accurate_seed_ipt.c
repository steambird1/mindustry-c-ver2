/* EXPECT-APPROX: 1e-9 0.011704753153026104 2 */
// BACKEND: accurate
// SEED: 7
// IPT: 2
// TICKS: 30
auto device message1;

void main() {
    double r = rand(1);
    int ipt = @ipt;
    print(r);
    print(" ");
    print(ipt);
    printflush(message1);
    stop();
}
