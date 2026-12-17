/**
 * Live test runner backed by the real Mindustry logic engine.
 *
 * Usage (from `testers/unit_tests`):
 *   node ../tools/live.mjs                 run testers/unit_tests/live/
 *   node ../tools/live.mjs path/to/a.c ... run selected tests
 *   node ../tools/live.mjs --json          machine-readable output
 *   node ../tools/live.mjs --keep          keep generated scenario/result JSON
 *
 * The Java harness lives outside the MIT repository (default: sibling
 * `../mindustry-live-harness`, override with MINDUSTRY_LIVE_HARNESS).  It is
 * compiled into a temporary class directory using javac and the configured
 * Mindustry jar; neither the jar nor any Mindustry source is vendored here.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Compiler, defaultExtensions } from '../../mindc.js';
import { AttributeClass } from '../../mindcBase.js';
import { MemoryBlock } from '../../mindcGeneratorBase.js';
import { annotationsOf, annotationText, hasBareAnnotation } from './annotations.mjs';
import {
	loadPresetForSource,
	mergeNamed,
	noMemoryRequested,
	normalizePreset,
	parseMemoryBlocks,
	parseTargetVersion
} from './presets.mjs';

const TOOLS = import.meta.dirname ?? path.resolve('.');
const ROOT = path.resolve(TOOLS, '..', '..');
const UNIT = path.join(ROOT, 'testers', 'unit_tests');
const INCLUDE_ROOT = path.join(ROOT, 'include');

/* ------------------------------------------------------------------ *
 * Compiler helper (same include/extension wiring as runsim.mjs)
 * ------------------------------------------------------------------ */

const nodeFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
	const text = String(url ?? '');
	if (text.startsWith('/include/')) {
		const file = path.join(INCLUDE_ROOT, text.slice('/include/'.length));
		if (fs.existsSync(file)) {
			return new Response(fs.readFileSync(file, 'utf8'), { status: 200 });
		}
		return new Response('', { status: 404 });
	}
	return nodeFetch ? nodeFetch(url, options) : Promise.reject(new Error(`fetch is not available (${text})`));
};

const extensionCache = new Map();
async function loadNamedExtension(name) {
	if (extensionCache.has(name)) return extensionCache.get(name);
	const file = path.join(INCLUDE_ROOT, name);
	if (!fs.existsSync(file)) return null;
	const module = await import(pathToFileURL(file).href);
	extensionCache.set(name, module?.extension ?? null);
	return module?.extension ?? null;
}

async function collectExtensions(source) {
	const extensions = [];
	let text = String(source ?? '');
	for (const m of text.matchAll(/^[ \t]*#[ \t]*include[ \t]+"([^"]+\.js)"[ \t]*$/gm)) {
		const ext = await loadNamedExtension(m[1]);
		if (!ext) continue;
		extensions.push(ext);
		text = text.replace(m[0], `// (extension ${m[1]} loaded by the live test runner)`);
	}
	return { source: text, extensions };
}

export async function compileLiveDetailed(source, options = {}) {
	const config = new AttributeClass();
	config.setAttribute('targetVersion', options.targetVersion ?? 154.3);
	const { source: prepared, extensions } = await collectExtensions(source);
	const blocks = (options.memoryBlocks ?? []).map(b =>
		b instanceof MemoryBlock ? b : new MemoryBlock(b.name, b.size, b));
	const compiler = new Compiler(prepared, blocks, config,
		extensions.length ? [...defaultExtensions, ...extensions] : undefined);
	const log = console.log;
	console.log = () => {};
	let result;
	try {
		result = await compiler.compile();
	} finally {
		console.log = log;
	}
	return { compiler, result, prepared, blocks };
}

export async function compileLiveSource(source, options = {}) {
	const { result } = await compileLiveDetailed(source, options);
	if (!result.success) {
		throw new Error(result.errors.map(e => e.message ?? String(e)).join('\n'));
	}
	return String(result.code ?? '');
}

/* ------------------------------------------------------------------ *
 * Annotation parsing
 * ------------------------------------------------------------------ */

function splitTokens(text) {
	const tokens = [];
	let current = '';
	let quote = null;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\' && i + 1 < text.length) {
				current += text[++i];
			} else if (ch === quote) {
				quote = null;
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			continue;
		}
		if (/\s/.test(ch)) {
			if (current) {
				tokens.push(current);
				current = '';
			}
			continue;
		}
		current += ch;
	}
	if (current) tokens.push(current);
	return tokens;
}

function parseAssignments(text) {
	const out = {};
	for (const token of splitTokens(text)) {
		const eq = token.indexOf('=');
		if (eq < 0) {
			out[token] = true;
		} else {
			out[token.slice(0, eq)] = token.slice(eq + 1);
		}
	}
	return out;
}

function parseBool(value, fallback = false) {
	if (value === undefined) return fallback;
	const text = String(value).toLowerCase();
	return text === 'true' || text === '1' || text === 'yes' || text === 'on';
}

function parseNumber(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : value;
}

function parseScalar(value) {
	if (value === undefined) return value;
	const text = String(value);
	if (text === 'true') return true;
	if (text === 'false') return false;
	if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return Number(text);
	return text;
}

function parseArray(value) {
	if (!value) return [];
	return splitTokens(String(value).replace(/,/g, ' ')).map(parseScalar);
}

/** `copper:100,lead:20` -> `{ copper: 100, lead: 20 }`. */
function parseAmounts(value) {
	const out = {};
	if (!value) return out;
	for (const part of String(value).split(',')) {
		const piece = part.trim();
		if (!piece) continue;
		const colon = piece.lastIndexOf(':');
		const name = (colon >= 0 ? piece.slice(0, colon) : piece).trim().replace(/^@/, '');
		const amount = colon >= 0 ? Number(piece.slice(colon + 1)) : 0;
		if (!name) continue;
		out[name] = Number.isFinite(amount) ? amount : 0;
	}
	return out;
}

/** Whether a source file carries any live-world annotation. */
export function usesLiveAnnotations(source) {
	if (annotationsOf(source, 'LIVE').length) return true;
	if (hasBareAnnotation(source, 'LIVE-GRAPHICS')) return true;
	const markers = [
		'LIVE-DEVICE', 'LIVE-UNIT', 'LIVE-PROCESSOR', 'LIVE-PEER',
		'LIVE-LINK', 'LIVE-RULE', 'LIVE-TILE', 'LIVE-FLAG', 'LIVE-OBSERVE'
	];
	return markers.some(marker => annotationsOf(source, marker).length > 0);
}

function parseLiveTest(file, source) {
	const assignments = parseAssignments(annotationsOf(source, 'LIVE').join(' '));
	const ticks = Math.max(1, Number.parseInt(assignments.ticks, 10) || 4);
	const graphics = parseBool(assignments.graphics, hasBareAnnotation(source, 'LIVE-GRAPHICS'));
	const logicUpdate = parseBool(assignments.logicUpdate, true);
	const world = {};
	if (assignments.width !== undefined) world.width = Number.parseInt(assignments.width, 10);
	if (assignments.height !== undefined) world.height = Number.parseInt(assignments.height, 10);

	const devices = [];
	const deviceMap = new Map();
	for (const line of annotationsOf(source, 'LIVE-DEVICE')) {
		const a = parseAssignments(line);
		if (!a.name || !a.block) throw new Error(`LIVE-DEVICE needs name and block: ${line}`);
		const device = {
			name: a.name,
			block: a.block,
			x: Number.parseInt(a.x ?? '0', 10),
			y: Number.parseInt(a.y ?? '0', 10),
			team: a.team ?? 'sharded'
		};
		if (a.rotation !== undefined) device.rotation = Number.parseInt(a.rotation, 10);
		if (a.enabled !== undefined) device.enabled = parseBool(a.enabled);
		if (a.config !== undefined) device.config = parseScalar(a.config);
		if (a.text !== undefined) device.text = a.text;
		if (a.memory !== undefined) device.memory = parseArray(a.memory);
		if (a.health !== undefined) device.health = Number(a.health);
		if (a.items !== undefined) device.items = parseAmounts(a.items);
		if (a.liquids !== undefined) device.liquids = parseAmounts(a.liquids);
		devices.push(device);
		deviceMap.set(device.name, device);
	}

	const units = [];
	for (const line of annotationsOf(source, 'LIVE-UNIT')) {
		const a = parseAssignments(line);
		const unit = {
			type: a.type ?? 'dagger',
			team: a.team ?? 'sharded',
			x: Number.parseFloat(a.x ?? '0'),
			y: Number.parseFloat(a.y ?? '0')
		};
		for (const key of ['rotation', 'flag', 'health']) {
			if (a[key] !== undefined) unit[key] = Number.parseFloat(a[key]);
		}
		units.push(unit);
	}

	const rules = {};
	for (const line of annotationsOf(source, 'LIVE-RULE')) {
		const tokens = splitTokens(line);
		if (tokens.length < 2) throw new Error(`LIVE-RULE needs name and value: ${line}`);
		rules[tokens[0]] = parseScalar(tokens.slice(1).join(' '));
	}

	const tiles = [];
	for (const line of annotationsOf(source, 'LIVE-TILE')) {
		const a = parseAssignments(line);
		const tile = {
			x: Number.parseInt(a.x ?? '0', 10),
			y: Number.parseInt(a.y ?? '0', 10)
		};
		for (const key of ['block', 'floor', 'ore', 'team', 'rotation']) {
			if (a[key] !== undefined) tile[key] = key === 'rotation' ? Number.parseInt(a[key], 10) : a[key];
		}
		tiles.push(tile);
	}

	const flags = [];
	for (const line of annotationsOf(source, 'LIVE-FLAG')) {
		flags.push(...splitTokens(line.replace(/,/g, ' ')));
	}

	const observeRules = new Set();
	for (const line of annotationsOf(source, 'LIVE-OBSERVE')) {
		for (const name of splitTokens(line.replace(/,/g, ' '))) observeRules.add(name);
	}
	for (const line of annotationsOf(source, 'RULE')) {
		const field = splitTokens(line)[0];
		if (field) observeRules.add(field);
	}

	const processorOverrides = {};
	const procAssignments = annotationsOf(source, 'LIVE-PROCESSOR').join(' ');
	if (procAssignments) Object.assign(processorOverrides, parseAssignments(procAssignments));

	const links = new Map();
	for (const line of annotationsOf(source, 'LIVE-LINK')) {
		const tokens = splitTokens(line);
		if (tokens.length < 2) throw new Error(`LIVE-LINK needs processor and targets: ${line}`);
		links.set(tokens[0], tokens.slice(1));
	}

	const scenario = {
		name: path.basename(file, '.c'),
		ticks,
		graphics,
		logicUpdate,
		devices,
		units,
		processors: [],
		links,
		rules,
		tiles,
		flags,
		observeRules: [...observeRules],
		world
	};
	scenario._meta = {
		file,
		source,
		deviceMap,
		assignments,
		explicitTicks: assignments.ticks !== undefined,
		explicitGraphics: assignments.graphics !== undefined || hasBareAnnotation(source, 'LIVE-GRAPHICS'),
		explicitLogicUpdate: assignments.logicUpdate !== undefined,
		initialUnits: units.map(u => ({ ...u }))
	};
	return scenario;
}

/* ------------------------------------------------------------------ *
 * Scenario building
 * ------------------------------------------------------------------ */

function mainProcessor(overrides) {
	return {
		name: overrides.name ?? 'proc1',
		block: overrides.block ?? 'logic-processor',
		x: Number.parseInt(overrides.x ?? '5', 10),
		y: Number.parseInt(overrides.y ?? '5', 10),
		team: overrides.team ?? 'sharded',
		ipt: overrides.ipt !== undefined ? Number.parseInt(overrides.ipt, 10) : undefined,
		code: overrides.code,
		codeFile: overrides.codeFile
	};
}

export async function buildLiveScenario(testPath) {
	const source = fs.readFileSync(testPath, 'utf8');
	const rawPreset = await loadPresetForSource(source);
	const preset = rawPreset ? normalizePreset(rawPreset) : null;
	const scenario = parseLiveTest(testPath, source);
	const dir = path.dirname(testPath);

	// Apply reusable `// WORLD: name` defaults; explicit annotations win.
	if (preset) {
		if (!scenario._meta.explicitTicks && preset.ticks !== undefined) {
			scenario.ticks = Math.max(1, Number.parseInt(preset.ticks, 10) || 4);
		}
		if (!scenario._meta.explicitGraphics && preset.graphics !== undefined) {
			scenario.graphics = parseBool(preset.graphics, scenario.graphics);
		}
		if (!scenario._meta.explicitLogicUpdate && preset.logicUpdate !== undefined) {
			scenario.logicUpdate = parseBool(preset.logicUpdate, scenario.logicUpdate);
		}
		for (const key of ['width', 'height']) {
			if (scenario.world[key] === undefined && preset.world?.[key] !== undefined) {
				scenario.world[key] = Number.parseInt(preset.world[key], 10);
			}
		}
		scenario.devices = mergeNamed(preset.devices, scenario.devices);
		scenario.units = [...preset.units, ...scenario.units];
		scenario.rules = { ...preset.rules, ...scenario.rules };
		scenario.tiles = [...preset.tiles, ...scenario.tiles];
		scenario.flags = [...new Set([...preset.flags, ...scenario.flags])];
		scenario.observeRules = [...new Set([...preset.observeRules, ...scenario.observeRules])];
		for (const [name, targets] of preset.links) {
			if (!scenario.links.has(name)) scenario.links.set(name, [...targets]);
		}
		scenario._meta.initialUnits = scenario.units.map(u => ({ ...u }));
	}

	const sourceBlocks = parseMemoryBlocks(source);
	const presetBlocks = preset?.memoryBlocks ?? [];
	const noMemory = noMemoryRequested(source);
	if (noMemory && (sourceBlocks.length || presetBlocks.length)) {
		throw new Error('NO-MEMORY conflicts with MEMORY block configuration');
	}
	const blocks = noMemory ? [] : (sourceBlocks.length ? sourceBlocks : presetBlocks);
	const targetVersion = parseTargetVersion(source);

	const overrides = { ...(preset?.processor ?? {}) };
	const procAssignments = annotationsOf(source, 'LIVE-PROCESSOR').join(' ');
	if (procAssignments) Object.assign(overrides, parseAssignments(procAssignments));
	const proc = mainProcessor(overrides);
	proc.code = await compileLiveSource(source, { targetVersion, memoryBlocks: blocks });

	const processors = [];
	const links = new Map();
	for (const [name, targets] of scenario.links) links.set(name, targets);

	// Peers first, then main. The main processor keeps `proc1` unless overridden.
	for (const line of annotationsOf(source, 'LIVE-PEER')) {
		const a = parseAssignments(line);
		if (!a.name || !a.file) throw new Error(`LIVE-PEER needs name and file: ${line}`);
		const peerPath = path.resolve(dir, a.file);
		const peerSource = fs.readFileSync(peerPath, 'utf8');
		const peerSourceBlocks = annotationsOf(peerSource, 'MEMORY').length
			? parseMemoryBlocks(peerSource) : blocks;
		const peerNoMemory = noMemoryRequested(peerSource);
		const peerBlocks = peerNoMemory ? [] : peerSourceBlocks;
		const peerVersion = parseTargetVersion(peerSource, targetVersion);
		const peer = {
			name: a.name,
			block: a.block ?? 'logic-processor',
			x: Number.parseInt(a.x ?? '5', 10),
			y: Number.parseInt(a.y ?? '5', 10),
			team: a.team ?? 'sharded',
			code: await compileLiveSource(peerSource, { targetVersion: peerVersion, memoryBlocks: peerBlocks })
		};
		if (a.ipt !== undefined) peer.ipt = Number.parseInt(a.ipt, 10);
		processors.push(peer);
	}
	processors.push(proc);

	// Auto-link all declared devices for processors without explicit links.
	const deviceNames = scenario.devices.map(d => d.name);
	for (const p of processors) {
		p.links = links.get(p.name) ?? [...deviceNames];
		if (!p.links.length) delete p.links;
	}

	const out = {
		name: scenario.name,
		ticks: scenario.ticks,
		graphics: scenario.graphics,
		logicUpdate: scenario.logicUpdate,
		world: scenario.world,
		rules: scenario.rules,
		tiles: scenario.tiles,
		flags: scenario.flags,
		devices: scenario.devices,
		units: scenario.units,
		processors,
		observeRules: scenario.observeRules
	};
	scenario._meta.code = proc.code;
	scenario._meta.memoryBlocks = blocks;
	scenario._meta.targetVersion = targetVersion;
	scenario._meta.initialUnits = scenario.units.map(u => ({ ...u }));
	return { scenario: out, meta: scenario._meta };
}

/* ------------------------------------------------------------------ *
 * Harness discovery and invocation
 * ------------------------------------------------------------------ */

function firstExisting(candidates) {
	for (const candidate of candidates) {
		if (candidate && fs.existsSync(candidate)) return candidate;
	}
	return null;
}

export function locateRuntime() {
	const harnessDir = firstExisting([
		process.env.MINDUSTRY_LIVE_HARNESS,
		path.resolve(ROOT, '..', 'mindustry-live-harness')
	]);
	if (!harnessDir) throw new Error('live harness directory not found; set MINDUSTRY_LIVE_HARNESS');
	const source = path.join(harnessDir, 'LiveHarness.java');
	if (!fs.existsSync(source)) throw new Error(`LiveHarness.java not found in ${harnessDir}`);

	const home = process.env.MINDUSTRY_HOME;
	const jar = firstExisting([
		process.env.MINDUSTRY_JAR,
		home ? path.join(home, 'jre', 'desktop.jar') : null,
		'D:\\Applications\\Mindustry\\latest\\jre\\desktop.jar',
		'D:\\Applications\\Mindustry\\latest\\desktop.jar'
	]);
	if (!jar) throw new Error('Mindustry desktop.jar not found; set MINDUSTRY_JAR or MINDUSTRY_HOME');

	const bundledJava = path.resolve(path.dirname(jar), 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
	const java = firstExisting([
		process.env.MINDUSTRY_JAVA,
		bundledJava,
		'java'
	]);
	if (!java) throw new Error('Java runtime not found; set MINDUSTRY_JAVA');

	const javac = process.env.MINDUSTRY_JAVAC || 'javac';
	const cacheDir = path.join(os.tmpdir(), 'mindc-live-harness-classes');
	const stampFile = path.join(cacheDir, 'stamp.txt');
	const classFile = path.join(cacheDir, 'LiveHarness.class');
	const stamp = `${source}:${fs.statSync(source).mtimeMs}:${jar}\n`;
	let cached = false;
	if (fs.existsSync(classFile) && fs.existsSync(stampFile)) {
		cached = fs.readFileSync(stampFile, 'utf8') === stamp;
	}
	if (!cached) {
		fs.mkdirSync(cacheDir, { recursive: true });
		const compile = spawnSync(javac, ['-cp', jar, '-d', cacheDir, source], { encoding: 'utf8' });
		if (compile.status !== 0) {
			throw new Error(`failed to compile LiveHarness.java with ${javac}:\n${compile.stderr || compile.stdout}`);
		}
		fs.writeFileSync(stampFile, stamp);
	}
	return { harnessDir, jar, java, cacheDir, source };
}

export function runHarness(runtime, scenarios) {
	const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mindc-live-'));
	const scenariosFile = path.join(work, 'scenarios.json');
	const resultsFile = path.join(work, 'results.json');
	const dataDir = path.join(work, 'data');
	fs.mkdirSync(dataDir, { recursive: true });
	fs.writeFileSync(scenariosFile, JSON.stringify({ scenarios: scenarios.map(s => s.scenario) }, null, 2));
	const started = Date.now();
	const proc = spawnSync(runtime.java, [
		'-cp', `${runtime.jar}${path.delimiter}${runtime.cacheDir}`,
		'LiveHarness', scenariosFile, resultsFile
	], {
		cwd: work,
		encoding: 'utf8',
		timeout: 120000,
		maxBuffer: 16 * 1024 * 1024,
		env: {
			...process.env,
			MINDUSTRY_JAR: runtime.jar,
			MINDUSTRY_HARNESS_DATA: dataDir
		}
	});
	if (proc.status !== 0) {
		const detail = [proc.stdout, proc.stderr].filter(Boolean).join('\n').trim();
		throw new Error(`LiveHarness exited with ${proc.status}${detail ? `:\n${detail}` : ''}`);
	}
	if (!fs.existsSync(resultsFile)) {
		throw new Error('LiveHarness did not write results.json');
	}
	const output = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
	return {
		output,
		work,
		scenariosFile,
		resultsFile,
		wallMs: Date.now() - started
	};
}

/* ------------------------------------------------------------------ *
 * Assertions
 * ------------------------------------------------------------------ */

function parseExpected(value) {
	const text = String(value).trim();
	if (text === 'true') return true;
	if (text === 'false') return false;
	if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return Number(text);
	return text;
}

function valueEquals(actual, expected, tolerance = 1e-9) {
	if (expected === true || expected === false) {
		if (typeof actual === 'boolean') return actual === expected;
		if (typeof actual === 'number') return (actual !== 0) === expected;
		if (typeof actual === 'string') return parseBool(actual) === expected;
		return false;
	}
	if (typeof expected === 'number') {
		if (typeof actual === 'number') return Math.abs(actual - expected) <= tolerance;
		if (typeof actual === 'string' && actual.trim() !== '') {
			const n = Number(actual);
			return Number.isFinite(n) && Math.abs(n - expected) <= tolerance;
		}
		return false;
	}
	return String(actual ?? '') === String(expected);
}

function selectorMatches(units, selector) {
	if (/^\d+$/.test(selector)) {
		const index = Number.parseInt(selector, 10);
		return units[index] ? [units[index]] : [];
	}
	return units.filter(u => u.type === selector || String(u.team) === selector);
}

/** Resolve `items.copper` style dotted paths against a snapshot object. */
function propertyAt(object, path) {
	let value = object;
	for (const part of String(path ?? '').split('.')) {
		if (value === null || value === undefined) return undefined;
		value = value[part];
	}
	return value;
}

function evaluateCodeShapeAnnotations(source, code, fail) {
	const lines = String(code ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
	for (const pattern of annotationsOf(source, 'EMIT')) {
		let re;
		try { re = new RegExp(pattern); } catch {
			fail(`bad EMIT regex: ${pattern}`);
			continue;
		}
		if (!lines.some(line => re.test(line))) fail(`EMIT not found: /${pattern}/`);
	}
	for (const pattern of annotationsOf(source, 'EMIT-NOT')) {
		let re;
		try { re = new RegExp(pattern); } catch {
			fail(`bad EMIT-NOT regex: ${pattern}`);
			continue;
		}
		const hit = lines.find(line => re.test(line));
		if (hit) fail(`EMIT-NOT matched: /${pattern}/ -> ${hit}`);
	}
}

export function evaluateLiveAssertions(testPath, source, result, meta) {
	const failures = [];
	const fail = (message) => failures.push(message);
	const messages = result.messages ?? {};
	const resultDevices = result.devices ?? {};
	const resultMemories = result.memories ?? {};
	const resultProcessors = result.processors ?? {};
	const unitList = result.units ?? [];
	const displays = result.displays ?? {};
	const rules = result.rules ?? {};
	const state = result.state ?? {};
	const tiles = result.tiles ?? [];
	const flags = result.flags ?? [];
	const actions = Array.isArray(result.actions) ? result.actions.map(String) : [];

	evaluateCodeShapeAnnotations(source, meta?.code ?? result.code ?? '', fail);

	let actionCursor = 0;
	for (const pattern of annotationsOf(source, 'ACTION')) {
		let re;
		try { re = new RegExp(pattern); } catch {
			fail(`bad ACTION regex: ${pattern}`);
			continue;
		}
		let found = -1;
		for (let i = actionCursor; i < actions.length; i++) {
			if (re.test(actions[i])) { found = i; break; }
		}
		if (found < 0) {
			fail(`ACTION not found from index ${actionCursor}: /${pattern}/ in ${JSON.stringify(actions.slice(actionCursor))}`);
		} else {
			actionCursor = found + 1;
		}
	}
	for (const line of annotationsOf(source, 'ACTION-COUNT')) {
		const expected = Number.parseInt(splitTokens(line)[0], 10);
		if (expected !== actions.length) {
			fail(`ACTION-COUNT wanted ${expected} got ${actions.length}`);
		}
	}

	for (const expected of annotationsOf(source, 'EXPECT')) {
		const actual = result.message ?? '';
		if (actual !== expected) fail(`EXPECT wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
	}
	for (const expected of annotationsOf(source, 'EXPECT-BUFFER')) {
		const actual = result.textBuffer ?? '';
		if (actual !== expected) fail(`EXPECT-BUFFER wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
	}
	for (const line of annotationsOf(source, 'EXPECT-BUFFER-NAMED')) {
		const [name, ...rest] = splitTokens(line);
		const expected = rest.join(' ');
		const actual = resultProcessors[name]?.textBuffer ?? '';
		if (actual !== expected) {
			fail(`EXPECT-BUFFER-NAMED ${name} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
		}
	}
	for (const line of annotationsOf(source, 'EXPECT-APPROX')) {
		const values = splitTokens(line).map(Number);
		if (values.length < 2) {
			fail(`EXPECT-APPROX needs tolerance and at least one value: ${line}`);
			continue;
		}
		const tolerance = values[0];
		const expected = values.slice(1);
		const actual = String(result.message ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
		if (actual.length !== expected.length) {
			fail(`EXPECT-APPROX wanted ${expected.length} numbers got ${actual.length}: ${JSON.stringify(result.message)}`);
			continue;
		}
		for (let i = 0; i < expected.length; i++) {
			if (!Number.isFinite(actual[i]) || Math.abs(actual[i] - expected[i]) > tolerance) {
				fail(`EXPECT-APPROX [${i}] wanted ${expected[i]}±${tolerance} got ${actual[i]}`);
			}
		}
	}

	for (const line of annotationsOf(source, 'MESSAGE')) {
		const tokens = splitTokens(line);
		const name = tokens.shift();
		const expr = tokens.join(' ');
		const actual = messages[name] ?? '';
		if (!new RegExp(`^(?:${expr})$`).test(String(actual))) {
			fail(`MESSAGE ${name} wanted /${expr}/ got ${JSON.stringify(actual)}`);
		}
	}
	for (const line of annotationsOf(source, 'DEVICE')) {
		const [name, rawProp, rawExpected] = splitTokens(line);
		const prop = String(rawProp ?? '').replace(/^@/, '');
		const actual = propertyAt(resultDevices[name], prop);
		const expected = parseExpected(rawExpected);
		if (!valueEquals(actual, expected)) {
			fail(`DEVICE ${name}.${prop} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
		}
	}
	for (const marker of ['MEM', 'SHARED']) {
		for (const line of annotationsOf(source, marker)) {
			const [block, indexText, rawExpected] = splitTokens(line);
			const index = Number.parseInt(indexText, 10);
			const actual = resultMemories[block]?.[index];
			const expected = parseExpected(rawExpected);
			if (!valueEquals(actual, expected)) {
				fail(`${marker} ${block}[${index}] wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
			}
		}
	}
	for (const line of annotationsOf(source, 'UNIT-FLAG')) {
		const [selector, rawExpected] = splitTokens(line);
		const expected = parseExpected(rawExpected);
		const matching = selectorMatches(unitList, selector);
		if (!matching.some(u => valueEquals(u.flag, expected))) {
			fail(`UNIT-FLAG ${selector} wanted ${JSON.stringify(expected)} got ${JSON.stringify(matching.map(u => u.flag))}`);
		}
	}
	for (const line of annotationsOf(source, 'UNIT-CONTROLLED')) {
		const [selector, rawExpected] = splitTokens(line);
		const expected = parseBool(rawExpected);
		const matching = selectorMatches(unitList, selector);
		if (!matching.some(u => u.controlled === expected)) {
			fail(`UNIT-CONTROLLED ${selector} wanted ${expected} got ${JSON.stringify(matching.map(u => u.controlled))}`);
		}
	}
	for (const line of annotationsOf(source, 'UNIT-MOVED')) {
		const selector = splitTokens(line)[0] ?? '0';
		let moved = false;
		for (let i = 0; i < unitList.length; i++) {
			const u = unitList[i];
			if (!(u.type === selector || selector === String(i) || selector === '0')) continue;
			const initial = meta.initialUnits[i];
			if (!initial) continue;
			if (Math.abs(u.x - initial.x * 8) > 1e-6 || Math.abs(u.y - initial.y * 8) > 1e-6) {
				moved = true;
				break;
			}
		}
		if (!moved) fail(`UNIT-MOVED ${selector} expected a moved unit`);
	}
	for (const line of annotationsOf(source, 'UNIT')) {
		const [selector, field, rawExpected] = splitTokens(line);
		const expected = parseExpected(rawExpected);
		const matching = selectorMatches(unitList, selector);
		const values = matching.map(u => propertyAt(u, field));
		if (!values.some(value => valueEquals(value, expected))) {
			fail(`UNIT ${selector}.${field} wanted ${JSON.stringify(expected)} got ${JSON.stringify(values)}`);
		}
	}
	for (const line of annotationsOf(source, 'UNIT-APPROX')) {
		const [selector, field, toleranceText, rawExpected] = splitTokens(line);
		const tolerance = Number(toleranceText);
		const expected = Number(rawExpected);
		const matching = selectorMatches(unitList, selector);
		const values = matching.map(u => propertyAt(u, field));
		if (!values.some(value => typeof value === 'number' && Number.isFinite(value) &&
			Math.abs(value - expected) <= tolerance)) {
			fail(`UNIT-APPROX ${selector}.${field} wanted ${expected}±${tolerance} got ${JSON.stringify(values)}`);
		}
	}
	for (const line of annotationsOf(source, 'UNIT-COUNT')) {
		const expected = Number.parseInt(splitTokens(line)[0], 10);
		if (unitList.length !== expected) fail(`UNIT-COUNT wanted ${expected} got ${unitList.length}`);
	}
	for (const line of annotationsOf(source, 'DISPLAY')) {
		const tokens = splitTokens(line);
		const name = tokens.shift();
		const kind = tokens.shift();
		const info = displays[name];
		if (!info) {
			fail(`DISPLAY ${name}: no display snapshot`);
			continue;
		}
		if (kind === 'count') {
			const expected = Number(tokens[0]);
			if (info.count !== expected) fail(`DISPLAY ${name} count wanted ${expected} got ${info.count}`);
		} else if (kind === 'types') {
			const expected = tokens.join(',').split(',').filter(Boolean).map(Number);
			const actual = (info.commands ?? []).map(c => c.type);
			if (JSON.stringify(actual) !== JSON.stringify(expected)) {
				fail(`DISPLAY ${name} types wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
			}
		} else if (kind === 'command') {
			const [indexText, field, rawExpected] = tokens;
			const command = info.commands?.[Number.parseInt(indexText, 10)];
			const actual = command?.[field];
			const expected = parseExpected(rawExpected);
			if (!valueEquals(actual, expected)) {
				fail(`DISPLAY ${name} command[${indexText}].${field} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
			}
		} else {
			fail(`unknown DISPLAY assertion kind: ${kind}`);
		}
	}
	for (const line of annotationsOf(source, 'RULE')) {
		const [field, rawExpected] = splitTokens(line);
		const actual = rules[field];
		const expected = parseExpected(rawExpected);
		if (!valueEquals(actual, expected)) {
			fail(`RULE ${field} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
		}
	}
	for (const line of annotationsOf(source, 'STATE')) {
		const [field, rawExpected] = splitTokens(line);
		const actual = state[field];
		const expected = parseExpected(rawExpected);
		if (!valueEquals(actual, expected)) {
			fail(`STATE ${field} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
		}
	}
	for (const line of annotationsOf(source, 'FLAG')) {
		const [name, rawExpected] = splitTokens(line);
		const expected = parseBool(rawExpected);
		const actual = flags.includes(name);
		if (actual !== expected) fail(`FLAG ${name} wanted ${expected} got ${actual}`);
	}
	for (const line of annotationsOf(source, 'TILE')) {
		const [xText, yText, prop, rawExpected] = splitTokens(line);
		const x = Number.parseInt(xText, 10);
		const y = Number.parseInt(yText, 10);
		const tile = tiles.find(t => t.x === x && t.y === y);
		const actual = tile?.[prop];
		const expected = parseExpected(rawExpected);
		if (!valueEquals(actual, expected)) {
			fail(`TILE ${x},${y}.${prop} wanted ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
		}
	}
	for (const line of annotationsOf(source, 'SIZE-MAX')) {
		const max = Number.parseInt(splitTokens(line)[0], 10);
		const counts = Object.values(resultProcessors).map(p => p.instructions ?? 0);
		const actual = counts.length ? Math.max(...counts) : 0;
		if (!(actual <= max)) fail(`SIZE-MAX wanted <= ${max} got ${actual}`);
	}
	for (const line of annotationsOf(source, 'LIVE-EXPECT-ERROR')) {
		if (result.ok !== false || !String(result.error ?? '').includes(line)) {
			fail(`LIVE-EXPECT-ERROR expected failure containing ${JSON.stringify(line)} got ok=${result.ok} error=${result.error}`);
		}
	}
	if (annotationsOf(source, 'LIVE-EXPECT-ERROR').length === 0 && result.ok !== true) {
		fail(`harness error: ${result.error ?? 'unknown error'}`);
	}
	return failures;
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function collectTests(inputs) {
	const files = [];
	const addFile = file => {
		const abs = path.resolve(file);
		if (!fs.existsSync(abs)) throw new Error(`test not found: ${file}`);
		if (!files.includes(abs)) files.push(abs);
	};
	const walk = dir => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name === 'peers' || entry.name === 'worlds' || entry.name.startsWith('.')) continue;
				walk(full);
			} else if (entry.name.endsWith('.c')) {
				addFile(full);
			}
		}
	};
	if (!inputs.length) {
		const defaultDir = path.join(UNIT, 'live');
		if (fs.existsSync(defaultDir)) walk(defaultDir);
	} else {
		for (const input of inputs) {
			const abs = path.resolve(input);
			if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs);
			else addFile(input);
		}
	}
	return files.sort();
}

async function main() {
	const args = process.argv.slice(2);
	const json = args.includes('--json');
	const keep = args.includes('--keep');
	const allowMissing = args.includes('--allow-missing');
	const inputs = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--json' || arg === '--keep' || arg === '--allow-missing') continue;
		if (arg === '--help' || arg === '-h') {
			console.log('usage: node live.mjs [--json] [--keep] [--allow-missing] [test.c|dir ...]');
			return;
		}
		if (arg === '--harness') {
			process.env.MINDUSTRY_LIVE_HARNESS = args[++i];
			continue;
		}
		if (arg === '--jar') {
			process.env.MINDUSTRY_JAR = args[++i];
			continue;
		}
		inputs.push(arg);
	}
	const files = collectTests(inputs);
	if (!files.length) {
		console.error('no live tests found');
		process.exitCode = 1;
		return;
	}

	let runtime;
	try {
		runtime = locateRuntime();
	} catch (error) {
		if (allowMissing) {
			console.log(`skipped live tests: ${error.message}`);
			return;
		}
		console.error(`live runtime unavailable: ${error.message}`);
		process.exitCode = 1;
		return;
	}

	let built;
	try {
		built = [];
		for (const file of files) built.push({ file, ...(await buildLiveScenario(file)) });
	} catch (error) {
		console.error(`live test build failed: ${error.message}`);
		process.exitCode = 1;
		return;
	}

	let run;
	try {
		run = runHarness(runtime, built);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
		return;
	}

	const byName = new Map(run.output.results.map(r => [r.name, r]));
	const reports = [];
	let passed = 0;
	let failed = 0;
	for (const test of built) {
		const result = byName.get(test.scenario.name);
		const source = test.meta.source;
		const failures = result
			? evaluateLiveAssertions(test.file, source, result, test.meta)
			: ['harness returned no result for scenario'];
		const rel = path.relative(UNIT, test.file).replace(/\\/g, '/');
		if (failures.length === 0) {
			passed++;
			reports.push({ file: rel, ok: true, ms: result?.elapsedMs ?? 0, instructions: result?.processors?.proc1?.instructions ?? 0 });
			if (!json) console.log(`ok   ${rel}  [${result?.processors?.proc1?.instructions ?? 0} instr, ${Math.round(result?.elapsedMs ?? 0)}ms]`);
		} else {
			failed++;
			reports.push({ file: rel, ok: false, errors: failures, ms: result?.elapsedMs ?? 0 });
			if (!json) {
				console.log(`FAIL ${rel}`);
				for (const failure of failures) console.log(`     ${failure}`);
			}
		}
	}

	if (keep) {
		const saved = path.join(os.tmpdir(), `mindc-live-kept-${process.pid}`);
		fs.mkdirSync(saved, { recursive: true });
		fs.copyFileSync(run.scenariosFile, path.join(saved, 'scenarios.json'));
		fs.copyFileSync(run.resultsFile, path.join(saved, 'results.json'));
		if (!json) console.log(`kept ${saved}`);
	}
	if (json) {
		console.log(JSON.stringify({
			passed,
			failed,
			wallMs: run.wallMs,
			javaMs: Math.round(run.output.elapsedMs ?? 0),
			results: reports
		}, null, 2));
	} else {
		console.log(`live: ${passed} passed, ${failed} failed (java ${Math.round(run.output.elapsedMs ?? 0)}ms, wall ${run.wallMs}ms)`);
	}
	if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')) {
	await main();
}
