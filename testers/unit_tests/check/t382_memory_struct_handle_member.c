/* EXPECT: 3 4 6 2 */
/*
The same handle member reached through a struct that LIVES IN MEMORY, plus a
multidimensional member type (`int grid[][3]`).

Taking the address of the struct forces its memory variant, so `pm->grid` is
a cell in memory: reading it is one `read` of the packed handle, and binding
it is one `write`. The member's outer dimension is open, so it is a handle;
the remaining `[3]` is the row shape used to flatten `grid[i][j]` to one
element index -- a handle always indexes the INNERMOST element sequence.

`sizeof(m)` is 2: one cell for the handle and one for `rows`.
*/
typedef struct {
    int grid[][3];
    int rows;
} Matrix;

auto device message1;

void bind(Matrix *m, int src[][3]) {
    m->grid = src;
    m->rows = 2;
}

void main() {
    int src[2][3];
    src[0][0] = 1;
    src[0][1] = 2;
    src[0][2] = 3;
    src[1][0] = 4;
    src[1][1] = 5;
    src[1][2] = 6;

    Matrix m;
    Matrix *pm = &m;
    bind(pm, src);

    print(pm->grid[0][2]);
    print(pm->grid[1][0]);
    print(lenof(pm->grid));
    print(sizeof(m));

    printflush(message1);
    stop();
}
