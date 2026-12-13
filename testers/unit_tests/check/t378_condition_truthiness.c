/*
Any one-word value may be tested for truth. `!` produces a bool, so
`if (!v)` is no longer reported as an int condition.  Ordinary two-word
pointers and fixed-size arrays still need an explicit null/length test.

EXPECT: 1 1 1 1 1 1 1 1
WARN-NOT: should be of type 'bool'
WARN: spans two words
*/
auto device message1;

void main() {
    bool b = false;
    int i = 0;
    float f = 0.5;
    char c = 'a';
    int x = 7;
    int *p = &x;
    int *q = null;
    int a[3] = {1, 2, 3};

    if (!b) print(1);           // !bool
    if (!i) print(1);           // !int
    if (f) print(1);            // float
    if (c) print(1);            // char
    if (b) print(0); else print(1);
    if (i) print(0); else print(1);
    while (!b) { print(1); b = true; }
    b = false;
    for (; !b; ) { print(1); b = true; }
    if (!q) { }                 // !pointer is a bool condition
    if (p) { }                  // two-word pointer: warning only
    if (a) { }                  // fixed-size array: warning only

    printflush(message1);
    stop();
}
