/* LINK-ORDER: reverse */
/*
A HANDLE over a shared array: `slice(a, 8, 14)` packs the helper entry points
into one register and the helper walks to element `i`. It must use the
shared stable-id chain; the ordinary walker would resolve stable id 2 with
`getlink` against THIS processor's reversed link order and land in the wrong
block. Elements a[8..12] are 18..22; a[13] was never initialized (0).
*/
/* EXPECT: 18 19 20 21 22 0 */
/* EMIT: set @counter ___sharedPointerForward */
// MEMORY: bank1=64:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int a[16];                    // bank2 4..15, bank3 4..7

void main() {
    int i;
    for (i = 0; i < 13; i++) a[i] = i + 10;
    for (i = 0; i < 6; i++) print(slice(a, 8, 14)[i]);
    printflush(message1);
    stop();
}
