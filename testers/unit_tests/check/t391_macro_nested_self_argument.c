/*
A macro name that appears inside its own ARGUMENT must still expand.

C prescans an argument with the macro still enabled; only the replacement list
is rescanned with that macro disabled, to stop self-recursion. The lexer used
to delete the macro before the argument prescan as well, so `D(D(3))` left a
literal `D` behind:

    #define F(x) x-2
    #define D(x) x*F(x)
    D(D(3))  ->  D(3)*D(3)-2

The semantic pass then reported `Undeclared identifier 'D'` and crashed reading
`.myType()` from the failed lookup.

The bodies have no parentheses, so this is plain text substitution:
    D(3)     = 3*3-2               = 7
    D(D(3))  = 3*3-2*3*3-2-2       = -13
*/
/* EXPECT: 7 -13 */
#define F(x) x-2
#define D(x) x*F(x)

#include <stdio.h>

auto device message1;

void main() {
	print(D(3));
	print(D(D(3)));
	printflush(message1);
}
