/* EXPECT: 3 40 60 2 20 30 77 40 50 3 77 50 3 40 */
/*
Lookup tables are element sequences in every dimension. A constant table has
no storage to expose as a pointer, so a row (`grid[1]`) or a slice of one is
described by its flat element offset plus the lookup backing's helper:
`int row[] = grid[1]` binds a runtime handle, and `slice(grid[0], 1, 3)`
reslices the row before packing.
*/
#pragma noinline
auto device message1;

int grid[2][3] = array("embedded_lookup_item", {{10, 20, 30}, {40, 50, 60}});

void show(int s[]) {
    print(lenof(s));
    print(s[0]);
}

void main() {
    int row[] = grid[1];
    print(lenof(row));
    print(row[0]);
    print(row[2]);

    int r2[] = slice(grid[0], 1, 3);
    print(lenof(r2));
    print(r2[0]);
    print(r2[1]);
    r2[1] = 77;
    print(grid[0][2]);

    int col[] = slice(grid[1], 0, 2);
    print(col[0]);
    print(col[1]);

    int part[] = slice(grid, 2, 5);
    print(lenof(part));
    print(part[0]);
    print(part[2]);

    show(row);

    printflush(message1);
    stop();
}
