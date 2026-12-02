/* An encoded array is read with the v150 string instructions (`read "<table>"
   index`), so the layout itself is not available below v150. The message
   names the layouts that need no string access. */
/* VERSION: 149 */
/* MESSAGE: array\("encoded"\) requires v150 or higher */
const int table[4] = array("encoded", {1, 2, 3, 4});

void main() {
    print(table[0]);
}
