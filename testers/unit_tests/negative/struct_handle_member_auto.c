/* MESSAGE: 'data' is an 'auto' array handle member */
/*
`auto` on a struct member asks for a representation chosen per instance. A
handle member is already exactly one representation (a packed cell), so the
two cannot be combined.
*/
struct S {
    auto int data[];
    int n;
};

void main() {
    struct S s;
    s.n = 1;
}
