/* MESSAGE: Cannot apply '\+' to 'q': a struct name pointer carries member names, not an address */
/*
Must fail: a name-packet pointer is a set of member names, so stepping it has
no address to move.
*/
struct P { int x; int y; };

void main() {
    struct P p;
    struct P *byname q = &p;
    q = q + 1;
    print(q->x);
}
