/* EXPECT: 4|51|46|49|52|0|5|45|49|50|0|3|49 */
// BACKEND: accurate
// NO-MEMORY
// MIN-VERSION: 140
// SIZE-MAX: 650
#include "format.h"
auto device message1;

void main() {
    char buf[32] = array("embedded_divided", noinit);
    int n = fmt_to_chars(buf, 32, 3.14159, 2);
    print(n);
    print("|");
    print((int)buf[0]);
    print("|");
    print((int)buf[1]);
    print("|");
    print((int)buf[2]);
    print("|");
    print((int)buf[3]);
    print("|");
    print((int)buf[4]);
    print("|");

    int truncated = fmt_to_chars(buf, 4, -12.5, 1);
    print(truncated);
    print("|");
    print((int)buf[0]);
    print("|");
    print((int)buf[1]);
    print("|");
    print((int)buf[2]);
    print("|");
    print((int)buf[3]);
    print("|");

    int int_len = fmt_int_to_chars(buf, 32, -42);
    print(int_len);
    print("|");
    int_len = fmt_int_to_chars(buf, 32, 123);
    print((int)buf[0]);
    printflush(message1);
    stop();
}
