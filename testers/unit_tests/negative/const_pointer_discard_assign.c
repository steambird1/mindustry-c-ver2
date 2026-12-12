/* MESSAGE: Cannot assign 'const int\*' to 'int\*' */
/* An assignment is the same conversion as initialisation. */
void main() {
	int x = 1;
	const int *p = &x;
	int *q;
	q = p;
	print(*q);
}
