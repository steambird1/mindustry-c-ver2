/* MESSAGE: Cannot initialize 'int\*' with 'const int\*' */
/*
A pointer to const data cannot initialise a pointer that may write through
it. Adding const is fine; dropping it is not.
*/
void main() {
	int x = 1;
	const int *p = &x;
	int *q = p;
	print(*q);
}
