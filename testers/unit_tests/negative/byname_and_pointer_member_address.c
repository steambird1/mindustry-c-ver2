/* MESSAGE: is named by 'byname' but also has its real address stored in a pointer member */
/*
The same variable cannot be reached by a register NAME and by a real
block/position at once. Before this check the code generated a pointer whose
block half was never set, and dereferencing it trapped at run time.
*/
struct N { int a; int *byname p; };
struct R { int a; int *p; };

void main() {
	int x = 5;
	struct N n = {1, byname(&x)};
	struct R r = {2, &x};
	print(*n.p);
	print(*r.p);
}
