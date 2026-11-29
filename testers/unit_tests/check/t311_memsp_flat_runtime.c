/* EXPECT: 60 9 */
/*
A run-time address has to walk the configured block chain. 60 still lands at
bank2 slot 4, exactly where the editor's constant-folded form goes.
*/
auto device message1;
auto device bank1;
int at;
void main() {
    at = 60;
    int *p = (int*)memsp(bank1, at);
    p[0] = 9;
    print((int)p);
    print(*(int*)memsp(bank1, 60));
    printflush(message1);
    stop();
}
