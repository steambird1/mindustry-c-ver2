/*
`const` on the pointee is part of the pointer type, not a property of the
value being copied. A writable pointer may become a read-only one, but not
the other way round. The same rule applies through function parameters,
return values and `?:`, and a `const struct` makes every member read-only.
*/
/* EXPECT: 6 6 6 6 6 7 5 2 9 1 5 3 4 65 72 1 */
auto device message1;

struct Inner { int a; };
struct S { int a; int *p; int arr[2]; struct Inner in; };

void take(const int *p) {
	print(*p);
}

const int *identity(const int *p) {
	return p;
}

const int *keepMutable(int *p) {
	return p;
}

const char *literal() {
	return "Hi";
}

void main() {
	int x = 5;
	int y = 6;
	int *mp = &y;
	const int *cp = mp;
	const int *cp2 = cp;
	take(mp);
	print(*identity(mp));
	print(*keepMutable(mp));

	/* The conditional chooses the const side, whichever branch is first. */
	const int *chosen1 = 1 ? mp : cp;
	const int *chosen2 = 1 ? cp : mp;
	print(*chosen1);
	print(*chosen2);

	struct S s = {7, &x, {1, 2}, {9}};
	const struct S *sp = &s;
	print(sp->a);
	print(*sp->p);
	print(sp->arr[1]);
	print(sp->in.a);

	const int *ap = &sp->arr[0];
	print(*ap);

	/* The pointer MEMBER is const; copying its value is still allowed. */
	int *copied = sp->p;
	print(*copied);

	int src[2] = {3, 4};
	int dst[2];
	const int *csrc = src;
	memcpy(dst, csrc, 2);
	print(dst[0]);
	print(dst[1]);

	char text[2];
	memcpy(text, "AB", 2);
	print(text[0]);

	const char *str = literal();
	print(str[0]);

	/*
	The first pointee may gain const; deeper levels must match exactly.
	Both forms below are the allowed direction.
	*/
	int *p1 = &y;
	int **pp = &p1;
	int * const *qualified = pp;
	const int *cp1 = &y;
	const int **constPp = &cp1;
	const int * const *qualifiedConst = constPp;
	print(1);

	printflush(message1);
	stop();
}
