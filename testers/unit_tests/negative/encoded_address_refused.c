/* A constant table has no address: the elements are the base-57
   representation, not cells. `&table[i]` is refused (and the diagnostic
   points at `slice`, which IS the view form). */
/* MESSAGE: Cannot take the address of 'table\[...\]': it is an encoded constant table */
const int table[4] = array("encoded", {1, 2, 3, 4});

void main() {
    const int *p = &table[1];
    print(p[0]);
}
