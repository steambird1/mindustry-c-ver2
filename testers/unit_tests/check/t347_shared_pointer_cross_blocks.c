/*
A shared pointer whose fixed array straddles two shared blocks has no single
building. Stepping it forward past the end of bank2 must consume the tail and
continue at bank3, reading the next block from the stable-id chain (not from a
local link id). Backward stepping mirrors it, and a pointer that has crossed
still serializes the building it landed in, not the one it started from.
*/
/* EXPECT: 101 102 101 7 9 9 */
/* EMIT: set @counter ___sharedPointerForward */
/* EMIT: set @counter ___sharedPointerBackward */
/* EMIT: select [^ ]+ equal [^ ]+ 2 bank3 [^ ]+ */
// MEMORY: bank1=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int data[14];                 // bank2 4..15, bank3 4..5
shared int *shared slot;

void main() {
    shared int *p = &data[0];
    p += 12;                         // bank3 4
    *p = 101;
    p += 1;                          // bank3 5
    *p = 102;
    print(data[12]);
    print(data[13]);

    p -= 1;                          // back to bank3 4
    print(*p);
    p -= 12;                         // back to bank2 4
    *p = 7;
    print(data[0]);

    slot = p;                        // serialize where the pointer landed
    *slot = 9;
    print(data[0]);
    print(*slot);

    printflush(message1);
    stop();
}
