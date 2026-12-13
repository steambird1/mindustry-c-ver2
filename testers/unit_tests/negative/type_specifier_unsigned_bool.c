/* MESSAGE: Invalid type specifier 'unsigned bool' */
/* `bool` is a complete type on its own; it takes no signedness or size word. */
void main() {
    unsigned bool x = 0;
    print(x);
}
