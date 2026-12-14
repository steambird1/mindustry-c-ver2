/**
 * Command-line compiler regression.
 *
 * Usage (from `testers/unit_tests`):  node ../tools/cli.mjs
 *
 * This runner checks the CLI's own facts -- argument wiring, exit codes,
 * output files and the JSON schema -- not the compiler. It therefore reuses
 * existing `.c` files and compares the CLI's stdout with a direct
 * `Compiler.compile()` call when the exact code matters.
 *
 * Why spawn a child process instead of importing `main()`: the CLI is the
 * thing under test, and its contract includes stdout/stderr separation and
 * process exit codes. Importing it would test neither.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Compiler } from '../../mindc.js';

const here = import.meta.dirname ?? '.';
const ROOT = path.resolve(here, '..', '..');
const UNIT = path.join(ROOT, 'testers', 'unit_tests');
const CLI = path.join(ROOT, 'mindc-cli.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mindc-cli-'));
let passed = 0;
let failed = 0;

/**
 * @param {string} name
 * @param {boolean} condition
 * @param {string} [detail]
 */
function check(name, condition, detail = '') {
	if (condition) {
		passed++;
		console.log(`ok   ${name}`);
		return;
	}
	failed++;
	console.log(`FAIL ${name}`);
	if (detail) console.log(detail.replace(/^/gm, '     '));
}

/**
 * @param {string[]} args
 * @param {object} [options]
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function run(args, options = {}) {
	return spawnSync(process.execPath, [CLI, ...args], {
		cwd: UNIT,
		encoding: 'utf8',
		timeout: 120_000,
		...options
	});
}

/**
 * The CLI's single-file stdout must be byte-identical to what the browser
 * gets from `Compiler.compile()`.
 *
 * @param {string} source
 * @returns {Promise<string>}
 */
async function compileDirect(source) {
	const saved = {
		log: console.log, debug: console.debug, info: console.info, warn: console.warn
	};
	console.log = console.debug = console.info = console.warn = () => {};
	try {
		const result = await new Compiler(source, [], null).compile();
		if (!result.success) {
			throw new Error((result.errors ?? []).map(error => error.message ?? error).join(' | '));
		}
		return result.code;
	} finally {
		Object.assign(console, saved);
	}
}

/**
 * @param {ReturnType<typeof run>} result
 * @returns {any}
 */
function parseJson(result) {
	try {
		return JSON.parse(result.stdout);
	} catch (error) {
		return null;
	}
}

function tempDir(name) {
	const dir = path.join(tmp, name);
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

try {
	/* --- help / version ------------------------------------------------- */
	const help = run(['--help']);
	check('--help exits 0', help.status === 0, help.stderr);
	check('--help prints usage', /^usage:/m.test(help.stdout));

	const version = run(['--version']);
	check('--version exits 0', version.status === 0, version.stderr);
	check('--version names the compiler and node',
		/mindc/.test(version.stdout) && /node v/.test(version.stdout));

	/* --- single file ---------------------------------------------------- */
	const sourcePath = path.join(UNIT, 'check', 't01_arith.c');
	const source = fs.readFileSync(sourcePath, 'utf8');
	const expected = await compileDirect(source);

	const single = run(['check/t01_arith.c']);
	check('single input: exit 0', single.status === 0, single.stderr);
	check('single input: stdout is the generated code', single.stdout === expected,
		`stdout ${single.stdout.length} bytes, expected ${expected.length}`);

	const singleStderr = run(['check/t01_arith.c']).stderr;
	check('single input: stderr stays empty on success', singleStderr === '', singleStderr);

	const outFile = path.join(tempDir('single'), 't01.mlog');
	const singleOut = run(['check/t01_arith.c', '-o', outFile]);
	check('single input -o: exit 0', singleOut.status === 0, singleOut.stderr);
	check('single input -o: writes the same code as stdout',
		fs.existsSync(outFile) && fs.readFileSync(outFile, 'utf8') === expected);
	check('single input -o: stdout stays empty', singleOut.stdout === '', singleOut.stdout);

	const stdin = run(['-'], { input: source });
	check('stdin input: exit 0', stdin.status === 0, stdin.stderr);
	check('stdin input: code matches the file compile', stdin.stdout === expected);

	/* --- diagnostics ----------------------------------------------------- */
	const badPath = 'negative/array_subscript_out_of_bounds.c';
	const bad = run([badPath]);
	check('compile error: exit 1', bad.status === 1, `exit ${bad.status}`);
	check('compile error: stdout empty', bad.stdout === '');
	check('compile error: file:line:col diagnostic',
		/array_subscript_out_of_bounds\.c:\d+:\d+: error\[E_SEMANTIC\]/.test(bad.stderr), bad.stderr);
	check('compile error: prints the source line and caret',
		/print\(r\[3\]\)/.test(bad.stderr) && /\^/.test(bad.stderr), bad.stderr);

	/* --- JSON ------------------------------------------------------------ */
	const jsonRun = run(['--json', 'check/t01_arith.c']);
	const json = parseJson(jsonRun);
	check('--json: exit 0 and parses', jsonRun.status === 0 && json !== null, jsonRun.stderr);
	check('--json: success and one program',
		json?.success === true && json?.programs?.length === 1);
	check('--json: code matches the direct compile', json?.programs?.[0]?.code === expected);
	check('--json: reports stats', json?.programs?.[0]?.stats?.lines > 0);

	const badJsonRun = run(['--json', badPath]);
	const badJson = parseJson(badJsonRun);
	check('--json error: exit 1', badJsonRun.status === 1);
	check('--json error: serializes diagnostics',
		badJson?.success === false && badJson?.programs?.[0]?.errors?.length > 0
		&& badJson.programs[0].errors[0].message.length > 0);

	/* --- includes and extensions ----------------------------------------- */
	const include = run(['hdr/mr2.c']);
	check('#include <header>: exit 0', include.status === 0, include.stderr);
	check('#include <header>: emits code', include.stdout.length > 0);

	const extension = run(['exttests/ex1.c']);
	check('#include "*.js": exit 0', extension.status === 0, extension.stderr);
	check('#include "*.js": emits code', extension.stdout.length > 0);

	/* --- memory ----------------------------------------------------------- */
	const nomem = run(['mem/v1.c']);
	check('no -m: a memory-hungry program is rejected', nomem.status === 1,
		`exit ${nomem.status}`);
	check('no -m: says it needs a memory block', /memory/i.test(nomem.stderr), nomem.stderr);

	const withMemory = run(['-m', 'cell1=64', 'mem/v1.c']);
	check('-m cell1=64: exit 0', withMemory.status === 0, withMemory.stderr);

	const badMemory = run(['-m', 'cell1=sixty', 'check/t01_arith.c']);
	check('invalid -m: usage error exit 2', badMemory.status === 2, badMemory.stderr);

	/* --- target / legacy char / -I --------------------------------------- */
	const targetSource = '#if __MINDC_TARGET_VERSION__ < 150\n'
		+ 'void main() { print(1); }\n'
		+ '#else\nvoid main() { int x = ; }\n#endif\n';
	const target148 = run(['-t', '148', '-'], { input: targetSource });
	const target154 = run(['-t', '154.3', '-'], { input: targetSource });
	check('--target: 148 selects the 148 branch', target148.status === 0, target148.stderr);
	check('--target: 154.3 selects the other branch and fails',
		target154.status === 1, `exit ${target154.status}\n${target154.stderr}`);

	const legacySource = 'void main() { char c = "hi"; print(c[0]); }\n';
	const legacyOff = run(['-'], { input: legacySource });
	const legacyOn = run(['--legacy-char-string', '-'], { input: legacySource });
	check('--legacy-char-string: off rejects char = string_t', legacyOff.status === 1,
		`exit ${legacyOff.status}`);
	check('--legacy-char-string: on accepts it', legacyOn.status === 0, legacyOn.stderr);

	const includeDir = tempDir('include');
	fs.writeFileSync(path.join(includeDir, 'local.h'), 'int helper() { return 7; }\n', 'utf8');
	const includeSource = '#include "local.h"\nvoid main() { print(helper()); }\n';
	const includeWithFlag = run(['-I', includeDir, '-'], { input: includeSource });
	const includeWithoutFlag = run(['-'], { input: includeSource });
	check('-I: finds a header in the extra directory', includeWithFlag.status === 0,
		includeWithFlag.stderr);
	check('-I: the same header is missing without the flag', includeWithoutFlag.status === 1,
		`exit ${includeWithoutFlag.status}`);

	/* --- --check ---------------------------------------------------------- */
	const checkDir = tempDir('check-only');
	const checkOnly = run(['check/t01_arith.c', '--check', '--out-dir', checkDir]);
	check('--check: exit 0', checkOnly.status === 0, checkOnly.stderr);
	check('--check: writes nothing and prints nothing',
		fs.readdirSync(checkDir).length === 0 && checkOnly.stdout === '');

	/* --- multiple programs ------------------------------------------------ */
	const l01Memory = [
		'--memory-for', 'layout/l01_match.c=bank1=32:private,bank2=32:shared:1',
		'--memory-for', 'layout/peers/l01.peer.c=bank1=32:private,bank2=32:shared:1'
	];
	const matchDir = tempDir('layout-match');
	const match = run([
		'layout/l01_match.c', 'layout/peers/l01.peer.c',
		...l01Memory, '--out-dir', matchDir, '--check-layout'
	]);
	check('multi: matching layout exits 0', match.status === 0, match.stderr);
	check('multi: writes one .mlog per program',
		fs.existsSync(path.join(matchDir, 'l01_match.mlog'))
		&& fs.existsSync(path.join(matchDir, 'l01.peer.mlog')));
	check('multi: reports the shared layout hash', /shared layout matches/.test(match.stderr), match.stderr);

	const mismatchDir = tempDir('layout-mismatch');
	const mismatch = run([
		'layout/l02_object_order.c', 'layout/peers/l02.peer.c',
		'-m', 'bank1=32:private', '-m', 'bank2=32:shared:1',
		'--out-dir', mismatchDir, '--check-layout'
	]);
	check('multi: mismatching layout exits 4', mismatch.status === 4, `exit ${mismatch.status}`);
	check('multi: mismatch names the moved object',
		/object 'first' offset/.test(mismatch.stderr), mismatch.stderr);
	check('multi: mismatch still writes both programs',
		fs.existsSync(path.join(mismatchDir, 'l02_object_order.mlog'))
		&& fs.existsSync(path.join(mismatchDir, 'l02.peer.mlog')));

	const keepGoingDir = tempDir('keep-going');
	const keepGoing = run([
		'check/t01_arith.c', badPath, '--out-dir', keepGoingDir
	]);
	check('multi: one broken program exits 1', keepGoing.status === 1, `exit ${keepGoing.status}`);
	check('multi: the good program is still written',
		fs.existsSync(path.join(keepGoingDir, 't01_arith.mlog')));

	const collisionDir = tempDir('collision');
	const collision = run(['check/memsp2.c', 't/memsp2.c', '--out-dir', collisionDir]);
	check('multi: duplicate output names exit 2', collision.status === 2, `exit ${collision.status}`);
	check('multi: duplicate output names are explained',
		/would both write/.test(collision.stderr), collision.stderr);

	const outputMulti = run(['check/t01_arith.c', badPath, '-o', path.join(tmp, 'one.mlog')]);
	check('multi: -o with a file is rejected', outputMulti.status === 2, outputMulti.stderr);

	const unknownMemoryFor = run([
		'check/t01_arith.c', '--memory-for', 'other.c=cell1=64'
	]);
	check('--memory-for names an input', unknownMemoryFor.status === 2, unknownMemoryFor.stderr);

	const multiJsonRun = run([
		'layout/l01_match.c', 'layout/peers/l01.peer.c',
		...l01Memory, '--out-dir', tempDir('layout-json'), '--check-layout', '--json'
	]);
	const multiJson = parseJson(multiJsonRun);
	check('multi --json: parses', multiJsonRun.status === 0 && multiJson !== null, multiJsonRun.stderr);
	check('multi --json: two programs and a layout check',
		multiJson?.programs?.length === 2 && multiJson?.layoutCheck?.ok === true);

	const pragmaRun = run([
		'layout/l01_match.c', '-m', 'bank1=32:private', '-m', 'bank2=32:shared:1',
		'--print-layout-pragma', '--json'
	]);
	const pragmaJson = parseJson(pragmaRun);
	check('--print-layout-pragma: reports the pragma',
		/#pragma shared_layout\("[0-9a-f]+"\)/.test(pragmaJson?.programs?.[0]?.layoutPragma ?? ''),
		pragmaRun.stderr);
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
