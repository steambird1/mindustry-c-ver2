/* EXPECT: 58 9 */
/*
A run-time address is still a single-block offset. 58 is inside bank1 and
matches the constant-folded form exactly; it does not walk into bank2.
*/
auto device message1;
auto device bank1;
int at;
void main() {
    at = 58;
    int *p = (int*)memsp(bank1, at);
    p[0] = 9;
    print((int)p);
    print(*(int*)memsp(bank1, 58));
    printflush(message1);
    stop();
}
