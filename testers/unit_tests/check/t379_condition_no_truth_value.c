/*
Aggregates have no truth value.  The condition check reports that instead of
silently turning the whole struct into a boolean.

WARN: has no truth value
*/
struct S { int x; };

void main() {
    struct S s;
    s.x = 1;
    if (s) { }
    stop();
}
