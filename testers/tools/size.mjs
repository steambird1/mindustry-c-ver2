/**
 * Size / overhead measurement tool for Mindustry-C.
 *
 * Usage:
 *   node ../tools/size.mjs file.c
 *   node ../tools/size.mjs --code "void main(){ print(1); }"
 *   node ../tools/size.mjs --json --both file.c
 *   node ../tools/size.mjs --max-instructions 40 file.c
 *
 * For every input it measures both the normal program and the same program
 * compiled with `#pragma noinline` by default (use --default-only to suppress
 * the second variant).  Reported facts:
 *   - instruction count (non-empty mlog lines) and UTF-8 byte size
 *   - configured memory blocks and heap cells used by the compiler
 *   - whether any function needs a stack frame, and the largest frame size
 *   - shared-memory layout hash (if present)
 *   - target version and inferred minimum instruction version
 */

import fs from 'node:fs';
import path from 'node:path';
import { MemoryBlock } from '../../mindcGeneratorBase.js';
import { annotationsOf } from './annotations.mjs';
import { compileLiveDetailed } from './live.mjs';

function parseMemoryBlockSpec(text) {
	const blocks = [];
	for (const part of String(text).split(',')) {
		const [name, rest] = part.split('=').map(s => s.trim());
		if (!name || !rest) continue;
		const [sizeText, roleText, stableText] = rest.split(':').map(s => s.trim());
		const size = Number.parseInt(sizeText, 10);
		if (!name || !Number.isInteger(size) || size <= 0) {
			throw new Error(`invalid memory block spec: ${part}`);
		}
		const stableId = stableText ? Number.parseInt(stableText, 10) : null;
		blocks.push(new MemoryBlock(name, size, {
			role: roleText === 'shared' ? 'shared' : 'private',
			stableId: Number.isInteger(stableId) && stableId > 0 ? stableId : null
		}));
	}
	return blocks;
}

/** Parse `// MEMORY:` when no explicit --memory block was supplied. */
function memoryBlocksFromSource(source) {
	const values = annotationsOf(source, 'MEMORY');
	if (!values.length) return [];
	return parseMemoryBlockSpec(values[0]);
}

function inferMinVersion(code) {
	let min = 140;
	for (const line of String(code ?? '').split('\n')) {
		const trimmed = line.trim();
		if (/^(printchar|format)\b/.test(trimmed) || trimmed.includes('@bufferSize')) {
			min = Math.max(min, 150);
		}
	}
	return min;
}

function countLines(code) {
	return String(code ?? '').split('\n').filter(line => line.trim()).length;
}

function memoryStats(compiler, blocks) {
	const memory = compiler?.codeGenerator?.memory;
	let heapCells = 0;
	if (memory && blocks.length) {
		const state = memory.memoryPositionStack?.[0];
		if (state && !state.full) {
			const reserve = memory.reservedSize ?? 4;
			for (let i = 0; i <= state.block && i < memory.memoryBlocks.length; i++) {
				const size = memory.memoryBlocks[i].size;
				if (i < state.block) heapCells += Math.max(0, size - reserve);
				else heapCells += Math.max(0, state.position - reserve);
			}
		}
	}
	return { heapCells, memoryBlocks: blocks };
}

function stackStats(compiler) {
	const frames = [];
	const functions = compiler?.codeGenerator?.functionManagement?.functionCollection;
	if (functions && typeof functions.forEach === 'function') {
		functions.forEach((info, name) => {
			const cells = Number(info?.stackTotal) || 0;
			if (cells > 0) frames.push({ name: String(name), cells });
		});
	}
	frames.sort((a, b) => a.name.localeCompare(b.name));
	return {
		usesStack: frames.length > 0,
		stackFrames: frames,
		maxStackCells: frames.reduce((max, frame) => Math.max(max, frame.cells), 0)
	};
}

/**
 * @param {string} source
 * @param {{name?: string, targetVersion?: number, memoryBlocks?: MemoryBlock[],
 *          variants?: string[], minVersion?: number}} options
 */
export async function measureSource(source, options = {}) {
	const name = options.name ?? '<inline>';
	const targetVersion = options.targetVersion ?? 154.3;
	const blocks = (options.memoryBlocks ?? memoryBlocksFromSource(source))
		.map(b => b instanceof MemoryBlock ? b : new MemoryBlock(b.name, b.size, b));
	const declaredMin = Number.parseInt(annotationsOf(source, 'MIN-VERSION')[0] ?? '', 10);
	const variants = options.variants ?? ['default', 'noinline'];
	const out = [];
	for (const variant of variants) {
		const variantSource = variant === 'noinline' ? `#pragma noinline\n${source}` : source;
		const started = Date.now();
		try {
			const { compiler, result } = await compileLiveDetailed(variantSource, {
				targetVersion, memoryBlocks: blocks
			});
			if (!result.success) {
				out.push({
					name, variant, success: false,
					errors: (result.errors ?? []).map(e => e.message ?? String(e)),
					elapsedMs: Date.now() - started
				});
				continue;
			}
			const code = String(result.code ?? '');
			const mem = memoryStats(compiler, blocks);
			const stack = stackStats(compiler);
			const layout = result.layout ?? null;
			out.push({
				name,
				variant,
				success: true,
				instructions: countLines(code),
				bytes: Buffer.byteLength(code, 'utf8'),
				memoryBlocks: mem.memoryBlocks.map(b => ({
					name: b.name, size: b.size, role: b.role, stableId: b.stableId ?? null
				})),
				usesMemory: blocks.length > 0,
				heapCells: mem.heapCells,
				usesStack: stack.usesStack,
				stackFrames: stack.stackFrames,
				maxStackCells: stack.maxStackCells,
				targetVersion,
				minVersion: Number.isInteger(declaredMin) ? declaredMin : inferMinVersion(code),
				layoutHash: layout?.hash ?? null,
				sharedObjects: layout?.objects ?? [],
				elapsedMs: Date.now() - started
			});
		} catch (error) {
			out.push({ name, variant, success: false, errors: [String(error?.message ?? error)], elapsedMs: Date.now() - started });
		}
	}
	return out;
}

export async function measureFile(file, options = {}) {
	const source = fs.readFileSync(file, 'utf8');
	return measureSource(source, { ...options, name: file });
}

function formatResult(r) {
	if (!r.success) return `FAIL ${r.name} [${r.variant}]: ${(r.errors ?? []).join(' | ')}`;
	const mem = r.usesMemory ? `yes(${r.memoryBlocks.map(b => `${b.name}:${b.size}${b.role === 'shared' ? ':shared' : ''}`).join(',')})` : 'no';
	const stack = r.usesStack
		? `yes(max ${r.maxStackCells}: ${r.stackFrames.map(f => `${f.name}=${f.cells}`).join(',')})`
		: 'no';
	return `ok   ${r.name}  [${r.variant}]  instr=${r.instructions}  bytes=${r.bytes}  memory=${mem}  heap=${r.heapCells}  stack=${stack}  min=v${r.minVersion}  target=${r.targetVersion}${r.layoutHash ? `  layout=${r.layoutHash}` : ''}`;
}

async function main() {
	const args = process.argv.slice(2);
	const json = args.includes('--json');
	const defaultOnly = args.includes('--default-only');
	const noinlineOnly = args.includes('--noinline') || args.includes('--noinline-only');
	let targetVersion = 154.3;
	const memorySpecs = [];
	const files = [];
	let inlineCode = null;
	let maxInstructions = null;
	let maxHeap = null;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--json' || arg === '--default-only' || arg === '--noinline' || arg === '--noinline-only') continue;
		if (arg === '--help' || arg === '-h') {
			console.log(`usage: node size.mjs [options] <file.c> ...
  --code <source>             measure inline C source
  --memory <name=size[:role[:stableId]]>  memory block (repeatable; comma lists accepted)
  --target <version>          target compiler version (default ${targetVersion})
  --default-only              measure only the unmodified program
  --noinline                  measure only the #pragma noinline variant
  --max-instructions <n>      fail if any measured program exceeds n instructions
  --max-heap <n>              fail if any measured program exceeds n heap cells
  --json                      machine-readable output`);
			return;
		}
		if (arg === '--code') { inlineCode = args[++i]; continue; }
		if (arg === '--memory' || arg === '-m') { memorySpecs.push(args[++i]); continue; }
		if (arg === '--target' || arg === '-t') {
			const value = Number(args[++i]);
			if (Number.isFinite(value) && value > 0) targetVersion = value;
			continue;
		}
		if (arg === '--max-instructions') { maxInstructions = Number.parseInt(args[++i], 10); continue; }
		if (arg === '--max-heap') { maxHeap = Number.parseInt(args[++i], 10); continue; }
		if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`);
		files.push(arg);
	}

	const blocks = memorySpecs.length ? memorySpecs.flatMap(parseMemoryBlockSpec) : undefined;
	const variants = defaultOnly ? ['default'] : noinlineOnly ? ['noinline'] : ['default', 'noinline'];
	const results = [];
	if (inlineCode !== null) {
		results.push(...await measureSource(inlineCode, { name: '<inline>', targetVersion, memoryBlocks: blocks, variants }));
	}
	for (const file of files) {
		results.push(...await measureFile(file, { targetVersion, memoryBlocks: blocks, variants }));
	}
	if (!results.length) {
		throw new Error('no input files or --code source given');
	}

	let failed = results.some(r => !r.success);
	for (const r of results) {
		if (!r.success) continue;
		if (Number.isFinite(maxInstructions) && r.instructions > maxInstructions) {
			r.exceeded = `instructions ${r.instructions} > ${maxInstructions}`;
			failed = true;
		}
		if (Number.isFinite(maxHeap) && r.heapCells > maxHeap) {
			r.exceeded = `${r.exceeded ? `${r.exceeded}; ` : ''}heap ${r.heapCells} > ${maxHeap}`;
			failed = true;
		}
	}

	if (json) {
		console.log(JSON.stringify(results, null, 2));
	} else {
		for (const r of results) {
			console.log(formatResult(r));
			if (r.exceeded) console.log(`     SIZE LIMIT: ${r.exceeded}`);
		}
	}
	if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')) {
	await main();
}
