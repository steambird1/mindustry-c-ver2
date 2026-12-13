/* MESSAGE: Invalid type specifier 'long float' */
/* `float` cannot take a size word; only `long double` exists. */
void main() {
    long float x = 0.5;
    print(x);
}
