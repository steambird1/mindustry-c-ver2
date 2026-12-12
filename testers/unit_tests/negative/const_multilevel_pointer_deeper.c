/* MESSAGE: Cannot initialize 'const int\* const \*' with 'int\*\*' */
/* Even a const intermediate pointer does not make a deeper const safe in C. */
void main() {
	int **pp;
	const int * const *q = pp;
}
