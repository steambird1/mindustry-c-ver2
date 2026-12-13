/* MESSAGE: Invalid type specifier 'signed unsigned' */
/* A type is either signed or unsigned, never both. */
void main() {
    signed unsigned x = 0;
    print(x);
}
