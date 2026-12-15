/*
A larger divided struct array with many dynamic member accesses emits the
flat-slot helper once instead of duplicating an N-wide select chain at every
access site. Small arrays keep the inline path (see t240).
*/
/* EXPECT: 66 7 0 1 */
/* EMIT: op add ___arrget_g__a @counter 1 */
/* EMIT: op and __arrleaf __arridx 1 */
auto device message1;
volatile int vi;

struct P { int x; int y; };
struct P a[14] = array("embedded_divided", {
    {0, 1}, {2, 3}, {4, 5}, {6, 7}, {8, 9}, {10, 11}, {12, 13},
    {14, 15}, {16, 17}, {18, 19}, {20, 21}, {22, 23}, {24, 25}, {26, 27}
});

void main() {
    int i = vi;
    int s = 0;
    s += a[i].x; s += a[i].y;
    s += a[i + 1].x; s += a[i + 1].y;
    s += a[i + 2].x; s += a[i + 2].y;
    s += a[i + 3].x; s += a[i + 3].y;
    s += a[i + 4].x; s += a[i + 4].y;
    s += a[i + 5].x; s += a[i + 5].y;
    print(s);
    print(a[i + 3].y);
    a[i + 1] = a[i];
    print(a[i + 1].x);
    print(a[i + 1].y);
    printflush(message1);
    stop();
}
