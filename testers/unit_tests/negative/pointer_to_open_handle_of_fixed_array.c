/* MESSAGE: a fixed array lives in memory and has a block/offset address */
/*
`int (*p)[]` points at a HANDLE cell -- one named register holding a packed
handle. A fixed array (`int m[3]`) is storage in memory with a block/offset
address, which is a different pointer type: `int (*p)[3]`. Using the open
spelling for it used to compile and then store the wrong thing.
*/
void main() {
    int m[3];
    int (*p)[] = &m;
    (void)p;
}
