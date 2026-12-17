/* MESSAGE: Cannot subscript 'q': a struct name pointer carries member names, not an address */
/*
Must fail: `q[1]` needs an address to step through, while a name packet only
holds the names of one struct's member registers.
*/
struct P { int x; int y; };

void main() {
    struct P p;
    struct P *byname q = &p;
    print(q[1].x);
}
