/* EXPECT: 9 */
// BACKEND: accurate
// MEMORY: bank1=64:private
// TICKS: 200
// EMIT: print 9
auto device message1;

void main() {
    int a[4] = {1, 2, 3, 4};
    a[1] = 9;
    print(a[1]);
    printflush(message1);
    stop();
}
