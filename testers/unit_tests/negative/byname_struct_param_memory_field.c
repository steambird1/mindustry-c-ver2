/* MESSAGE: Parameter 'p' is a byname pointer to 'Big', which cannot be carried as a name packet */
/*
Must fail: a struct containing an array needs memory and has no
one-register-per-member name packet.
*/
struct Big { int a[8]; int x; };

void fill(struct Big *byname p) {
    p->x = 1;
}

void main() {
    struct Big b;
    fill(&b);
}
