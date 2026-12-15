/*
A member array inherits the constness of its enclosing object. Binding,
slicing, passing to a writable parameter, writing elements through veccpy and
aliasing through vecalias must all refuse with a semantic diagnostic rather
than emitting a writable handle over read-only storage.
*/
/* MESSAGE: Cannot bind 'b' to a read-only member array */
/* MESSAGE: Cannot bind a slice of a read-only array to 'c' */
/* MESSAGE: Cannot pass read-only 'row' to writable parameter 's' */
/* MESSAGE: Cannot veccpy into 'row': it is read-only */
/* MESSAGE: Cannot vecalias a read-only array into 'v' */
/* NOT-MESSAGE: Internal */
struct Inner { int row[3]; int tag; };

void fill(int s[]) { s[0] = 1; }

void main() {
    const struct Inner o = {{1, 2, 3}, 0};
    int b[] = o.row;
    int c[] = slice(o.row, 0, 2);
    fill(o.row);
    int d[3];
    veccpy(o.row, d);
    int v[];
    vecalias(&v, o.row);
    stop();
}
