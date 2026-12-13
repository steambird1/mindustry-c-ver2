/*
Multi-word type specifiers. `unsigned int`, `unsigned long`, `long long`,
`signed char`, `long double`, `unsigned long long int` ... all fold onto the
one-cell basic types, and the words are accepted in any order (C allows
`int unsigned` just as well as `unsigned int`).

Struct members, parameters and casts take the same spellings.
*/
/* EXPECT: 3 4 5 -2 200 1.5 7 8 9 -10 11 12 13 1 14 15 -1 3 3 1 */
auto device message1;

unsigned int a = 3;
unsigned long b = 4;
long long c = 5;
signed char d = -2;
unsigned char e = 200;
long double f = 1.5;
short int g = 7;
unsigned long long int h = 8;
long int i = 9;
signed long j = -10;
unsigned short k = 11;
int long l = 12;
int unsigned m = 13;
bool n = true;

struct S {
	unsigned int x;
	long long y;
	signed char z;
};

struct S s = {14, 15, -1};

unsigned int add(unsigned int p, unsigned long q) {
	return p + q;
}

void main() {
	print(a);
	print(b);
	print(c);
	print(d);
	print(e);
	print(f);
	print(g);
	print(h);
	print(i);
	print(j);
	print(k);
	print(l);
	print(m);
	print(n);
	print(s.x);
	print(s.y);
	print(s.z);
	print(add(1, 2));
	print((unsigned int)3.9);
	print(sizeof(unsigned long long));
	printflush(message1);
	stop();
}
