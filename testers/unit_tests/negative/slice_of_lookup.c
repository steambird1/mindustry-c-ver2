/* `lookup` is NOT a positional sequence: its subscript is a CONTENT id, and
   the cell behind it is named by the content table rather than being the i-th
   stored element. A range therefore has no element meaning, so it stays
   refused -- unlike `encoded`, whose element `i` really is the i-th value. */
/* MESSAGE: Cannot slice 'items': it is a lookup table, indexed by content rather than by position */
const int items[4] = array("embedded_lookup_item",
    {@copper, @lead, @graphite, @silicon});

void main() {
    const int part[] = slice(items, 1, 3);
    print(part[0]);
}
