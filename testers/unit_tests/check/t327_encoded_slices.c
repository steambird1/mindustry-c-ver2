/*
An `encoded` array is a POSITIONAL constant table: element `i` is the i-th
value. A slice only needs a readable index -> element description and a
length, both of which the table has, so `slice()` is a read-only view over
it even though the table has no storage to write.

The view is read-only by construction (the helper has no `set` entry point),
so it must be declared `const` -- the negative suite pins that refusal, along
with writes and `veccpy` into the table itself.

`EMIT` checks that the view reuses the table's `select` helper: a slice does
not build a helper of its own.
*/
/* EXPECT: 12 2 13 3 13 1 12 2 */
/* EMIT: select __arrret equal __arridx */
auto device message1;

const int table[6] = array("encoded", {11, 12, 13, 14, 15, 16});

#pragma noinline
int pick(int i) {
    return i;
}

void show(const int s[]) {
    print(s[0]);
    print(lenof(s));
}

void main() {
    /* A static [1, 3) range. */
    const int part[] = slice(table, 1, 3);
    print(part[0]);
    print(lenof(part));

    /* A run-time start: the offset rides in the packed handle. */
    const int run[] = slice(table, pick(2), 5);
    print(run[0]);
    print(lenof(run));

    /* A slice of a slice composes the two offsets. */
    const int tail[] = slice(part, 1);
    print(tail[0]);
    print(lenof(tail));

    /* A read-only handle reaches a read-only parameter. */
    show(part);

    printflush(message1);
    stop();
}
