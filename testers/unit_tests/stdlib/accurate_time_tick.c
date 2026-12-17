/* EXPECT: 200 */
// BACKEND: accurate
// TICKS: 30
auto device message1;

void main() {
    long start = @time;
    while (@time - start < 200) {
    }
    print(@time - start);
    printflush(message1);
    stop();
}
