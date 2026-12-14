/*
Calling an undeclared name is an ordinary diagnostic, not an internal error.

`visitIdentifier` reports `Undeclared identifier` and returns without giving
the callee a symbol or type. `visitFunctionCall` then looked the name up again
and called `.myType()` on the null result:

    TypeError: Cannot read properties of null (reading 'myType')

which `compile()` wrapped as a fatal error. Every call to a name that was never
declared crashed this way.
*/
/* MESSAGE: Undeclared identifier 'NoSuchFn' */
/* NOT-MESSAGE: Cannot read properties of null */
void main() {
	print(NoSuchFn(3));
}
