/**
 * Cross-program shared-memory ABI checker.
 *
 * Usage (from `testers/unit_tests`):
 *     node ../tools/layout.mjs                 run the `layout/` suite
 *     node ../tools/layout.mjs --check a.c b.c compare two real programs
 *     node ../tools/layout.mjs --json          dump every manifest
 *
 * WHY THIS SUITE EXISTS
 * ---------------------
 * Two processors share physical memory, but each program is compiled alone.
 * Nothing in a single compilation can prove that the OTHER program placed the
 * same shared objects on the same cells. `check.mjs` runs programs and would
 * notice a wrong value; this runner catches the disagreement before anything
 * runs, which is the whole point of the static half of the shared-segment ABI.
 *
 * A test is a normal `.c` file plus a peer:
 *
 *     // LAYOUT: match              (default)
 *     // LAYOUT: mismatch
 *     // PEER: other=peers/l01.peer.c
 *     // LAYOUT-WHY: object 'a' offset     optional: a mismatch must mention this
 *
 * `// MEMORY:` is read exactly as `runsim.mjs` reads it. The peer uses its own
 * `// MEMORY:` when it has one -- that is how a block-size or stable-id
 * mismatch is expressed -- and the main program's blocks otherwise.
 */

import fs from 'fs';
import path from 'path';
import { compileAndRun, parseMemoryAnnotation } from './runsim.mjs';
import { annotationsOf, annotationText } from './annotations.mjs';
import {
	compareSharedLayouts,
	describeSharedLayout
} from '../../mindcSharedLayout.js';

const here = import.meta.dirname ?? '.';
const SUITE_DIR = path.resolve(here, '..', 'unit_tests', 'layout');

/**
 * @param {string} source
 * @returns {string}
 */
function layoutExpectation(source) {
	const value = annotationsOf(source, 'LAYOUT')[0]?.toLowerCase();
	return value === 'mismatch' ? 'mismatch' : 'match';
}

/**
 * @param {string} source
 * @returns {string|null}
 */
function layoutWhy(source) {
	return annotationText(source, 'LAYOUT-WHY');
}

/**
 * A test may expect the pairing tool to warn about something that is compatible
 * but unsafe, such as both programs initializing the same shared object.
 *
 * @param {string} source
 * @returns {string|null}
 */
function layoutWarn(source) {
	return annotationText(source, 'LAYOUT-WARN');
}

/**
 * Every `// PEER:` entry, resolved relative to the test file's directory.
 * `// PEER: other` means `peers/<test>.peer.c`.
 *
 * @param {string} source
 * @param {string} dir
 * @param {string} base
 * @returns {{name: string, file: string}[]}
 */
function peersOf(source, dir, base) {
	const peers = [];
	for (const annotation of annotationsOf(source, 'PEER')) {
		for (const raw of annotation.split(',')) {
			const spec = raw.trim();
			if (!spec) continue;
			const equals = spec.indexOf('=');
			const name = (equals < 0 ? spec : spec.slice(0, equals)).trim();
			const file = (equals < 0 ? '' : spec.slice(equals + 1)).trim()
				|| `${base}.peer.c`;
			if (name) peers.push({ name, file: path.resolve(dir, file) });
		}
	}
	return peers;
}

/**
 * A manifest may never point at a block the program does not have. This catches
 * an allocation recorded against a private block, or a stable id that was never
 * assigned, even when the two programs happen to agree with each other.
 *
 * @param {any} layout
 * @returns {string[]}
 */
function manifestProblems(layout) {
	const problems = [];
	if (!layout) return ['no shared layout in the compile result'];
	const stableIds = new Set((layout.blocks ?? []).map(block => block.stableId));
	for (const object of layout.objects ?? []) {
		if (!stableIds.has(object.stableId)) {
			problems.push(`object '${object.name}' lands on stable id ${object.stableId}, `
				+ 'which is not a shared block');
		}
		if (object.offset < (layout.reserve ?? 0)) {
			problems.push(`object '${object.name}' starts inside the reserved cells `
				+ `(offset ${object.offset} < ${layout.reserve})`);
		}
	}
	return problems;
}

/**
 * @param {string} file
 * @param {{json: boolean}} options
 * @returns {Promise<number>} failures added
 */
async function runCase(file, options) {
	const name = path.basename(file);
	const source = fs.readFileSync(file, 'utf8');
	const expected = layoutExpectation(source);
	const why = layoutWhy(source);
	const warn = layoutWarn(source);
	const dir = path.dirname(file);
	const base = path.basename(file, '.c');

	const main = await compileAndRun(source);
	if (!main.result.success) {
		console.log(`FAIL ${name}: compile error: `
			+ `${(main.result.errors ?? []).map(error => error.message ?? error).join(' | ')}`);
		return 1;
	}

	const peers = peersOf(source, dir, base);
	if (peers.length === 0) {
		// Determinism is worth one assertion: the same source must hash the
		// same way twice, or nothing below means anything.
		const again = await compileAndRun(source, main.memoryBlocks);
		const same = main.result.layout?.hash === again.result.layout?.hash;
		if (!same) {
			console.log(`FAIL ${name}: two compiles of the same source hashed differently`);
			return 1;
		}
		if (options.json) {
			console.log(`--- ${name}`);
			describeSharedLayout(main.result.layout).forEach(line => console.log(`    ${line}`));
			console.log(`ok   ${name}: deterministic layout`);
		} else {
			console.log(`ok   ${name}: deterministic layout (${main.result.layout?.hash})`);
		}
		return 0;
	}

	let failures = 0;
	for (const peer of peers) {
		if (!fs.existsSync(peer.file)) {
			console.log(`FAIL ${name}: peer file '${peer.file}' not found`);
			return 1;
		}
		const peerSource = fs.readFileSync(peer.file, 'utf8');
		const peerMemory = parseMemoryAnnotation(peerSource) ?? main.memoryBlocks;
		const other = await compileAndRun(peerSource, peerMemory);
		if (!other.result.success) {
			console.log(`FAIL ${name}: peer ${peer.name} compile error: `
				+ `${(other.result.errors ?? []).map(error => error.message ?? error).join(' | ')}`);
			return 1;
		}
		const problems = [
			...manifestProblems(main.result.layout),
			...manifestProblems(other.result.layout)
		];
		const comparison = compareSharedLayouts(main.result.layout, other.result.layout);
		const shouldMatch = expected === 'match';
		const matches = comparison.ok;
		if (problems.length === 0 && matches !== shouldMatch) {
			problems.push(shouldMatch
				? 'layouts were expected to match but differ'
				: 'layouts were expected to differ but match');
		}
		if (why && shouldMatch === false
			&& !comparison.differences.some(line => line.includes(why))) {
			problems.push(`mismatch does not mention '${why}'`);
		}
		if (warn && !comparison.warnings.some(line => line.includes(warn))) {
			problems.push(`no warning mentions '${warn}'`);
		}
		comparison.warnings.forEach(line => console.log(`warn ${name}: ${line}`));
		if (options.json) {
			console.log(`--- ${name} (main)`);
			describeSharedLayout(main.result.layout).forEach(line => console.log(`    ${line}`));
			console.log(`--- ${name} (${peer.name})`);
			describeSharedLayout(other.result.layout).forEach(line => console.log(`    ${line}`));
		}
		if (problems.length) {
			console.log(`FAIL ${name}: ${problems.join('; ')}`);
			comparison.differences.forEach(line => console.log(`       ${line}`));
			failures++;
			continue;
		}
		console.log(`ok   ${name}: ${shouldMatch ? 'same' : 'different'} layout `
			+ `(${main.result.layout?.hash}${shouldMatch ? '' : ` vs ${other.result.layout?.hash}`})`);
	}
	return failures;
}

/**
 * `--check a.c b.c`: the build-time verifier for two real programs.
 *
 * @param {string} leftFile
 * @param {string} rightFile
 * @returns {Promise<number>}
 */
async function checkPair(leftFile, rightFile) {
	const left = await compileAndRun(fs.readFileSync(leftFile, 'utf8'));
	if (!left.result.success) {
		console.error(`FAIL ${leftFile}: compile error`);
		(left.result.errors ?? []).forEach(error => console.error(`  ${error.message ?? error}`));
		return 2;
	}
	const rightSource = fs.readFileSync(rightFile, 'utf8');
	const right = await compileAndRun(rightSource,
		parseMemoryAnnotation(rightSource) ?? left.memoryBlocks);
	if (!right.result.success) {
		console.error(`FAIL ${rightFile}: compile error`);
		(right.result.errors ?? []).forEach(error => console.error(`  ${error.message ?? error}`));
		return 2;
	}
	const problems = [
		...manifestProblems(left.result.layout),
		...manifestProblems(right.result.layout)
	];
	const comparison = compareSharedLayouts(left.result.layout, right.result.layout);
	if (problems.length || !comparison.ok) {
		console.error(`FAIL shared layout mismatch (${comparison.hash[0]} vs ${comparison.hash[1]})`);
		[...problems, ...comparison.differences].forEach(line => console.error(`  ${line}`));
		return 1;
	}
	console.log(`ok   shared layout ${comparison.hash[0]}`);
	return 0;
}

async function main() {
	const argv = process.argv.slice(2);
	const json = argv.includes('--json');
	if (argv.includes('--help') || argv.includes('-h')) {
		console.log('usage: node ../tools/layout.mjs [--json]');
		console.log('       node ../tools/layout.mjs --check program-a.c program-b.c');
		return 0;
	}
	const checkIndex = argv.indexOf('--check');
	if (checkIndex >= 0) {
		const files = argv.slice(checkIndex + 1).filter(arg => !arg.startsWith('--'));
		if (files.length !== 2) {
			console.error('--check needs exactly two source files');
			return 2;
		}
		return checkPair(files[0], files[1]);
	}
	if (!fs.existsSync(SUITE_DIR)) {
		console.log('no layout/ suite');
		return 0;
	}
	const files = fs.readdirSync(SUITE_DIR)
		.filter(file => file.endsWith('.c'))
		.sort()
		.map(file => path.join(SUITE_DIR, file));
	let passed = 0, failed = 0;
	for (const file of files) {
		const failures = await runCase(file, { json });
		if (failures === 0) passed++;
		else failed += failures;
	}
	console.log(`\n${passed} passed, ${failed} failed`);
	return failed === 0 ? 0 : 1;
}

process.exitCode = await main();
