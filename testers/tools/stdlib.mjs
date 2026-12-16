/**
 * Standard-library test runner.
 *
 * Usage (from `testers/unit_tests`):
 *   node ../tools/stdlib.mjs                 run testers/unit_tests/stdlib/
 *   node ../tools/stdlib.mjs path/to/a.c ... run selected tests
 *   node ../tools/stdlib.mjs --json          machine-readable output
 *   node ../tools/stdlib.mjs --strict-live   fail (not skip) if live runtime is missing
 *
 * Each test chooses its backend:
 *   // BACKEND: accurate   (default when no LIVE-* annotation is present)
 *   // BACKEND: live       (default when LIVE-* annotations are present)
 *
 * Both backends normalize their result to the same snapshot shape and share
 * the assertion evaluator in `live.mjs`.  Pure algorithm/text/time tests use
 * the fast JS `accurate` simulator; engine-coupled tests use the real
 * Mindustry live harness.  Live tests are batched into one JVM process.
 */

import fs from 'node:fs';
import path from 'node:path';
import { runProgram } from './sim.mjs';
import { annotationsOf } from './annotations.mjs';
import {
	buildLiveScenario,
	compileLiveDetailed,
	evaluateLiveAssertions,
	locateRuntime,
	runHarness,
	usesLiveAnnotations
} from './live.mjs';

const TOOLS = import.meta.dirname ?? path.resolve('.');
const ROOT = path.resolve(TOOLS, '..', '..');
const UNIT = path.join(ROOT, 'testers', 'unit_tests');

function parseMemoryBlocks(source) {
	const lines = annotationsOf(source, 'MEMORY');
	if (!lines.length) return [];
	const blocks = [];
	for (const part of lines[0].split(',')) {
		const [name, rest] = part.split('=').map(s => s.trim());
		if (!name || !rest) continue;
		const [sizeText, roleText, stableText] = rest.split(':').map(s => s.trim());
		const size = Number.parseInt(sizeText, 10);
		if (!Number.isInteger(size) || size <= 0) continue;
		const stableId = stableText ? Number.parseInt(stableText, 10) : null;
		blocks.push({
			name, size,
			role: roleText === 'shared' ? 'shared' : 'private',
			stableId: Number.isInteger(stableId) && stableId > 0 ? stableId : null
		});
	}
	return blocks;
}

function backendOf(source, override) {
	if (override && override !== 'auto') return override === 'live' ? 'live' : 'accurate';
	const declared = annotationsOf(source, 'BACKEND')[0]?.toLowerCase();
	if (declared === 'live') return 'live';
	if (declared === 'accurate' || declared === 'js' || declared === 'sim' || declared === 'legacy') return 'accurate';
	if (usesLiveAnnotations(source)) return 'live';
	return 'accurate';
}

function collectTests(inputs) {
	const files = [];
	const add = file => {
		const abs = path.resolve(file);
		if (!fs.existsSync(abs)) throw new Error(`stdlib test not found: ${file}`);
		if (!files.includes(abs)) files.push(abs);
	};
	const walk = dir => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name === 'peers' || entry.name === 'worlds' || entry.name.startsWith('.')) continue;
				walk(full);
			} else if (entry.name.endsWith('.c')) {
				add(full);
			}
		}
	};
	if (!inputs.length) {
		const dir = path.join(UNIT, 'stdlib');
		if (fs.existsSync(dir)) walk(dir);
	} else {
		for (const input of inputs) {
			const abs = path.resolve(input);
			if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs);
			else add(input);
		}
	}
	return files.sort();
}

function normalizedAccurateResult(proc, code, source) {
	const messages = {};
	for (const line of proc.lines ?? []) {
		messages[line.target] = line.text;
	}
	const lineEntries = proc.lines ?? [];
	const last = lineEntries[lineEntries.length - 1] ?? null;
	const message = Object.prototype.hasOwnProperty.call(messages, 'message1')
		? messages.message1
		: last ? last.text : null;
	const vars = {};
	for (const [name, value] of proc.regs ?? []) {
		if (typeof value === 'number' || typeof value === 'string' || value === null || typeof value === 'boolean') {
			vars[name] = value;
		}
	}
	return {
		name: 'proc1',
		ok: !proc.trap,
		error: proc.trap ?? null,
		message,
		messages,
		textBuffer: proc.buffer ?? '',
		memories: {},
		memory: null,
		devices: {},
		processors: {
			proc1: {
				block: 'logic-processor',
				name: 'proc1',
				instructions: proc.instructions.length,
				ipt: proc.ipt ?? 10,
				counter: proc.pc ?? 0,
				textBuffer: proc.buffer ?? '',
				vars
			}
		},
		displays: {},
		units: [],
		tiles: [],
		flags: [],
		rules: {},
		state: { tick: proc.tick ?? 0 },
		codeBytes: Buffer.byteLength(code, 'utf8')
	};
}

async function runAccurateTest(file, source, override) {
	const started = Date.now();
	const rel = path.relative(UNIT, file).replace(/\\/g, '/');
	const meta = { file, source, initialUnits: [] };
	let code;
	try {
		const blocks = parseMemoryBlocks(source);
		const targetVersion = Number.parseFloat(annotationsOf(source, 'VERSION')[0] ?? '') || 154.3;
		const { result } = await compileLiveDetailed(source, { targetVersion, memoryBlocks: blocks });
		if (!result.success) {
			const errors = (result.errors ?? []).map(e => e.message ?? String(e));
			return { file: rel, backend: 'accurate', ok: false, ms: Date.now() - started, errors };
		}
		code = String(result.code ?? '');
		const ticksValue = Number.parseInt(annotationsOf(source, 'TICKS')[0] ?? '', 10);
		const maxSteps = Number.parseInt(annotationsOf(source, 'MAX-STEPS')[0] ?? '', 10);
		const options = { mode: 'accurate', accurate: true, printTerminator: '' };
		if (Number.isInteger(ticksValue) && ticksValue >= 0) options.ticks = ticksValue;
		if (Number.isInteger(maxSteps) && maxSteps > 0) options.maxSteps = maxSteps;
		const proc = runProgram(code, options);
		const resultSnapshot = normalizedAccurateResult(proc, code, source);
		const failures = evaluateLiveAssertions(file, source, resultSnapshot, meta);
		return {
			file: rel,
			backend: 'accurate',
			ok: failures.length === 0,
			ms: Date.now() - started,
			errors: failures,
			instructions: proc.instructions.length,
			bytes: Buffer.byteLength(code, 'utf8'),
			memoryBlocks: parseMemoryBlocks(source).map(b => b.name)
		};
	} catch (error) {
		return {
			file: rel,
			backend: 'accurate',
			ok: false,
			ms: Date.now() - started,
			errors: [String(error?.message ?? error)]
		};
	}
}

async function main() {
	const args = process.argv.slice(2);
	const json = args.includes('--json');
	const strictLive = args.includes('--strict-live');
	let backendOverride = 'auto';
	const inputs = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--json' || arg === '--strict-live') continue;
		if (arg === '--help' || arg === '-h') {
			console.log('usage: node stdlib.mjs [--json] [--strict-live] [--backend accurate|live] [test.c|dir ...]');
			return;
		}
		if (arg === '--backend') {
			const value = String(args[++i] ?? 'auto').toLowerCase();
			if (!['auto', 'accurate', 'js', 'sim', 'legacy', 'live'].includes(value)) {
				throw new Error(`unknown backend: ${value}`);
			}
			backendOverride = value === 'auto' || value === 'live' ? value : 'accurate';
			continue;
		}
		inputs.push(arg);
	}

	const files = collectTests(inputs);
	if (!files.length) {
		console.error('no stdlib tests found');
		process.exitCode = 1;
		return;
	}

	const tests = files.map(file => {
		const source = fs.readFileSync(file, 'utf8');
		return { file, source, backend: backendOf(source, backendOverride) };
	});

	const reports = [];
	let passed = 0;
	let failed = 0;
	let skipped = 0;
	let accurateCount = 0;
	let liveCount = 0;

	// Fast accurate backend.
	for (const test of tests.filter(t => t.backend === 'accurate')) {
		accurateCount++;
		const report = await runAccurateTest(test.file, test.source, backendOverride);
		reports.push(report);
		if (report.ok) passed++;
		else failed++;
	}

	// Real-engine live backend, batched in one JVM.
	const liveTests = tests.filter(t => t.backend === 'live');
	liveCount = liveTests.length;
	if (liveTests.length) {
		let runtime = null;
		let runtimeError = null;
		try {
			runtime = locateRuntime();
		} catch (error) {
			runtimeError = error;
		}
		if (!runtime) {
			const reason = `live runtime unavailable: ${runtimeError.message}`;
			if (strictLive) {
				for (const test of liveTests) {
					const rel = path.relative(UNIT, test.file).replace(/\\/g, '/');
					reports.push({ file: rel, backend: 'live', ok: false, errors: [reason] });
					failed++;
				}
			} else {
				for (const test of liveTests) {
					const rel = path.relative(UNIT, test.file).replace(/\\/g, '/');
					reports.push({ file: rel, backend: 'live', ok: true, skipped: true, reason });
					skipped++;
				}
			}
		} else {
			const built = [];
			for (const test of liveTests) {
				const rel = path.relative(UNIT, test.file).replace(/\\/g, '/');
				try {
					const item = await buildLiveScenario(test.file);
					item.scenario.name = rel;
					item.meta.liveName = rel;
					built.push(item);
					reports.push({ file: rel, backend: 'live', pending: true });
				} catch (error) {
					reports.push({
						file: rel, backend: 'live', ok: false,
						errors: [String(error?.message ?? error)]
					});
					failed++;
				}
			}
			if (built.length) {
				let run;
				try {
					run = runHarness(runtime, built);
				} catch (error) {
					for (const item of built) {
						const idx = reports.findIndex(r => r.file === item.scenario.name);
						if (idx >= 0) {
							reports[idx] = {
								file: item.scenario.name, backend: 'live', ok: false,
								errors: [String(error?.message ?? error)]
							};
						}
						failed++;
					}
					run = null;
				}
				if (run) {
					const byName = new Map(run.output.results.map(r => [r.name, r]));
					for (const item of built) {
						const name = item.scenario.name;
						const result = byName.get(name);
						const failures = result
							? evaluateLiveAssertions(item.file, item.meta.source, result, item.meta)
							: ['harness returned no result for scenario'];
						const report = {
							file: name,
							backend: 'live',
							ok: failures.length === 0,
							ms: Math.round(result?.elapsedMs ?? 0),
							instructions: Object.values(result?.processors ?? {})
								.reduce((max, p) => Math.max(max, p.instructions ?? 0), 0),
							errors: failures
						};
						const idx = reports.findIndex(r => r.file === name && r.pending);
						if (idx >= 0) reports[idx] = report;
						else reports.push(report);
						if (report.ok) passed++;
						else failed++;
					}
				}
			}
		}
	}

	if (json) {
		console.log(JSON.stringify({ passed, failed, skipped, accurate: accurateCount, live: liveCount, results: reports }, null, 2));
	} else {
		for (const report of reports) {
			if (report.skipped) {
				console.log(`skip ${report.file}  [live: ${report.reason}]`);
			} else if (report.ok) {
				const metrics = [];
				if (report.instructions !== undefined) metrics.push(`${report.instructions} instr`);
				if (report.bytes !== undefined) metrics.push(`${report.bytes} B`);
				if (report.ms !== undefined) metrics.push(`${Math.round(report.ms)}ms`);
				console.log(`ok   ${report.file}  [${report.backend}${metrics.length ? `, ${metrics.join(', ')}` : ''}]`);
			} else {
				console.log(`FAIL ${report.file}  [${report.backend}]`);
				for (const error of report.errors ?? []) console.log(`     ${error}`);
			}
		}
		const skipText = skipped ? `, ${skipped} skipped` : '';
		console.log(`stdlib: ${passed} passed, ${failed} failed${skipText} (accurate ${accurateCount}, live ${liveCount})`);
	}
	if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')) {
	await main();
}
