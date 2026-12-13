/* MESSAGE: Invalid type specifier 'long long long' */
/* C allows at most two `long`s in one specifier. */
void main() {
    long long long x = 0;
    print(x);
}
