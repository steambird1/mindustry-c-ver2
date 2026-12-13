/*
`bool` must hold 0 or 1. Every store path normalises a non-bool source:
declaration initializer, function argument, return value, array / struct
initializer lists, and a one-bit bitfield. `||` on integers also yields
0/1 (bitwise OR would answer 3 for `1 || 2`).

EXPECT: 1 1 1 1 1 1 1 1 1 1 1 1 0 1 1 0 1 1 1 0 1 1
*/
auto device message1;

#pragma noinline
int two() { return 2; }
#pragma noinline
bool from_int(int v) { return v; }
#pragma noinline
void take_bool(bool v) { print(v); }

struct Reg { bool a; bool b; int x; };
struct Mem { int x; bool a; int y; };
struct Bits { bool bit:1; int pad; };

inline bool pick(bool v) { return v; }

void main() {
    print(two() == 2);              // 1: sanity

    bool d = 2;
    print(d);                       // 1
    print(d == true);               // 1

    bool e = 2 + 1;
    print(e);                       // 1

    bool f = @tick >= 0 ? 2 : 3;
    print(f);                       // 1

    bool g = from_int(2);
    print(g);                       // 1

    /*
    A runtime value that is deliberately neither 0 nor 1: every sink below
    must still read back 1.
    */
    int rt = @tick % 2 + 2;         // 2 or 3

    bool rtdecl = rt;
    print(rtdecl);                  // 1

    take_bool(rt);                  // 1
    print(from_int(-1));            // 1
    print(from_int(rt));            // 1
    print(pick(rt));                // 1

    struct Reg r = { rt, 0, 7 };
    print(r.a);                     // 1
    print(r.b);                     // 0

    volatile struct Mem m = { 7, rt, 9 };
    print(m.a);                     // 1

    bool arr[2] = { rt, 0 };
    print(arr[0]);                  // 1
    print(arr[1]);                  // 0

    struct Bits bits;
    bits.bit = rt;
    print(bits.bit);                // 1

    int one = @tick % 2 + 1;        // 1 (not normalised on purpose)
    int two2 = @tick % 2 + 2;       // 2
    print(one || two2);             // 1, not 3
    print(0 || two2);               // 1, not 2
    print(one && 0);                // 0

    volatile float half = 0.5;
    print(half || 0);               // 1: `or` would truncate 0.5 first

    bool h;
    h = 2;
    print(h);                       // 1

    printflush(message1);
    stop();
}
