/*
A mixed-address-space `memcpy`: the source is shared, the destination is
private, and BOTH arrays straddle their own block boundary. The shared half
follows the stable-id chain; the private half follows the ordinary link chain.
Neither may borrow the other's chain.
*/
/* EXPECT: 10 11 12 13 14 15 16 17 18 19 20 21 22 */
/* EMIT: ___memcpySharedFar */
// MEMORY: bank1=16:private, bank1b=16:private, bank2=16:shared:1, bank3=16:shared:2
auto device message1;

shared int a[16];                    // bank2 4..15, bank3 4..7
int out[13];                         // bank1 4..15, bank1b 4

void main() {
    int i;
    for (i = 0; i < 13; i++) a[i] = i + 10;
    memcpy(out, a, 13);

    for (i = 0; i < 13; i++) {
        print(out[i]);
    }
    printflush(message1);
    stop();
}
