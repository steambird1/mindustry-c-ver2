/*
`#pragma checkShared` emits a startup sanity check on the ACTUAL capacity of
each shared block, not on the configured size. The positive case is that the
check is emitted and does not disturb a correctly linked program.
*/
/* EXPECT: 42 */
/* EMIT: read __sharedcap bank2 2 */
/* EMIT: jump .* greaterThanEq __sharedcap 16 */
#pragma checkShared
// MEMORY: bank1=16:private, bank2=16:shared:1
auto device message1;

shared int data[4];

void main() {
    data[2] = 42;
    print(data[2]);
    printflush(message1);
    stop();
}
