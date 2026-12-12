/* MESSAGE: Return type mismatch: expected 'int\*', but got 'const int\*' */
int *take() {
	int x = 1;
	const int *p = &x;
	return p;
}

void main() {
	print(*take());
}
