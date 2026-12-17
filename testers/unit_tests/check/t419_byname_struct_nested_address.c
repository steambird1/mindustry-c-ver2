/*
A nested register struct pointed at by `&o` expands into one name per scalar
leaf: `o.i.x`, `o.i.y`, `o.z`.
*/
/* EXPECT: 5 0 7 5 7 */
/* EMIT: set [^ ]+fill_outer:o:0\.i\.x "g:\.f:main\..*\.o\.i\.x" */
/* EMIT: set [^ ]+fill_outer:o:0\.z "g:\.f:main\..*\.o\.z" */
/* EMIT-NOT: getlink [^ ]*_block */
struct Inner {
    int x;
    int y;
};
struct Outer {
    struct Inner i;
    int z;
};

void fill_outer(struct Outer *byname o) {
    o->i.x = 5;
    o->z = 7;
}

auto device message1;

void main() {
    struct Outer o;
    o.i.x = 0;
    o.i.y = 0;
    o.z = 0;
    fill_outer(&o);
    print(o.i.x);
    print(o.i.y);
    print(o.z);
    print(o.i.x);
    print(o.z);
    printflush(message1);
    stop();
}
