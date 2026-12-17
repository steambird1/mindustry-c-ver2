/**
 * Generate the standard-library size table from the current stdlib tests.
 *
 * Usage (from `testers/unit_tests` or anywhere):
 *   node ../tools/docsize.mjs
 *   node ../tools/docsize.mjs --json
 *   node ../tools/docsize.mjs --write ../../docs/STANDARD_LIBRARY.md
 *   node ../tools/docsize.mjs stdlib/accurate_numeric.c
 *
 * Every input is compiled in both the default and `#pragma noinline` variants
 * with `size.mjs`, so the numbers in docs/STANDARD_LIBRARY.md never drift away
 * from the code.  The generated Markdown replaces the block between
 * `<!-- SIZE-TABLE:BEGIN -->` and `<!-- SIZE-TABLE:END -->`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { measureFile } from './size.mjs';

const TOOLS = import.meta.dirname ?? path.resolve('.');
const ROOT = path.resolve(TOOLS, '..', '..');
const UNIT = path.join(ROOT, 'testers', 'unit_tests');
const STDLIB = path.join(UNIT, 'stdlib');

function collectDefaultFiles() {
	const files = [];
	const walk = dir => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name === 'peers' || entry.name === 'worlds' || entry.name.startsWith('.')) continue;
				walk(full);
			} else if (entry.name.endsWith('.c')) {
				files.push(full);
			}
		}
	};
	if (fs.existsSync(STDLIB)) walk(STDLIB);
	return files.sort();
}

function cell(value) {
	return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function renderSizeTable(results) {
	const lines = [
		'| Test | Variant | Instr | Bytes | Heap cells | Stack | Min version | Target | Memory blocks |',
		'|---|---|---:|---:|---:|---:|---|---:|---|'
	];
	for (const r of results) {
		const name = path.relative(UNIT, r.name).replace(/\\/g, '/');
		if (!r.success) {
			lines.push(`| \`${cell(name)}\` | ${cell(r.variant)} | — | — | — | — | — | — | compile failed: ${cell((r.errors ?? []).join('; '))} |`);
			continue;
		}
		const memory = r.memoryBlocks.length
			? r.memoryBlocks.map(b => `${b.name}:${b.size}${b.role === 'shared' ? ':shared' : ''}`).join(', ')
			: 'none';
		const stack = r.usesStack ? `${r.maxStackCells} cell(s)` : 'none';
		lines.push(`| \`${cell(name)}\` | ${cell(r.variant)} | ${r.instructions} | ${r.bytes} | ${r.heapCells} | ${cell(stack)} | ${r.minVersion} | ${r.targetVersion} | ${cell(memory)} |`);
	}
	return lines.join('\n');
}

function updateMarkdown(file, table) {
	const text = fs.readFileSync(file, 'utf8');
	const begin = '<!-- SIZE-TABLE:BEGIN -->';
	const end = '<!-- SIZE-TABLE:END -->';
	const start = text.indexOf(begin);
	const stop = text.indexOf(end);
	if (start < 0 || stop < 0 || stop < start) {
		throw new Error(`size-table markers not found in ${file}`);
	}
	const updated = `${text.slice(0, start + begin.length)}\n${table}\n${text.slice(stop)}`;
	fs.writeFileSync(file, updated, 'utf8');
}

async function main() {
	const args = process.argv.slice(2);
	const json = args.includes('--json');
	let write = null;
	let targetVersion;
	const inputs = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--json') continue;
		if (arg === '--help' || arg === '-h') {
			console.log('usage: node docsize.mjs [--json] [--write <markdown-file>] [--target <version>] [file.c ...]');
			return;
		}
		if (arg === '--write' || arg === '-w') { write = args[++i]; continue; }
		if (arg === '--target' || arg === '-t') {
			const value = Number(args[++i]);
			if (Number.isFinite(value) && value > 0) targetVersion = value;
			continue;
		}
		inputs.push(arg);
	}
	const files = inputs.length ? inputs.map(file => path.resolve(file)) : collectDefaultFiles();
	const results = [];
	for (const file of files) {
		const rows = await measureFile(file, { targetVersion, variants: ['default', 'noinline'] });
		results.push(...rows);
	}
	const table = renderSizeTable(results);
	if (write) updateMarkdown(path.resolve(write), table);
	if (json) {
		console.log(JSON.stringify(results, null, 2));
	} else if (!write) {
		console.log(table);
	}
	const failed = results.filter(r => !r.success);
	if (failed.length) {
		for (const r of failed) console.error(`FAIL ${r.name} [${r.variant}]: ${(r.errors ?? []).join(' | ')}`);
		process.exitCode = 1;
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')) {
	await main();
}
