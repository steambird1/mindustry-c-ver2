/**
 * Simulator conformance self-test.
 *
 * Usage (from `testers/unit_tests`):  node ../tools/sim-selftest.mjs
 *
 * These are golden fixtures for the `accurate` simulation mode.  They do not
 * compile anything; each case is a tiny hand-written mlog program so a failure
 * points directly at one semantic rule (operation, value equality, buffer,
 * tick/time model, RNG, or legacy compatibility).
 */

import { runProgram, Processor, parseProgram, makeDevice } from './sim.mjs';
import { DeterministicRandom, noise2d } from './world.mjs';

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
	if (condition) {
		passed++;
	} else {
		failed++;
		console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ''}`);
	}
}

function approximate(a, b, eps = 1e-9) {
	return Math.abs(a - b) <= eps;
}

function accurate(code, options = {}) {
	return runProgram(code, { mode: 'accurate', ...options });
}

function legacy(code, options = {}) {
	return runProgram(code, options);
}

function linesOf(proc) {
	return proc.lines.map(line => line.text);
}

/* ------------------------------------------------------------------ *
 * 1. Operations and exact value semantics
 * ------------------------------------------------------------------ */

{
	const p = accurate(`
op div a 4 0
op div b -4 0
op div c 0 0
op idiv d -7 2
op mod e -7 2
op emod f -7 2
op idiv g 0 0
op mod h 1 0
op emod i 1 0
print a
print ","
print b
print ","
print c
print ","
print d
print ","
print e
print ","
print f
print ","
print g
print ","
print h
print ","
print i
stop`);
	check('accurate division and remainder semantics',
		p.buffer === 'Infinity,-Infinity,NaN,-4,-1,1,NaN,NaN,NaN',
		JSON.stringify(p.buffer));
}

{
	const p = accurate(`
op round a -0.5
op round b 2.5
op round c -2.5
op sign d -3
op sign e 5
op logn f 8 2
op log10 g 100
op angle h 0 1
op angleDiff i 350 10
op angleDiff j 0 190
op len k 3 4
op max l 2 9
op min m 2 9
print a
print ","
print b
print ","
print c
print ","
print d
print ","
print e
print ","
print f
print ","
print g
print ","
print h
print ","
print i
print ","
print j
print ","
print k
print ","
print l
print ","
print m
stop`);
	check('accurate math helpers',
		p.buffer === '0,3,-2,-1,1,3,2,90,20,170,5,9,2',
		JSON.stringify(p.buffer));
}

{
	const p = accurate(`
op sin a 30
op cos b 60
op tan c 45
op asin d 1
op acos e 0
op atan f 1
stop`);
	const values = [p.regs.get('a'), p.regs.get('b'), p.regs.get('c'),
		p.regs.get('d'), p.regs.get('e'), p.regs.get('f')];
	check('accurate trigonometry uses degrees',
		approximate(values[0], 0.5, 1e-12) &&
		approximate(values[1], 0.5, 1e-12) &&
		approximate(values[2], 1, 1e-12) &&
		approximate(values[3], 90, 1e-12) &&
		approximate(values[4], 90, 1e-12) &&
		approximate(values[5], 45, 1e-12),
		values.join(','));
}

{
	const p = accurate(`
op and a 6 3
op or b 8 1
op xor c 12 10
op not d 0
op shl e 1 62
op shl f 1 65
op shr g -8 1
op ushr h -1 63
op shr i -1 63
print a
print ","
print b
print ","
print c
print ","
print d
print ","
print e
print ","
print f
print ","
print g
print ","
print h
print ","
print i
stop`);
	check('accurate 64-bit bitwise operations',
		p.buffer === '2,9,6,-1,4611686018427387904,2,-4,1,-1',
		JSON.stringify(p.buffer));
}

{
	const p = accurate(`
op equal a 1.0000005 1
op equal b 1.000002 1
op notEqual c 1.0000005 1
op strictEqual d 1 1
op strictEqual e 1 "1"
op strictEqual f "abc" "abc"
op strictEqual g @copper @copper
op equal h @copper @copper
op equal i @copper @lead
op equal j "1" 1
print a
print ","
print b
print ","
print c
print ","
print d
print ","
print e
print ","
print f
print ","
print g
print ","
print h
print ","
print i
print ","
print j
stop`);
	check('accurate equality and strict equality',
		p.buffer === '1,0,0,1,0,1,1,1,0,0',
		JSON.stringify(p.buffer));
}

{
	const p = accurate(`
select a equal 1.0000005 1 10 20
select b strictEqual 1 "1" 10 20
select c equal @copper @copper 10 20
jump 6 equal 1.0000005 1
print "E"
jump 7 always 0 0
print 1
print ","
print a
print ","
print b
print ","
print c
stop`);
	check('accurate select and jump conditions',
		p.buffer === '1,10,20,10',
		JSON.stringify(p.buffer));
}

/* ------------------------------------------------------------------ *
 * 2. Text buffer and formatting
 * ------------------------------------------------------------------ */

{
	const p = accurate(`
print "x{1}y{0}z"
format 5
print "|"
format 7
print "|"
print "abc"
format 9
print "|"
print 2.000001
print ","
print 2.0001
print ","
print 2.5
print ","
print 0.3333333333333333
printflush message1
print "next"
printflush message1
stop`);
	check('print/format placeholder, numeric formatting and flush',
		linesOf(p).length === 2 &&
		linesOf(p)[0] === 'x7y5z||abc|2,2.0001,2.5,0.3333333333333333' &&
		linesOf(p)[1] === 'next' && p.buffer === '',
		JSON.stringify(linesOf(p)));
}

{
	const long = 'a'.repeat(450);
	const p = accurate(`print "${long}"
printchar 66
printflush message1
stop`);
	check('print buffer truncates at 400 characters',
		linesOf(p)[0]?.length === 400 && /^a+$/.test(linesOf(p)[0]),
		JSON.stringify(linesOf(p)[0]?.length));
}

{
	const filler = '0123456789abcdefghijklmnopqrstuvwxyz'.repeat(12);
	const p = accurate(`
print "tail{0}"
format "${filler}"
printflush message1
printchar 65.9
printchar 66
printchar @copper
printflush message1
stop`);
	check('format replacement truncates and printchar handles values',
		linesOf(p)[0]?.length === 400 &&
		linesOf(p)[1] === 'AB',
		JSON.stringify(linesOf(p).map(s => [s.length, s.slice(-5)])));
}

/* ------------------------------------------------------------------ *
 * 3. Sensors, objects and null
 * ------------------------------------------------------------------ */

{
	const dev = makeDevice('@message', 'message1');
	dev.text = 'hey';
	dev.items = { '@copper': 7 };
	const p = accurate(`
sensor a dev @missing
sensor b dev @size
sensor c "hello" @size
sensor d "hello" @bufferSize
sensor e null @dead
sensor f dev @bufferSize
sensor g dev @type
sensor h dev @name
sensor i dev @copper
set prop @size
sensor j "abcd" prop
print a
print ","
print b
print ","
print c
print ","
print d
print ","
print e
print ","
print f
print ","
print g
print ","
print h
print ","
print i
print ","
print j
stop`, { devices: { dev }, links: [dev] });
	check('accurate sensor null, size, content amount and object values',
		p.buffer === 'null,null,5,5,1,3,message,message1,7,4',
		JSON.stringify(p.buffer));
}

/* ------------------------------------------------------------------ *
 * 4. Deterministic RNG and noise
 * ------------------------------------------------------------------ */

{
	const rng = new DeterministicRandom(1);
	const expected = [rng.nextDouble() * 100, rng.nextDouble() * 100, rng.nextDouble() * 100];
	const p = accurate(`
op rand a 100
op rand b 100
op rand c 100
op rand z 0
op noise n 1 2
print a
print ","
print b
print ","
print c
print ","
print z
print ","
print n
stop`);
	const parts = p.buffer.split(',').map(Number);
	check('accurate rand uses seeded deterministic sequence',
		approximate(parts[0], expected[0], 1e-12) &&
		approximate(parts[1], expected[1], 1e-12) &&
		approximate(parts[2], expected[2], 1e-12) &&
		parts[3] === 0 &&
		approximate(parts[4], noise2d(0, 1, 2), 1e-12),
		p.buffer);
	const again = accurate(`
op rand a 100
op rand b 100
op rand c 100
op rand z 0
op noise n 1 2
print a
print ","
print b
print ","
print c
print ","
print z
print ","
print n
stop`);
	const seeded = accurate(`
op rand a 100
print a
stop`, { seed: 42 });
	check('accurate RNG/noise repeat deterministically',
		again.buffer === p.buffer &&
		p.regs.get('n') >= -1 && p.regs.get('n') <= 1 &&
		seeded.buffer !== parts[0].toString(),
		`${p.buffer} / ${again.buffer} / seed42=${seeded.buffer}`);
}

/* ------------------------------------------------------------------ *
 * 5. Time, ticks, wait, end, ipt and rate
 * ------------------------------------------------------------------ */

{
	const p = accurate(`
print @tick
print ":"
print @time
print ":"
print @second
print ":"
print @minute
printflush message1
wait 0
jump 0 always 0 0`, { ipt: 12, ticks: 3 });
	const lines = linesOf(p);
	const rows = lines.map(line => line.split(':').map(Number));
	const ok = rows.length === 3 && rows.every((row, tick) =>
		row[0] === tick &&
		approximate(row[1], tick * 1000 / 60, 1e-9) &&
		approximate(row[2], tick / 60, 1e-12) &&
		approximate(row[3], tick / 3600, 1e-15));
	check('accurate @tick/@time/@second/@minute advance at 60 Hz',
		ok, JSON.stringify(rows));
}

{
	const p = accurate(`
print @tick
print ":1"
printflush message1
wait 0.05
print @tick
print ":2"
printflush message1
stop`, { ticks: 6 });
	check('accurate wait delays and yields ticks',
		JSON.stringify(linesOf(p)) === JSON.stringify(['0:1', '3:2']),
		JSON.stringify(linesOf(p)));
}

{
	const p = accurate(`
print @tick
print ":a"
printflush message1
wait 0
print @tick
print ":b"
printflush message1
stop`, { ticks: 4 });
	check('accurate wait 0 yields exactly one tick',
		JSON.stringify(linesOf(p)) === JSON.stringify(['0:a', '1:b']),
		JSON.stringify(linesOf(p)));
}

{
	const p = accurate(`
print @tick
print ":"
print 1
printflush message1
end
print 9
printflush message1`, { ticks: 3 });
	check('accurate end restarts next tick and ends current tick',
		JSON.stringify(linesOf(p)) === JSON.stringify(['0:1', '1:1', '2:1']) &&
		!linesOf(p).some(line => line.includes('9')),
		JSON.stringify(linesOf(p)));
}

{
	const p = accurate(`
setrate 0
set a @ipt
setrate 99
set b @ipt
print a
print ":"
print b
printflush message1
stop`, { ipt: 4, ticks: 4 });
	check('accurate setrate clamps to configured rate',
		linesOf(p)[0] === '1:4' &&
		JSON.stringify(p.tickInstructions) === JSON.stringify([4, 4, 1]),
		JSON.stringify({ lines: linesOf(p), ticks: p.tickInstructions }));

	const privileged = accurate(`
setrate 99
print @ipt
printflush message1
stop`, { ipt: 8, privileged: true, maxIpt: 1000, ticks: 2 });
	check('accurate privileged setrate can reach maxIpt',
		linesOf(privileged)[0] === '99',
		JSON.stringify(linesOf(privileged)));

	const micro = new Processor(parseProgram(`
print @ipt
printflush message1
stop`), { mode: 'accurate', self: makeDevice('@micro-processor', 'p1') });
	micro.runTicks(3);
	check('accurate micro processor defaults to 2 ipt',
		linesOf(micro)[0] === '2', JSON.stringify(linesOf(micro)));
}

{
	const p = accurate('jump 0 always 0 0', { ipt: 3, ticks: 4 });
	check('accurate bounded tick loop records per-tick instruction counts',
		!p.trap &&
		JSON.stringify(p.tickInstructions) === JSON.stringify([3, 3, 3, 3]) &&
		p.steps === 12,
		JSON.stringify({ trap: p.trap, ticks: p.tickInstructions, steps: p.steps }));
}

{
	const p = accurate(`
set @counter 2
print "bad"
print "ok"
printflush message1
stop`, { ticks: 2 });
	check('accurate @counter write redirects execution',
		linesOf(p)[0] === 'ok', JSON.stringify(linesOf(p)));
}

/* ------------------------------------------------------------------ *
 * 6. Legacy mode remains compatible
 * ------------------------------------------------------------------ */

{
	const p = legacy('print @copper\nprint 1\nstop');
	check('legacy keeps @name text and newline terminator',
		p.buffer === '@copper\n1\n', JSON.stringify(p.buffer));

	const concat = legacy('print 1\nprint 2\nstop', { printTerminator: '' });
	check('legacy explicit printTerminator still concatenates',
		concat.buffer === '12', JSON.stringify(concat.buffer));

	const div = legacy('op div r 1 0\nprint r\nstop');
	check('legacy division by zero still returns 0',
		div.buffer === '0\n', JSON.stringify(div.buffer));

	const eq = legacy('op equal r 1.0000005 1\nprint r\nstop');
	check('legacy equal remains exact',
		eq.buffer === '0\n', JSON.stringify(eq.buffer));

	const fmt = legacy('print "abc"\nformat 5\nstop');
	check('legacy format appends when no placeholder exists',
		fmt.buffer === 'abc\n5', JSON.stringify(fmt.buffer));
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
