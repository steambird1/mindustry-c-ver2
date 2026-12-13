/*
`&`, `|` and `^` accept `bool` operands and keep a `bool` result. Unlike
`&&` / `||` they evaluate BOTH sides, which is the point: this is the
non-short-circuit spelling when both operands must run.

C promotes `bool` to `int` for these operators; this dialect keeps the
result `bool` instead (the same way `char | char` stays `char`), so
`bool x = a & b;` needs no extra normalisation.

EXPECT: 0 1 1 0 2 1 4 0
*/
auto device message1;

int calls = 0;
bool yes() { calls = calls + 1; return true; }
bool no()  { calls = calls + 1; return false; }

void main() {
    bool t = @tick >= 0;    // runtime true
    bool f = @tick < 0;     // runtime false

    print(t & f);           // 0
    print(t | f);           // 1
    print(t ^ f);           // 1
    print(t ^ t);           // 0

    bool a = no() | yes();
    print(calls);           // 2: `|` evaluated both calls
    print(a);               // 1

    bool b = no() & yes();
    print(calls);           // 4: `&` evaluated both calls
    print(b);               // 0

    printflush(message1);
    stop();
}
