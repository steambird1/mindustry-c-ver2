/* EXPECT: 0 */
/*
A pointer local that is never used still has a save slot in a recursive
function: the preservation routine writes the pair to `X.__pointer` and reads
the second word through `__pointerForward`. No body instruction touches the
pointer, so that routine was the ONLY user of the helper -- and the helper was
rendered before it, saw `calls` at 0 and was dropped. `set @counter
___pointerForward` then landed on an undefined register (0), i.e. the first
instruction of the program, and the recursion restarted forever.
*/
auto device message1;

int rec(int n) {
    int *p;                 /* declared, never used */
    if (n <= 0) return 0;
    return rec(n - 1);
}

void main() {
    print(rec(2));
    printflush(message1);
    stop();
}
