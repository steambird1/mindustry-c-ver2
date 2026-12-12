/* MESSAGE: Argument 1 of 'memcpy' expects 'void\*', but got 'const int\*' */
/* memcpy writes through its first argument; a const source is fine. */
void main() {
	int src[2] = {1, 2};
	const int *readonly = src;
	int dst[2];
	memcpy(readonly, dst, 2);
}
