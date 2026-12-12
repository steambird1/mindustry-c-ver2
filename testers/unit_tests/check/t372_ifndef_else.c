/*
`#ifndef X ... #else ... #endif` has to pick exactly one branch. The
conditional stack used to record `#ifndef` as executed when the macro WAS
defined, so a defined macro skipped both branches and an undefined one could
run both. `#ifdef` was already correct.
*/
/* EXPECT: 1 3 5 */
#ifndef NEVER_DEFINED
#define A 1
#else
#define A 2
#endif

#ifdef __MINDUSTRY__
#define B 3
#else
#define B 4
#endif

#ifndef __MINDUSTRY__
#define C 6
#else
#define C 5
#endif

auto device message1;

void main() {
    print(A);
    print(B);
    print(C);
    printflush(message1);
    stop();
}
