/* MESSAGE: 'data' is an array handle and cannot be a union member */
/*
A union overlays its members on the same cells. A handle is a NAME for an
array stored elsewhere, so there is no value for the union to overlay. The
open dimension is refused when the definition is built, not when it is used.
*/
union U {
    int data[];
    int x;
};

void main() {
    union U u;
    u.x = 1;
}
