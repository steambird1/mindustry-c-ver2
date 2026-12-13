/* MESSAGE: A bool bitfield is limited to 1 bit */
/* `_Bool` is one bit wide, so C rejects a wider bool bitfield. */
struct F {
    bool a : 2;
};
void main() {
    struct F f;
    f.a = 1;
    print(f.a);
}
