/* MESSAGE: Cannot assign to const variable */
/*
A pointer to const struct data makes every member read-only: scalar members,
pointer members themselves, array elements and nested members.
*/
struct Inner { int a; };
struct S { int a; int *p; int arr[2]; struct Inner in; };

void main() {
	int x = 1;
	struct S s = {1, &x, {2, 3}, {4}};
	const struct S *p = &s;
	p->a = 5;
	p->p = &x;
	p->arr[0] = 5;
	p->in.a = 5;
}
