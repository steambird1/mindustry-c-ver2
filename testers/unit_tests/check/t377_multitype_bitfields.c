/* EXPECT: 7 -1 -1 1 6 */
/*
Bitfields declared with a multi-word type specifier. The parser folds the
words onto one name, so the sign word is carried on the specifier instead:

- `unsigned long a : 3` is unsigned: -1 is masked to 7.
- `signed int b : 3` and `signed char c : 3` sign-extend: -1 reads back -1.
  (`signed char` folds to `char` so a char array stays a string, but the
  bitfield still remembers the word.)
- `bool d : 1` holds 0/1, as `_Bool` does; 5 is masked to 1.
- plain `int e : 3` stays unsigned, the documented choice of this dialect.
*/
auto device message1;

struct F {
	unsigned long a : 3;
	signed int b : 3;
	signed char c : 3;
	bool d : 1;
	int e : 3;
};

void main() {
	struct F f;
	f.a = -1;
	f.b = -1;
	f.c = -1;
	f.d = 5;
	f.e = 6;
	print(f.a);
	print(f.b);
	print(f.c);
	print(f.d);
	print(f.e);
	printflush(message1);
	stop();
}
