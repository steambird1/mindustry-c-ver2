/* EXPECT: 7 */
/*
The same serialization bug outside recursion: a `volatile` pointer lives in
memory, so `p = &g[0]` goes through the memory-pointer store.
*/
auto device message1;
int g[4];

int * volatile p;

void main() {
    p = &g[0];
    p[0] = 7;
    print(p[0]);
    printflush(message1);
    stop();
}
