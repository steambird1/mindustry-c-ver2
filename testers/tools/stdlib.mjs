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
import {
	contentName,
	createWorld,
	makeDevice as makeWorldDevice,
	makeUnit,
	teamId,
	teamName
} from './world.mjs';
import { annotationsOf } from './annotations.mjs';
import {
	loadPresetForSource,
	noMemoryRequested,
	normalizePreset,
	parseMemoryBlocks,
	parseTargetVersion
} from './presets.mjs';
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
			else add(abs);
		}
	}
	return files.sort();
}

/* ------------------------------------------------------------------ *
 * Accurate-world scenario construction
 * ------------------------------------------------------------------ */

const BLOCK_ALIASES = {
	message: 'message',
	'message-board': 'message',
	memory: 'memory-cell',
	'memory-cell': 'memory-cell',
	'memory-bank': 'memory-bank',
	switch: 'switch',
	display: 'logic-display',
	'logic-display': 'logic-display',
	'large-display': 'large-logic-display',
	'large-logic-display': 'large-logic-display',
	processor: 'logic-processor',
	'logic-processor': 'logic-processor',
	micro: 'micro-processor',
	'micro-processor': 'micro-processor',
	hyper: 'hyper-processor',
	'hyper-processor': 'hyper-processor',
	world: 'world-processor',
	'world-processor': 'world-processor',
	'world-cell': 'world-cell'
};

function blockTypeOf(name) {
	const key = String(name ?? 'message').replace(/^@/, '').toLowerCase();
	const canonical = BLOCK_ALIASES[key] ?? key;
	return { canonical, raw: `@${canonical}` };
}

function isMemoryBlockName(canonical) {
	return canonical === 'memory-cell' || canonical === 'memory-bank' || canonical === 'world-cell';
}

function plainConfig(value) {
	if (value === null || value === undefined) return value;
	if (typeof value === 'object' && value.kind === 'content') return value.name;
	if (typeof value === 'object' && value.kind === 'team') return value.name;
	if (typeof value === 'object' && typeof value.name === 'string' && value.raw) return value.name;
	return value;
}

function deviceSnapshot(dev) {
	const blockName = contentName(dev.block ?? dev.type)
		?? String(dev.type ?? '').replace(/^@/, '');
	const items = {};
	const rawItems = dev.items && typeof dev.items === 'object' ? dev.items : {};
	for (const [key, value] of Object.entries(rawItems)) {
		items[key.replace(/^@/, '').toLowerCase()] = Number(value) || 0;
	}
	const liquids = {};
	const rawLiquids = dev.liquids && typeof dev.liquids === 'object' ? dev.liquids : {};
	for (const [key, value] of Object.entries(rawLiquids)) {
		liquids[key.replace(/^@/, '').toLowerCase()] = Number(value) || 0;
	}
	const team = teamName(teamId(dev.team));
	const info = {
		block: blockName,
		x: Number(dev.x ?? 0),
		y: Number(dev.y ?? 0),
		team,
		enabled: dev.enabled !== false,
		config: plainConfig(dev.config ?? null),
		health: Number(dev.health ?? 0),
		maxHealth: Number(dev.maxHealth ?? 0),
		items,
		liquids,
		totalItems: Object.values(items).reduce((sum, value) => sum + value, 0),
		itemCapacity: Number(dev.itemCapacity ?? 0),
		liquidCapacity: Number(dev.liquidCapacity ?? 0),
		shooting: dev.shooting === true,
		shootX: Number(dev.shootX ?? 0),
		shootY: Number(dev.shootY ?? 0)
	};
	if (blockName === 'message' || blockName === 'message-board' || blockName === 'world-message') {
		info.message = String(dev.text ?? '');
	}
	if (blockName === 'switch' || blockName === 'world-switch') info.switch = info.enabled;
	if (Array.isArray(dev.color)) info.color = [...dev.color];
	if (dev.displayWidth !== undefined) info.displayWidth = dev.displayWidth;
	if (dev.displayHeight !== undefined) info.displayHeight = dev.displayHeight;
	return info;
}

function unitSnapshot(unit) {
	const type = unit.type?.name ?? contentName(unit.type) ?? String(unit.type ?? '');
	const x = Number(unit.x ?? 0);
	const y = Number(unit.y ?? 0);
	return {
		type,
		team: teamName(teamId(unit.team)),
		x,
		y,
		tileX: x / 8,
		tileY: y / 8,
		flag: Number(unit.flag ?? 0),
		health: Number(unit.health ?? 0),
		dead: unit.dead === true,
		valid: !unit.dead,
		controlled: !!unit.controller,
		controller: unit.controller ? (unit.controller.type ?? 'LogicAI') : null
	};
}

function buildAccurateWorld(source, preset, blocks) {
	const scenario = preset ? normalizePreset(preset) : normalizePreset({});
	const specsByName = new Map(scenario.devices.map(spec => [spec.name, spec]));
	const deviceMap = new Map();
	const ordered = [];

	const createDevice = spec => {
		const { canonical, raw } = blockTypeOf(spec.block);
		const cells = Math.max(
			Number(spec.cells ?? 0) || 0,
			Array.isArray(spec.memory) ? spec.memory.length : 0,
			0
		);
		const props = { ...spec };
		delete props.name;
		delete props.block;
		delete props.cells;
		delete props.memory;
		delete props.items;
		delete props.liquids;
		const dev = makeWorldDevice(raw, spec.name, cells, props);
		if (spec.items && typeof spec.items === 'object') dev.items = { ...spec.items };
		if (spec.liquids && typeof spec.liquids === 'object') dev.liquids = { ...spec.liquids };
		if (Array.isArray(spec.memory)) {
			if (dev.cells.length < spec.memory.length) dev.cells.length = spec.memory.length;
			dev.cells.fill(0);
			spec.memory.forEach((value, i) => { dev.cells[i] = value; });
		}
		if (spec.text !== undefined && 'text' in dev) dev.text = String(spec.text);
		if (spec.message !== undefined && 'text' in dev) dev.text = String(spec.message);
		deviceMap.set(dev.name, dev);
		return dev;
	};

	// The compiler's configured memory blocks are the links the generated
	// linker searches for; keep them first (after the message board) and make
	// them the same objects the world/devices use.
	const blockDevices = [];
	for (const block of blocks) {
		let dev;
		const spec = specsByName.get(block.name);
		if (spec) {
			dev = createDevice({ ...spec, cells: Math.max(Number(spec.cells ?? 0) || 0, block.size) });
			specsByName.delete(block.name);
		} else {
			const type = block.size > 512 ? '@memory-bank' : '@memory-cell';
			dev = makeWorldDevice(type, block.name, block.size);
			deviceMap.set(dev.name, dev);
		}
		if (dev.cells.length < block.size) {
			const old = dev.cells;
			dev.cells = new Array(block.size).fill(0);
			old.forEach((value, i) => { dev.cells[i] = value; });
		}
		blockDevices.push(dev);
	}

	if (!deviceMap.has('message1')) {
		const message = makeWorldDevice('@message', 'message1');
		deviceMap.set('message1', message);
	}
	for (const spec of specsByName.values()) {
		if (!spec?.name) continue;
		const { raw } = blockTypeOf(spec.block);
		const cells = Math.max(Number(spec.cells ?? 0) || 0, Array.isArray(spec.memory) ? spec.memory.length : 0);
		// createDevice registers under spec.name; skip if an earlier duplicate won.
		if (!deviceMap.has(spec.name)) createDevice({ ...spec, block: raw, cells });
	}

	// Named devices declared by `auto device NAME` that no preset declared are
	// treated like message boards, matching the historical simulator default.
	for (const match of String(source).matchAll(/\bauto\s+device\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g)) {
		const name = match[1];
		if (deviceMap.has(name)) continue;
		const dev = makeWorldDevice('@message', name);
		deviceMap.set(name, dev);
	}

	const message1 = deviceMap.get('message1');
	const links = [message1, ...blockDevices];
	const seen = new Set(links);
	for (const dev of deviceMap.values()) {
		if (!seen.has(dev)) {
			links.push(dev);
			seen.add(dev);
		}
	}

	const unitsBefore = [];
	const units = [];
	for (const spec of scenario.units) {
		// Live scenarios use tile coordinates; world units store pixels.
		const unit = makeUnit(spec.type ?? 'dagger', {
			...spec,
			x: Number(spec.x ?? 0) * 8,
			y: Number(spec.y ?? 0) * 8
		});
		units.push(unit);
		unitsBefore.push({ x: Number(spec.x ?? 0), y: Number(spec.y ?? 0) });
	}

	const initialFlags = {};
	if (Array.isArray(scenario.flags)) for (const name of scenario.flags) initialFlags[name] = true;
	const world = createWorld({
		width: Number(scenario.world?.width ?? 32),
		height: Number(scenario.world?.height ?? 32),
		seed: Number(annotationsOf(source, 'SEED')[0] ?? 1) || 1,
		devices: deviceMap,
		units,
		tiles: scenario.tiles,
		rules: scenario.rules,
		flags: initialFlags
	});
	world.devices = deviceMap;
	const namedDevices = Object.fromEntries(deviceMap.entries());

	// Optional processor placement (defaults to a logic processor at 5,5).
	const procSpec = scenario.processor ?? {};
	const procType = annotationsOf(source, 'PROCESSOR')[0]?.trim();
	const processorBlock = procType
		? blockTypeOf(procType).raw
		: blockTypeOf(procSpec.block ?? 'logic-processor').raw;
	const self = makeWorldDevice(processorBlock, procSpec.name ?? 'proc1', 0, {
		x: Number(procSpec.x ?? 5),
		y: Number(procSpec.y ?? 5)
	});
	// A processor is identified by its vars map; it is not a link target.
	namedDevices[self.name] = self;

	return {
		world,
		links,
		namedDevices,
		deviceMap,
		initialUnits: unitsBefore,
		processor: self
	};
}

function normalizedAccurateResult(proc, code, source, scenario = null) {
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
	const devices = {};
	const memories = {};
	const displays = {};
	const sourceDevices = scenario?.deviceMap ?? new Map();
	for (const [name, dev] of sourceDevices) {
		if (!dev || dev.kind !== 'device' || dev.vars instanceof Map) continue;
		devices[name] = deviceSnapshot(dev);
		if (Array.isArray(dev.cells) && dev.cells.length > 0) {
			memories[name] = [...dev.cells];
		}
		if (Array.isArray(dev.draws) && dev.draws.length) {
			displays[name] = { count: dev.draws.length, commands: dev.draws };
		}
	}
	// Messages flushed to a device even if it was created lazily.
	for (const [name, text] of Object.entries(messages)) {
		if (!devices[name]) {
			devices[name] = { block: 'message', x: 0, y: 0, team: 'sharded', enabled: true, config: null, message: text };
		} else if (devices[name].message === undefined) {
			devices[name].message = text;
		}
	}
	const world = scenario?.world;
	const units = (world?.units ?? []).map(unitSnapshot);
	const tiles = typeof world?.allTiles === 'function'
		? world.allTiles().map(({ x, y, tile }) => ({
			x, y,
			block: contentName(tile.block) ?? 'air',
			floor: contentName(tile.floor) ?? 'air',
			ore: contentName(tile.ore) ?? 'air',
			team: teamName(teamId(tile.team)),
			building: tile.building ? (tile.building.block?.name ?? 'building') : null
		}))
		: [];
	const flags = world?.flags instanceof Map
		? [...world.flags.entries()].filter(([, value]) => !!value).map(([name]) => name)
		: [];
	const rules = {};
	for (const [key, value] of Object.entries(world?.rules ?? {})) {
		if (value instanceof Set) rules[key] = [...value];
		else if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) rules[key] = value;
	}
	return {
		name: 'proc1',
		ok: !proc.trap,
		error: proc.trap ?? null,
		message,
		messages,
		textBuffer: proc.buffer ?? '',
		memories,
		memory: Object.values(memories)[0] ?? null,
		devices,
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
		displays,
		units,
		tiles,
		flags,
		rules,
		actions: proc.actionLog ?? [],
		state: {
			tick: world?.tick ?? proc.tick ?? 0,
			wave: world?.rules?.wave ?? 1,
			waveTime: world?.rules?.wavetime ?? 0,
			gameOver: false,
			time: proc.clockTimeMs?.() ?? 0
		},
		codeBytes: Buffer.byteLength(code, 'utf8')
	};
}

async function runAccurateTest(file, source, override) {
	const started = Date.now();
	const rel = path.relative(UNIT, file).replace(/\\/g, '/');
	let code = '';
	try {
		const preset = await loadPresetForSource(source);
		const sourceBlocks = parseMemoryBlocks(source);
		const presetBlocks = preset ? normalizePreset(preset).memoryBlocks : [];
		const noMemory = noMemoryRequested(source);
		if (noMemory && (sourceBlocks.length || presetBlocks.length)) {
			return {
				file: rel, backend: 'accurate', ok: false, ms: Date.now() - started,
				errors: ['NO-MEMORY conflicts with MEMORY block configuration']
			};
		}
		const blocks = noMemory ? [] : (sourceBlocks.length ? sourceBlocks : presetBlocks);
		const targetVersion = parseTargetVersion(source);
		const { result } = await compileLiveDetailed(source, { targetVersion, memoryBlocks: blocks });
		if (!result.success) {
			const errors = (result.errors ?? []).map(e => e.message ?? String(e));
			return { file: rel, backend: 'accurate', ok: false, ms: Date.now() - started, errors };
		}
		code = String(result.code ?? '');
		const scenario = buildAccurateWorld(source, preset, blocks);
		const initialUnits = scenario.initialUnits;
		const ticksValue = Number.parseInt(annotationsOf(source, 'TICKS')[0] ?? '', 10);
		const maxSteps = Number.parseInt(annotationsOf(source, 'MAX-STEPS')[0] ?? '', 10);
		const seed = Number.parseInt(annotationsOf(source, 'SEED')[0] ?? '', 10);
		const ipt = Number.parseInt(annotationsOf(source, 'IPT')[0] ?? '', 10);
		const options = {
			mode: 'accurate',
			accurate: true,
			printTerminator: '',
			links: scenario.links,
			devices: scenario.namedDevices,
			world: scenario.world,
			self: scenario.processor
		};
		if (Number.isInteger(ticksValue) && ticksValue >= 0) options.ticks = ticksValue;
		if (Number.isInteger(maxSteps) && maxSteps > 0) options.maxSteps = maxSteps;
		if (Number.isInteger(seed) && seed >= 0) options.seed = seed;
		if (Number.isInteger(ipt) && ipt > 0) options.ipt = ipt;
		const proc = runProgram(code, options);
		const resultSnapshot = normalizedAccurateResult(proc, code, source, scenario);
		const meta = { file, source, initialUnits, code };
		const failures = evaluateLiveAssertions(file, source, resultSnapshot, meta);
		return {
			file: rel,
			backend: 'accurate',
			ok: failures.length === 0,
			ms: Date.now() - started,
			errors: failures,
			instructions: proc.instructions.length,
			bytes: Buffer.byteLength(code, 'utf8'),
			memoryBlocks: blocks.map(b => b.name)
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
