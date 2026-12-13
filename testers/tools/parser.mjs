/*
Parser recovery regression tests.

`negative.mjs` proves that a malformed program is refused and that the
diagnostic says the right thing. It cannot prove that the *rest* of the file
still produced an AST -- the compiler rejects the program either way. These
cases drive the Parser directly and require the typedef, global and both
functions to survive a broken control statement.

Run from `testers/unit_tests`:

    node ../tools/parser.mjs
*/

import assert from 'assert/strict';
import { Lexer } from '../../mindcLexer.js';
import { Parser } from '../../mindcParser.js';
import { AttributeClass } from '../../mindcBase.js';

const cases = [
	['if without a condition', 'if('],
	['if without parentheses', 'if'],
	['if without a body', 'if (1)'],
	['while without a condition', 'while('],
	['while without a body', 'while (1)'],
	['for without a header', 'for('],
	['for without a body', 'for (;;)'],
	['switch without a condition', 'switch('],
	['do without a body', 'do']
];

let failed = 0;
for (const [name, broken] of cases) {
	const source = [
		'typedef int T;',
		'int g;',
		'void f() {',
		`    ${broken}`,
		'}',
		'void h() {',
		'}'
	].join('\n');

	const lexer = new Lexer(source, {}, false, {}, {});
	await lexer.tokenize();
	const config = new AttributeClass();
	config.setAttribute('extraTypes', []);
	const result = new Parser(lexer, config).parse();

	try {
		assert.ok(result.ast, `${name}: parser returned no AST`);
		assert.equal(result.success, false, `${name}: program should still be refused`);
		assert.ok(result.errors.length > 0, `${name}: expected at least one diagnostic`);
		assert.equal(result.ast.typeDefinitions?.length ?? 0, 1,
			`${name}: the typedef was lost`);
		assert.equal(result.ast.globalDeclarations?.length ?? 0, 1,
			`${name}: the global declaration was lost`);
		assert.equal(result.ast.functions?.length ?? 0, 2,
			`${name}: a function declaration was lost`);
		console.log(`ok   ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`FAIL ${name}: ${error.message}`);
	}
}

if (failed) {
	console.log(`\n${failed} parser recovery case(s) failed`);
	process.exitCode = 1;
} else {
	console.log(`\n${cases.length} parser recovery cases passed`);
}
