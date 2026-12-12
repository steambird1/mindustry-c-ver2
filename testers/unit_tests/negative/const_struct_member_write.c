/* MESSAGE: Cannot assign to const variable */
/* A member of a const struct/union object is const too. */
struct S { int a; };

void main() {
	const struct S s = {1};
	s.a = 5;
	print(s.a);
}
