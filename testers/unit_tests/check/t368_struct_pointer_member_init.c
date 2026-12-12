/*
A pointer MEMBER is two cells (`_block` / `_pos`) whether the struct lives in
registers or in memory. Aggregate initialization used to store only one word
into a register struct's pointer member, and `#pragma optimize(pointer)` could
store a name into a normal memory-pointer member. Both left the pointer at 0.
*/
/* EXPECT: 7 5 9 9 11 9 13 15 15 17 */
auto device message1;

struct Inner { int a; };
struct S { int a; int *p; int arr[2]; struct Inner in; };
struct R { int a; int *p; };
struct N { int a; int *byname p; };

void main() {
	int x = 5;
	int y = 15;

	/* Register struct: pointer member in an aggregate initializer. */
	struct R r = {7, &x};
	print(r.a);
	print(*r.p);
	*r.p = 9;
	print(x);

	/* Register struct: pointer member assigned after the declaration. */
	struct R r2 = {1, &x};
	r2.p = &x;
	print(*r2.p);

	/* Memory struct: same initializer, with a real address for the member. */
	struct S m = {11, &x, {1, 2}, {3}};
	print(m.a);
	print(*m.p);
	m.p = &x;
	*m.p = 13;
	print(x);

	/* A `byname` member still travels as one name register. */
	struct N n = {15, byname(&y)};
	print(n.a);
	print(*n.p);
	*n.p = 17;
	print(y);

	printflush(message1);
	stop();
}
