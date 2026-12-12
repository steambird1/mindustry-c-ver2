/* MESSAGE: Argument 1 of 'take' expects 'int\*', but got 'const int\*' */
void take(int *p) {
	print(*p);
}

void main() {
	int x = 1;
	const int *p = &x;
	take(p);
}
