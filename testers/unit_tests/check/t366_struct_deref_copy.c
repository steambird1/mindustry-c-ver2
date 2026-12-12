/*
A struct dereference denotes the aggregate AT that address, not the words
stored there. `*q = *p` must copy the contents of the struct, and
`(*p).m` / `(*q).m` must step to the member's offset. Both used to read
the struct's leading members and treat them as a block/offset pointer, so
the copy wrote one garbage word.
*/
/* EXPECT: 1 2 1 2 7 9 1 2 1 2 1 2 3 */
#pragma noinline
struct P { int a; int b; };
union U { int x; int y; };
struct P s1;
struct P s2;
union U u1;
union U u2;

struct P readp(struct P *p) {
	return *p;
}

auto device message1;

void main() {
	struct P *p = &s1;
	struct P *q = &s2;

	s1.a = 1;
	s1.b = 2;
	s2.a = 0;
	s2.b = 0;

	*q = *p;
	print(s2.a);
	print(s2.b);
	print((*q).a);
	print((*q).b);

	(*q).a = 7;
	(*q).b = 9;
	print(s2.a);
	print(s2.b);

	struct P s3;
	s3 = *p;
	print(s3.a);
	print(s3.b);
	print((*p).a);
	print((*p).b);

	struct P s4 = readp(p);
	print(s4.a);
	print(s4.b);

	union U *up = &u1;
	union U *uq = &u2;
	u1.x = 3;
	*uq = *up;
	print(u2.y);

	printflush(message1);
	stop();
}
