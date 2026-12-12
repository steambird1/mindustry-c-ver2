/* MESSAGE: Cannot initialize 'const int\*\*' with 'int\*\*' */
/*
C only allows adding const at the first pointed-to level. Adding it one level
deeper would let a const pointer be stored through the outer pointer.
*/
void main() {
	int **pp;
	const int **q = pp;
}
