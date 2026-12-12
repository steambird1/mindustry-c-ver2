/* EXPECT: 1 */
/*
Shared slots 0/1 carry program-level stable ids, not this processor's local
link ids: both processors write the same physical cell. Private slots keep the
local link ids, because a private block belongs to one processor.
*/
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
/* EMIT: write 2 bank2 1 */
/* EMIT: write 1 bank3 0 */
/* EMIT: write -1 bank1 0 */
auto device message1;

shared int value;

void main() {
    value = 1;
    print(value);
    printflush(message1);
    stop();
}
