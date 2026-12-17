/* EXPECT: 12 */
// BACKEND: accurate
// NO-MEMORY
// EMIT-NOT: read
// EMIT-NOT: write
auto device message1;

void main() {
    int x = 3;
    print(x * 4);
    printflush(message1);
    stop();
}
