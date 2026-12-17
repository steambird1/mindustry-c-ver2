/**
 * A simulator for the Mindustry Logic machine language emitted by Mindustry-C.
 *
 * It executes the compiled program instruction by instruction and records what
 * the program prints, so that the correctness of an optimisation can be checked
 * by RUNNING the program instead of by looking at the code.
 *
 * Usage:  node sim.mjs program.mlog [links.json]
 */

import fs from 'fs';
import { objectList, liquidList, unitList, buildingList } from '../../mindcBase.js';
import {
	CONTENT_BY_RAW,
	TEAM_IDS,
	DeterministicRandom,
	contentFor,
	noise2d
} from './world.mjs';

/* ------------------------------------------------------------------ *
 * Small helpers shared by the accurate execution model
 * ------------------------------------------------------------------ */

const ACCESS_OBJECTS = new Map();
const TEAM_OBJECTS = new Map();

function accessObject(name) {
	const raw = name.startsWith('@') ? name : `@${name}`;
	let value = ACCESS_OBJECTS.get(raw);
	if (!value) {
		value = Object.freeze({ kind: 'access', raw, name: raw.slice(1) });
		ACCESS_OBJECTS.set(raw, value);
	}
	return value;
}

function teamObject(nameOrId) {
	const key = typeof nameOrId === 'string' ? nameOrId.replace(/^@/, '').toLowerCase() : nameOrId;
	const id = typeof key === 'number' ? key : (TEAM_IDS[key] ?? 0);
	const name = Object.keys(TEAM_IDS).find(k => TEAM_IDS[k] === id) ?? 'derelict';
	let value = TEAM_OBJECTS.get(id);
	if (!value) {
		value = Object.freeze({ kind: 'team', id, name, raw: `@${name}` });
		TEAM_OBJECTS.set(id, value);
	}
	return value;
}

function isObjectValue(value) {
	return value === null || typeof value === 'string' || typeof value === 'object';
}

/** Java `(long)double` conversion: truncate toward zero, saturate, NaN -> 0. */
function toJavaLong(value) {
	if (Number.isNaN(value)) return 0n;
	if (value >= 9223372036854775807) return 0x7fffffffffffffffn;
	if (value <= -9223372036854775808) return -0x8000000000000000n;
	return BigInt(Math.trunc(value));
}

/** Java `long` result converted back to the `double` held by an LVar. */
function fromJavaLong(value) {
	return Number(BigInt.asIntN(64, value));
}

/** Java `Math.round(double)`. */
function javaRound(value) {
	if (Number.isNaN(value)) return 0;
	if (value >= 9223372036854775807) return 9223372036854775807;
	if (value <= -9223372036854775808) return -9223372036854775808;
	return Math.floor(value + 0.5);
}

/** Approximate Java `Double.toString(double)` for values PrintI emits raw. */
function javaDoubleString(value) {
	if (Number.isNaN(value)) return 'NaN';
	if (value === Infinity) return 'Infinity';
	if (value === -Infinity) return '-Infinity';
	if (Object.is(value, -0)) return '-0.0';
	if (value === 0) return '0.0';
	const abs = Math.abs(value);
	if (abs >= 1e7 || abs < 1e-3) {
		const parts = value.toExponential().split('e');
		let mantissa = parts[0];
		if (!mantissa.includes('.')) mantissa += '.0';
		return `${mantissa}E${Number(parts[1])}`;
	}
	let text = String(value);
	if (!text.includes('.')) text += '.0';
	return text;
}

function printNumberString(value) {
	const rounded = javaRound(value);
	if (Math.abs(value - rounded) < 0.00001) {
		if (Number.isFinite(value) && Number.isInteger(value) && Math.abs(value) > 9007199254740992) {
			return BigInt(value).toString();
		}
		return String(rounded);
	}
	return javaDoubleString(value);
}

/* ------------------------------------------------------------------ *
 * Content tables (the @constants the processor knows about)
 * ------------------------------------------------------------------ */
const CONTENT_TABLES = {
	item: objectList,
	liquid: liquidList,
	unit: unitList,
	block: buildingList
};

const NAME_OF = new Map();
/** `@name` -> numeric content id, mirroring `logicids.dat` */
const ID_OF = new Map();
for (const list of Object.values(CONTENT_TABLES)) {
	for (const entry of list) NAME_OF.set(entry, entry.slice(1));
}
for (const [category, list] of Object.entries(CONTENT_TABLES)) {
	list.forEach((entry, index) => ID_OF.set(entry, index));
}

/**
 * The id of a `@name` content, or null when the simulator does not know it.
 *
 * @param {string} name
 * @returns {number?}
 */
export function contentIdOf(name) {
	return ID_OF.has(name) ? ID_OF.get(name) : null;
}

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */
function tokenize(line) {
	const tokens = [];
	let i = 0;
	while (i < line.length) {
		while (i < line.length && /\s/.test(line[i])) i++;
		if (i >= line.length) break;
		if (line[i] === '"') {
			let j = i + 1, s = '';
			while (j < line.length && line[j] !== '"') {
				if (line[j] === '\\') { j++; s += (line[j] === 'n') ? '\n' : line[j]; }
				else s += line[j];
				j++;
			}
			tokens.push({ string: s });
			i = j + 1;
		} else {
			let j = i;
			while (j < line.length && !/\s/.test(line[j])) j++;
			tokens.push({ raw: line.slice(i, j) });
			i = j;
		}
	}
	return tokens;
}

/**
 * Strip a leading comment and trailing comment from a line.
 */
function clean(line) {
	const hash = line.indexOf('#');
	if (hash >= 0) {
		// A '#' inside a string is not a comment; be conservative
		const quotes = (line.slice(0, hash).match(/"/g) ?? []).length;
		if (quotes % 2 === 0) line = line.slice(0, hash);
	}
	return line.trim();
}

export function parseProgram(text) {
	const instructions = [];
	text.split('\n').forEach(rawLine => {
		const line = clean(rawLine);
		if (!line) return;
		const tokens = tokenize(line);
		if (tokens.length === 0) return;
		const op = tokens[0].raw;
		// A bare `name:` would be a label; this compiler does not emit any, but
		// accept them so hand written programs work too.
		if (tokens.length === 1 && op.endsWith(':')) return;
		instructions.push({ op, args: tokens.slice(1), text: line, index: instructions.length });
	});
	return instructions;
}

/* ------------------------------------------------------------------ *
 * Devices
 * ------------------------------------------------------------------ */
let nextDeviceId = 1;

export function makeDevice(type, name, cells = 0) {
	const dev = {
		kind: 'device',
		type,
		name,
		id: nextDeviceId++,
		cells: new Array(Math.max(cells, 0)).fill(0)
	};
	/*
	Another processor has variables of its own: that is exactly what makes
	`read x processor1 "name"` different from reading this one.
	*/
	if (String(type).includes('processor')) dev.vars = new Map();
	return dev;
}

/**
 * Whether a value is a processor building (this one, or another one).
 * @param {any} device
 * @returns {boolean}
 */
function isProcessor(device) {
	return !!device && (device.kind === 'processor' || (device.vars instanceof Map));
}

/**
 * The default link layout: a message board first (so the link scanner has to
 * skip it), then the memory blocks the compiler was given.
 */
export function defaultLinks(memoryBlocks) {
	const links = [makeDevice('@message', 'message1')];
	for (const block of memoryBlocks) links.push(makeDevice('@memory-cell', block.name, block.size));
	return links;
}

/* ------------------------------------------------------------------ *
 * The processor
 * ------------------------------------------------------------------ */
export class Processor {
	/**
	 * @param {any[]} instructions
	 * @param {{links?: any[], devices?: Record<string, any>, maxSteps?: number}} [options]
	 */
	constructor(instructions, options = {}) {
		this.instructions = instructions;
		this.mode = options.mode ?? (options.accurate ? 'accurate' : 'legacy');
		this.accurate = this.mode === 'accurate';
		/*
		`options.self`: a processor building whose `vars` ARE this program's
		registers. That is what makes two programs able to see each other: the
		second one reads and writes the very same map.
		*/
		this.self = options.self ?? null;
		this.regs = this.self?.vars ?? new Map();
		this.links = options.links ?? [];
		this.namedDevices = options.devices ?? {};
		this.maxSteps = options.maxSteps ?? 2_000_000;
		this.printTerminator = options.printTerminator ?? (this.accurate ? '' : '\n');
		this.buffer = '';
		this.lines = [];
		this.draws = [];
		this.steps = 0;
		this.pc = 0;
		this.halted = false;
		this.stopped = false;
		this.ended = false;
		this.trap = null;
		// Accurate execution model state (kept dormant in legacy mode)
		this.world = options.world ?? null;
		/*
		When a single processor owns a world (the stdlib accurate runner),
		the world clock advances once per processor tick. Callers that drive
		several processors with one world can turn this off and advance the
		world themselves.
		*/
		this.worldClockOwner = options.worldClockOwner ?? true;
		this.actionLog = [];
		this.seed = options.seed ?? 1;
		this.rng = options.rng ?? new DeterministicRandom(this.seed);
		const selfType = String(this.self?.type ?? '');
		const typeName = selfType.includes('micro') ? 'micro'
			: selfType.includes('hyper') ? 'hyper'
			: selfType.includes('world') ? 'world'
			: 'logic';
		const typeIpt = typeName === 'micro' ? 2 : typeName === 'hyper' ? 25 : 8;
		this.privileged = options.privileged === true || typeName === 'world';
		this.ipt = Math.max(1, Math.trunc(Number(options.ipt ?? typeIpt) || typeIpt));
		this.maxIpt = Math.max(1, Math.trunc(Number(
			options.maxIpt ?? (this.privileged ? 1000 : this.ipt)
		) || (this.privileged ? 1000 : this.ipt)));
		this.tick = 0;
		this.waitAccum = 0;
		this.yielded = false;
		this.lastTickInstructions = 0;
		this.tickInstructions = [];
		// Callbacks a test may install to model the world itself
		this.sensorProvider = options.sensorProvider ?? null;
		this.unitProvider = options.unitProvider ?? null;
		this.ucontrolProvider = options.ucontrolProvider ?? null;
		this.ulocateProvider = options.ulocateProvider ?? null;
	}

	/* ---------------- values ---------------- */

	counterValue() {
		// @counter is the index of the NEXT instruction
		return this.pc + 1;
	}

	deviceNamed(name) {
		if (this.namedDevices[name]) return this.namedDevices[name];
		for (const link of this.links) if (link.name === name) return link;
		return null;
	}

	readOperand(token, { writeTarget = false } = {}) {
		if (token.string !== undefined) return token.string;
		const raw = token.raw;
		if (raw === 'null') return null;
		// `true` and `false` are literals in this machine language
		if (raw === 'true') return 1;
		if (raw === 'false') return 0;
		if (raw.startsWith('@')) {
			if (this.accurate) return this.readBuiltinAccurate(raw);
			switch (raw) {
				case '@counter': return this.counterValue();
				case '@this': return this.self ?? { kind: 'processor' };
				case '@links': return this.links.length;
				case '@ipt': return 10;
				case '@pi': return Math.PI;
				case '@e': return Math.E;
				case '@degToRad': return Math.PI / 180;
				case '@radToDeg': return 180 / Math.PI;
				case '@time': return this.steps * 0.1;
				case '@tick': return this.steps;
				case '@second': return this.steps / 60;
				case '@minute': return this.steps / 3600;
				case '@waveNumber': return 1;
				case '@waveTime': return 0;
				case '@mapw': return 256;
				case '@maph': return 256;
				case '@server': return 1;
				case '@client': return 1;
				case '@clientLocale': return 'en';
				case '@clientName': return 'sim';
				case '@clientTeam': return 'sharded';
				case '@clientUnit': return null;
				case '@clientMobile': return 0;
				case '@blockCount': return buildingList.length;
				case '@unitCount': return unitList.length;
				case '@itemCount': return objectList.length;
				case '@liquidCount': return liquidList.length;
				// `ubind` puts the unit here; until then there is no bound unit
				case '@unit': return this.regs.has('@unit') ? this.regs.get('@unit') : null;
				case '@thisx': return 0;
				case '@thisy': return 0;
				default: return raw;	// a content constant such as @copper
			}
		}
		if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw)) return Number(raw);
		let device = this.deviceNamed(raw);
		if (!device && this.accurate && this.world?.devices) device = this.world.devices.get(raw) ?? null;
		if (device) return device;
		if (this.regs.has(raw)) return this.regs.get(raw);
		return 0;	// An unset variable reads as zero
	}

	clockTick() {
		return this.world?.tick ?? this.tick;
	}

	clockTimeMs() {
		if (this.world) return this.world.timeMs ?? (this.world.tick * 1000 / 60);
		return this.tick * 1000 / 60;
	}

	readBuiltinAccurate(raw) {
		switch (raw) {
			case '@counter': return this.counterValue();
			case '@this': return this.self ?? { kind: 'processor', type: '@logic-processor', name: '@this' };
			case '@links': return this.links.length;
			case '@ipt': return this.ipt;
			case '@pi': return Math.PI;
			case '@e': return Math.E;
			case '@degToRad': return Math.PI / 180;
			case '@radToDeg': return 180 / Math.PI;
			case '@time': return this.clockTimeMs();
			case '@tick': return this.clockTick();
			case '@second': return this.clockTick() / 60;
			case '@minute': return this.clockTick() / 3600;
			case '@waveNumber': return this.world?.rules?.wave ?? 1;
			case '@waveTime': return this.world?.rules?.wavetime ?? 0;
			case '@mapw': return this.world?.width ?? 256;
			case '@maph': return this.world?.height ?? 256;
			case '@server': return 1;
			case '@client': return 1;
			case '@clientLocale': return 'en';
			case '@clientName': return 'sim';
			case '@clientTeam': return teamObject('sharded');
			case '@clientUnit': return null;
			case '@clientMobile': return 0;
			case '@blockCount': return buildingList.length;
			case '@unitCount': return unitList.length;
			case '@itemCount': return objectList.length;
			case '@liquidCount': return liquidList.length;
			case '@unit': return this.regs.has('@unit') ? this.regs.get('@unit') : null;
			case '@thisx': return this.self?.x ?? 0;
			case '@thisy': return this.self?.y ?? 0;
			default: break;
		}
		if (CONTENT_BY_RAW.has(raw)) return contentFor(raw);
		const teamKey = raw.slice(1);
		if (Object.prototype.hasOwnProperty.call(TEAM_IDS, teamKey)) return teamObject(teamKey);
		return accessObject(raw);
	}

	writeRegister(name, value) {
		this.regs.set(name, value);
	}

	recordAction(ins) {
		this.actionLog.push(ins.text ?? ins.raw ?? '');
	}

	nameOfToken(token) {
		return token.string !== undefined ? token.string : token.raw;
	}

	/* ---------------- formatting ---------------- */

	format(value) {
		if (this.accurate) {
			if (isObjectValue(value)) return this.toStringAccurate(value);
			if (typeof value === 'number') return printNumberString(value);
			return String(value);
		}
		if (value === null || value === undefined) return 'null';
		if (typeof value === 'object') {
			if (value.kind === 'device') return value.name;
			if (value.kind === 'processor') return '@this';
		}
		if (typeof value === 'number') {
			if (Number.isInteger(value)) return String(value);
			// Mindustry prints a few decimals
			return String(Math.round(value * 1e6) / 1e6);
		}
		return String(value);
	}

	toStringAccurate(value) {
		if (value === null || value === undefined) return 'null';
		if (typeof value === 'string') return value;
		if (typeof value !== 'object') return String(value);
		switch (value.kind) {
			case 'content': return value.name;
			case 'team': return value.name;
			case 'device':
				return value.block?.name ?? (typeof value.type === 'string'
					? value.type.replace(/^@/, '') : value.name);
			case 'unit':
				return value.type?.name ?? (typeof value.type === 'string'
					? value.type.replace(/^@/, '') : value.name);
			case 'processor': {
				const type = value.type;
				if (type && typeof type === 'object' && type.name) return type.name;
				if (typeof type === 'string') return type.replace(/^@/, '');
				return value.name ?? '[object]';
			}
			case 'access': return value.name;
			default: return '[object]';
		}
	}

	appendText(text) {
		const room = 400 - this.buffer.length;
		if (room <= 0 || !text) return;
		this.buffer += text.length > room ? text.slice(0, room) : text;
	}

	printAccurate(value) {
		if (this.buffer.length >= 400) return;
		this.appendText(this.format(value));
		if (this.printTerminator) this.appendText(this.printTerminator);
	}

	printCharAccurate(value) {
		if (this.buffer.length >= 400) return;
		if (isObjectValue(value)) {
			if (value && value.kind === 'content' && typeof value.emoji === 'string' && value.emoji.length) {
				this.appendText(value.emoji[0]);
			}
			return;
		}
		const code = Math.floor(value);
		const safe = Number.isNaN(code) ? 0 : Math.max(-2147483648, Math.min(2147483647, code));
		this.appendText(String.fromCharCode(safe & 0xFFFF));
	}

	formatAccurate(value) {
		const text = this.format(value);
		let placeholderIndex = -1;
		let placeholderNumber = 10;
		for (let i = 0; i < this.buffer.length; i++) {
			if (this.buffer[i] === '{' && this.buffer.length - i > 2) {
				const numChar = this.buffer[i + 1];
				if (numChar >= '0' && numChar <= '9' && this.buffer[i + 2] === '}') {
					const digit = numChar.charCodeAt(0) - 48;
					if (digit < placeholderNumber) {
						placeholderNumber = digit;
						placeholderIndex = i;
					}
				}
			}
		}
		if (placeholderIndex === -1) return;
		this.buffer = this.buffer.slice(0, placeholderIndex) + text +
			this.buffer.slice(placeholderIndex + 3);
		if (this.buffer.length > 400) this.buffer = this.buffer.slice(0, 400);
	}

	toNumber(value) {
		if (typeof value === 'number') return value;
		if (typeof value === 'boolean') return value ? 1 : 0;
		if (typeof value === 'string') {
			const n = Number(value);
			return Number.isNaN(n) ? 0 : n;
		}
		if (value === null || value === undefined) return 0;
		if (typeof value === 'object') return 0;
		return 0;
	}

	/** LVar.num(): object values count as zero in the accurate model. */
	num(value) {
		if (!this.accurate) return this.toNumber(value);
		return typeof value === 'number' ? value : 0;
	}

	bool(value) {
		if (!this.accurate) return this.toNumber(value) !== 0;
		return isObjectValue(value) ? value !== null : this.num(value) !== 0;
	}

	/* ---------------- execution ---------------- */

	cell(device, index) {
		if (!device || typeof device !== 'object' || !Array.isArray(device.cells)) {
			throw new Error(`read/write on something that is not a memory device: ${this.format(device)}`);
		}
		const i = Math.trunc(this.toNumber(index));
		if (i < 0 || i >= device.cells.length) {
			throw new Error(`memory index ${i} out of range for ${device.name}`);
		}
		return i;
	}

	step() {
		const ins = this.instructions[this.pc];
		if (!ins) { this.halted = true; return; }
		const next = () => { this.pc++; };
		const args = ins.args;
		const a = i => this.readOperand(args[i]);

		switch (ins.op) {
			case 'set': {
				const target = this.nameOfToken(args[0]);
				if (target === '@counter') { this.pc = Math.trunc(this.toNumber(a(1))); return; }
				this.writeRegister(target, a(1));
				next(); return;
			}
			case 'op': {
				const sub = args[0].raw;
				const target = this.nameOfToken(args[1]);
				const x = a(2);
				const y = args.length > 3 ? a(3) : 0;
				const value = this.applyOp(sub, x, y);
				/*
				`@counter` is not an ordinary register: WRITING to it is a jump,
				whatever instruction does the writing. `op add @counter @counter n`
				is how a computed jump table is built, so treating it as a plain
				store would run straight through the table instead of picking
				one entry.
				*/
				if (target === '@counter') { this.pc = Math.trunc(this.toNumber(value)); return; }
				this.writeRegister(target, value);
				next(); return;
			}
			case 'jump': {
				const target = Math.trunc(this.toNumber(a(0)));
				const cond = args.length > 1 ? args[1].raw : 'always';
				if (this.testCondition(cond, args.length > 2 ? a(2) : 0, args.length > 3 ? a(3) : 0)) {
					this.pc = target;
				} else next();
				return;
			}
			case 'read': {
				const target = this.nameOfToken(args[0]);
				const device = a(1);
				const index = args[2];
				if (device && isProcessor(device) && device.kind === 'processor') {					/*
					`read r @this <name>` : a DYNAMICALLY named register. The
					operand names another register whose VALUE is the name to
					read -- so the name has to be resolved twice.
					*/
					const key = String(this.readOperand(index));
					this.writeRegister(target, this.regs.has(key) ? this.regs.get(key) : 0);
				} else if (device && isProcessor(device)) {
					/*
					Reading a variable of ANOTHER processor: this is what
					`remote` compiles to.
					*/
					const key = String(this.readOperand(index));
					this.writeRegister(target, device.vars.has(key) ? device.vars.get(key) : 0);
				} else if (typeof device === 'string') {
					/*
					`read r "hello" i` -- reading one character of a string. This
					is how string indexing and the "encoded" constant array
					layout are implemented.
					*/
					const i = Math.trunc(this.toNumber(a(2)));
					const code = (i >= 0 && i < device.length) ? device.charCodeAt(i) : 0;
					this.writeRegister(target, code);
				} else if (device && device.kind === 'device' && device.type === '@message') {
					/* `read r message1 i`: the message board's text is indexed like a string. */
					const text = String(device.text ?? '');
					const i = Math.trunc(this.toNumber(a(2)));
					this.writeRegister(target, (i >= 0 && i < text.length) ? text.charCodeAt(i) : 0);
				} else {
					this.writeRegister(target, device.cells[this.cell(device, a(2))]);
				}
				next(); return;
			}
			case 'write': {
				const value = a(0);
				const device = a(1);
				const index = args[2];
				if (device && device.kind === 'processor') {
					this.writeRegister(index.string ?? this.readOperand(index), value);
				} else if (device && isProcessor(device)) {
					// Writing a variable of ANOTHER processor
					const key = String(index.string ?? this.readOperand(index));
					device.vars.set(key, value);
				} else {
					device.cells[this.cell(device, a(2))] = value;
				}
				next(); return;
			}
			case 'getlink': {
				const target = this.nameOfToken(args[0]);
				const n = Math.trunc(this.toNumber(a(1)));
				this.writeRegister(target, n >= 0 && n < this.links.length ? this.links[n] : null);
				next(); return;
			}
			case 'sensor': {
				const target = this.nameOfToken(args[0]);
				/*
				The property may be a VARIABLE, not only a literal `@name`:
				`sensor(r, dev, target)` passes `content_t` around, and the
				generated code is then `sensor r dev g:.f:work.target`. Taking
				the operand's text gave the register's NAME, which no property
				matches -- so every such read came back `null`. Read the register
				when it is one.
				*/
				const propToken = args[2] ? this.nameOfToken(args[2]) : '';
				const what = this.accurate
					? (args[2] ? a(2) : null)
					: (this.regs.has(propToken)
						? this.regs.get(propToken) : (args[2] ? args[2].raw : ''));
				this.writeRegister(target, this.sense(a(1), what));
				next(); return;
			}
			case 'lookup': {
				const table = args[0].raw;
				const target = this.nameOfToken(args[1]);
				const index = Math.trunc(this.accurate ? this.num(a(2)) : this.toNumber(a(2)));
				const list = CONTENT_TABLES[table] ?? objectList;
				const entry = list[index] ?? null;
				this.writeRegister(target, this.accurate && entry ? contentFor(entry) : entry);
				next(); return;
			}
			case 'select': {
				const target = this.nameOfToken(args[0]);
				const cond = args[1].raw;
				const x = a(2), y = a(3);
				const onTrue = a(4), onFalse = a(5);
				this.writeRegister(target, this.testCondition(cond, x, y) ? onTrue : onFalse);
				next(); return;
			}
			case 'print': {
				if (this.accurate) {
					this.printAccurate(a(0));
				} else {
					this.buffer += this.format(a(0)) + this.printTerminator;
				}
				next(); return;
			}
			case 'printchar': {
				if (this.accurate) {
					this.printCharAccurate(a(0));
				} else {
					const code = Math.trunc(this.toNumber(a(0)));
					this.buffer += Number.isFinite(code) ? String.fromCharCode(code) : '';
				}
				next(); return;
			}
			case 'format': {
				if (this.accurate) {
					this.formatAccurate(a(0));
				} else {
					const value = this.format(a(0));
					if (/\{\d+\}/.test(this.buffer)) {
						this.buffer = this.buffer.replace(/\{\d+\}/, value);
					} else {
						this.buffer += value;
					}
				}
				next(); return;
			}
			case 'printflush': {
				const device = a(0);
				const text = this.buffer;
				if (device && device.kind === 'device' &&
					(device.type === '@message' || device.type === '@message-board')) {
					device.text = text;
				}
				this.lines.push({ target: device ? device.name : String(args[0].raw), text });
				this.buffer = '';
				next(); return;
			}
			case 'draw': {
				/*
				Besides drawing, this is used to DECLARE variables: in mlog a
				name only becomes a variable once an instruction uses it, and
				`read` / `write` on a processor refuse names never declared.
				So every plain name among the operands is touched here.
				*/
				for (const arg of args) {
					const raw = arg.string !== undefined ? null : arg.raw;
					if (!raw || raw === 'null') continue;
					if (/^[A-Za-z_]/.test(raw) && this.regs.has(raw) === false
						&& !raw.startsWith('@') && !/^-?\d/.test(raw)) {
						this.regs.set(raw, 0);
					}
				}
				if (this.accurate) this.recordAction(ins);
				this.draws.push(ins.text);
				next(); return;
			}
			case 'drawflush': {
				if (this.accurate) this.recordAction(ins);
				this.draws.push(ins.text);
				next(); return;
			}
			case 'stop': {
				this.stopped = true;
				this.halted = true;
				if (this.accurate) this.yielded = true;
				return;
			}
			case 'end': {
				if (this.accurate) {
					// Mindustry sets counter to instructions.length; the next tick wraps to 0.
					this.pc = this.instructions.length;
					this.ended = true;
					this.yielded = true;
					return;
				}
				/*
				A processor restarts at instruction 0 after `end`; the runner's
				`runs` option reuses this flag to preserve registers/memory
				between passes. A single-run caller still sees a halted program.
				*/
				this.ended = true;
				this.halted = true; return;
			}
			case 'wait': {
				if (this.accurate) {
					const value = this.num(a(0));
					if (value <= 0) {
						this.waitAccum = 0;
						this.yielded = true;
						next();
						return;
					}
					if (this.waitAccum >= value) {
						this.waitAccum = 0;
						next();
						return;
					}
					// Skip back to self and yield; the wait instruction runs again next tick.
					this.yielded = true;
					this.waitAccum += 1 / 60;
					return;
				}
				next(); return;
			}
			case 'noop':
			case 'sync': {
				next(); return;
			}
			case 'setrate': {
				if (this.accurate) {
					const amount = this.num(a(0));
					const whole = Number.isFinite(amount) ? Math.trunc(amount) : 0;
					this.ipt = Math.max(1, Math.min(this.maxIpt, whole));
				} else {
					(this.effects ??= []).push(ins.text);
				}
				next(); return;
			}
			/* ---------- acting on the world: recorded, and some state updated ---------- */
			case 'control': {
				(this.controls ??= []).push(ins.text);
				if (this.accurate) {
					this.recordAction(ins);
					const action = args[0]?.string ?? args[0]?.raw ?? '';
					const target = a(1);
					if (target && typeof target === 'object') {
						if (action === 'enabled') target.enabled = this.num(a(2)) !== 0;
						else if (action === 'config') target.config = a(2);
						else if (action === 'color') {
							target.color = [this.num(a(2)), this.num(a(3)), this.num(a(4)), this.num(a(5))];
						} else if (action === 'shoot') {
							target.shootX = this.num(a(2));
							target.shootY = this.num(a(3));
							target.shooting = this.num(a(4)) !== 0;
						} else if (action === 'shootp' && args.length > 5) {
							target.shooting = this.num(a(5)) !== 0;
						}
					}
				}
				next(); return;
			}
			case 'radar':
			case 'ubind': {
				if (this.accurate) this.recordAction(ins);
				// Nothing is modelled as being in range unless a caller says so
				const binder = this.unitProvider;
				const found = (typeof binder === 'function')
					? (binder(this.nameOfToken(args[0])) ?? null) : null;
				this.writeRegister('@unit', found);
				this.writeRegister(this.nameOfToken(args[0]), found);
				next(); return;
			}
			case 'ulocate': {
				if (this.accurate) this.recordAction(ins);
				/*
				`ulocate <category> ... outx outy found building` -- the last
				four operands are OUTPUT parameters: the processor writes the
				result into those registers. Nothing is found by default, which
				a caller may override with `ulocateProvider`.
				*/
				const provider = this.ulocateProvider;
				const outs = args.slice(-4).map(a => this.nameOfToken(a));
				const result = (typeof provider === 'function') ? provider(outs) : null;
				outs.forEach((name, i) => {
					this.writeRegister(name, result ? (result[i] ?? null) : null);
				});
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			case 'ucontrol': {
				if (this.accurate) this.recordAction(ins);
				const provider = this.ucontrolProvider;
				if (typeof provider === 'function') {
					const out = provider(this.nameOfToken(args[0]), args.slice(1).map(a => this.nameOfToken(a)));
					if (out !== undefined) {
						this.writeRegister(this.nameOfToken(args[4]), out ? 1 : 0);
					}
				}
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			case 'uradar':
			case 'effect':
			case 'spawn':
			case 'status':
			case 'message':
			case 'cutscene':
			case 'explosion':
			case 'setprop':
			case 'setrule':
			case 'flushmessage': {
				if (this.accurate) this.recordAction(ins);
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			/*
			The world-editing instructions (`setblock`, `spawnwave`, ...): nothing
			of the map is modelled, so they are recorded and forgotten. The two
			that hand a value BACK (`getblock`, `weathersense`) still have to
			write their output register -- otherwise the program reads a register
			that was never set.
			*/
			case 'getblock': {
				// getblock <type> <out> x y
				this.writeRegister(this.nameOfToken(args[1]), null);
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			case 'weathersense': {
				// weathersense <out> <weather>
				this.writeRegister(this.nameOfToken(args[0]), 0);
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			case 'setblock':
			case 'weatherset':
			case 'spawnwave':
			case 'playsound':
			case 'makemarker':
			case 'setmarker':
			case 'minimap':
			case 'fetch':
			case 'localeprint': {
				(this.effects ??= []).push(ins.text);
				next(); return;
			}
			case 'setflag': {
				(this.flags ??= new Map());
				this.flags.set(args[0].raw, Math.trunc(this.toNumber(a(1))) !== 0);
				if (this.accurate && this.world?.flags) {
					this.world.flags.set(args[0].raw, Math.trunc(this.toNumber(a(1))) !== 0);
				}
				next(); return;
			}
			case 'getflag': {
				(this.flags ??= new Map());
				const target = this.nameOfToken(args[0]);
				const flagName = args[1] ? args[1].raw : '';
				const value = this.accurate && this.world?.flags?.has(flagName)
					? this.world.flags.get(flagName)
					: this.flags.get(flagName);
				this.writeRegister(target, value ? 1 : 0);
				next(); return;
			}
			default:
				throw new Error(`unsupported instruction: ${ins.text}`);
		}
	}

	/**
	 * Read a property off a device.
	 *
	 * A caller may install `processor.sensorProvider = (device, property) => ...`
	 * to model the world: whatever it returns (as long as it is not `undefined`)
	 * is used. Otherwise the built-in properties are consulted, and anything
	 * unknown reads as `null` -- which is what an unconnected / dead device
	 * yields in the real game.
	 *
	 * @param {any} device
	 * @param {string} what
	 * @returns {any}
	 */
	sense(device, what) {
		const provider = this.sensorProvider;
		if (typeof provider === 'function') {
			const value = provider(device, what);
			if (value !== undefined) return value;
		}
		if (this.accurate) return this.senseAccurate(device, what);
		if (typeof device === 'string' && device.startsWith('@')) {
			if (what === '@name') return NAME_OF.get(device) ?? device.slice(1);
			if (what === '@type') return device;
			// `sensor out @copper @id` -- the id is the position in the table
			if (what === '@id') return ID_OF.get(device) ?? null;
			return null;
		}
		if (typeof device === 'string') {
			// A native string value: `sensor s @size` is its character count.
			if (what === '@size') return device.length;
			return null;
		}
		if (device && device.kind === 'device') {
			if (what === '@type') return device.type;
			if (what === '@name') return device.name;
			/*
			A message board's text length is `@bufferSize` (not `@size`); it
			is what makes the concatenation result a length-bounded view.
			*/
			if (what === '@bufferSize' && device.type === '@message') {
				return String(device.text ?? '').length;
			}
			return null;
		}
		return null;
	}

	senseAccurate(device, what) {
		let propRaw = '';
		const whatIsContent = what && typeof what === 'object' && what.kind === 'content';
		if (what && typeof what === 'object') {
			if (what.kind === 'access') propRaw = `@${what.name}`;
			else if (what.kind === 'content') propRaw = what.raw;
			else if (what.kind === 'team') propRaw = `@${what.name}`;
			else propRaw = '';
		} else if (typeof what === 'string') {
			propRaw = what.startsWith('@') ? what : `@${what}`;
		}

		if (device === null || device === undefined) {
			return propRaw === '@dead' ? 1 : null;
		}
		if (typeof device === 'object' && device.kind === 'content') {
			if (propRaw === '@id') return device.id;
			if (propRaw === '@name') return device.name;
			if (propRaw === '@type') return device.type;
			return null;
		}
		if (typeof device === 'string' || Array.isArray(device)) {
			if (propRaw === '@size' || propRaw === '@bufferSize') return device.length;
			return null;
		}
		if (typeof device !== 'object') return null;

		if (whatIsContent) {
			const keys = [what.raw, what.name];
			if (device.items && typeof device.items === 'object') {
				for (const key of keys) {
					if (Object.prototype.hasOwnProperty.call(device.items, key)) {
						return Number(device.items[key]) || 0;
					}
				}
			}
			if (device.liquids && typeof device.liquids === 'object') {
				for (const key of keys) {
					if (Object.prototype.hasOwnProperty.call(device.liquids, key)) {
						return Number(device.liquids[key]) || 0;
					}
				}
			}
			return 0;
		}

		switch (propRaw) {
			case '@dead': return device.dead || Number(device.health) <= 0 && device.health !== undefined ? 1 : 0;
			case '@type': return device.block ?? contentFor(device.type);
			case '@name': return device.name ?? null;
			case '@enabled': return device.enabled === false ? 0 : 1;
			case '@config': return device.config ?? null;
			case '@x': return Number(device.x ?? 0);
			case '@y': return Number(device.y ?? 0);
			case '@health': return Number(device.health ?? 0);
			case '@maxHealth': return Number(device.maxHealth ?? 0);
			case '@team': return teamObject(device.team ?? TEAM_IDS.sharded);
			case '@totalItems': {
				if (typeof device.totalItems === 'number') return device.totalItems;
				let total = 0;
				if (device.items) for (const value of Object.values(device.items)) total += Number(value) || 0;
				return total;
			}
			case '@itemCapacity': return Number(device.itemCapacity ?? 0);
			case '@liquidCapacity': return Number(device.liquidCapacity ?? 0);
			case '@powerCapacity': return Number(device.powerCapacity ?? 0);
			case '@powerNetStored': return Number(device.powerNetStored ?? 0);
			case '@powerNetCapacity': return Number(device.powerNetCapacity ?? 0);
			case '@powerNetIn': return Number(device.powerNetIn ?? 0);
			case '@powerNetOut': return Number(device.powerNetOut ?? 0);
			case '@progress': return Number(device.progress ?? 0);
			case '@timescale': return Number(device.timescale ?? 1);
			case '@rotation': return Number(device.rotation ?? 0);
			case '@range': return Number(device.range ?? 0);
			case '@shooting': return device.shooting ? 1 : 0;
			case '@boosting': return device.boosting ? 1 : 0;
			case '@flying': return device.flying ? 1 : 0;
			case '@mining': return device.mining ? 1 : 0;
			case '@bufferSize':
				return (device.type === '@message' || device.type === '@message-board')
					? String(device.text ?? '').length : null;
			default: return null;
		}
	}

	applyOp(sub, x, y) {
		if (this.accurate) return this.applyOpAccurate(sub, x, y);
		const n = v => this.toNumber(v);
		const big = v => BigInt(Math.trunc(n(v)));
		switch (sub) {
			case 'add': return n(x) + n(y);
			case 'sub': return n(x) - n(y);
			case 'mul': return n(x) * n(y);
			case 'div': return n(y) === 0 ? 0 : n(x) / n(y);
			case 'idiv': return n(y) === 0 ? 0 : Math.floor(n(x) / n(y));
			case 'mod': return n(y) === 0 ? 0 : n(x) % n(y);
			case 'pow': return Math.pow(n(x), n(y));
			case 'equal': return this.looseEqual(x, y) ? 1 : 0;
			case 'notEqual': return this.looseEqual(x, y) ? 0 : 1;
			case 'strictEqual': return this.strictEq(x, y) ? 1 : 0;
			case 'lessThan': return n(x) < n(y) ? 1 : 0;
			case 'lessThanEq': return n(x) <= n(y) ? 1 : 0;
			case 'greaterThan': return n(x) > n(y) ? 1 : 0;
			case 'greaterThanEq': return n(x) >= n(y) ? 1 : 0;
			// `op and` / `op or` are BITWISE in the machine language (they are
			// how a packed value is taken apart), not logical. JS bitwise
			// operators are 32-bit; mlog keeps at least 52 bits, so use BigInt
			// and convert back.
			case 'and': return Number(big(x) & big(y));
			case 'or': return Number(big(x) | big(y));
			case 'land': return (n(x) !== 0 && n(y) !== 0) ? 1 : 0;
			case 'xor': return Number(big(x) ^ big(y));
			case 'shl': return Number(big(x) << big(y));
			case 'shr': return Number(big(x) >> big(y));
			case 'not': return Number(~big(x));
			case 'abs': return Math.abs(n(x));
			case 'floor': return Math.floor(n(x));
			case 'ceil': return Math.ceil(n(x));
			case 'sqrt': return Math.sqrt(n(x));
			case 'sin': return Math.sin(n(x));
			case 'cos': return Math.cos(n(x));
			case 'tan': return Math.tan(n(x));
			case 'log': return Math.log(n(x));
			case 'log10': return Math.log10(n(x));
			case 'max': return Math.max(n(x), n(y));
			case 'min': return Math.min(n(x), n(y));
			case 'rand': return 0;
			case 'atan2': return Math.atan2(n(x), n(y));
			case 'dst': return Math.hypot(n(x), n(y));
			case 'len': return Math.hypot(n(x), n(y));
			case 'angle': return Math.atan2(n(y), n(x)) * 180 / Math.PI;
			case 'noise': return 0;
			default: throw new Error(`unsupported operation: op ${sub}`);
		}
	}

	applyOpAccurate(sub, x, y) {
		const a = this.num(x);
		const b = this.num(y);
		const la = toJavaLong(a);
		const lb = toJavaLong(b);
		const shift = Number(BigInt.asUintN(64, lb) & 63n);
		switch (sub) {
			case 'add': return a + b;
			case 'sub': return a - b;
			case 'mul': return a * b;
			case 'div': return a / b;
			case 'idiv': return Math.floor(a / b);
			case 'mod': return a % b;
			case 'emod': return ((a % b) + b) % b;
			case 'pow': return Math.pow(a, b);
			case 'equal': return this.equalAccurate(x, y) ? 1 : 0;
			case 'notEqual': return this.equalAccurate(x, y) ? 0 : 1;
			case 'strictEqual': return this.strictEq(x, y) ? 1 : 0;
			case 'land': return (a !== 0 && b !== 0) ? 1 : 0;
			case 'lessThan': return a < b ? 1 : 0;
			case 'lessThanEq': return a <= b ? 1 : 0;
			case 'greaterThan': return a > b ? 1 : 0;
			case 'greaterThanEq': return a >= b ? 1 : 0;
			case 'shl': return fromJavaLong(la << BigInt(shift));
			case 'shr': return fromJavaLong(la >> BigInt(shift));
			case 'ushr': return fromJavaLong(BigInt.asUintN(64, la) >> BigInt(shift));
			case 'and': return fromJavaLong(la & lb);
			case 'or': return fromJavaLong(la | lb);
			case 'xor': return fromJavaLong(la ^ lb);
			case 'not': return fromJavaLong(~la);
			case 'max': return Math.max(a, b);
			case 'min': return Math.min(a, b);
			case 'angle': return Math.atan2(b, a) * 180 / Math.PI;
			case 'angleDiff': {
				const d = Math.abs(a - b) % 360;
				return d > 180 ? 360 - d : d;
			}
			case 'len':
			case 'dst': return Math.hypot(a, b);
			case 'noise': return noise2d(0, a, b);
			case 'abs': return Math.abs(a);
			case 'sign': return Math.sign(a);
			case 'log': return Math.log(a);
			case 'logn': return Math.log(a) / Math.log(b);
			case 'log10': return Math.log10(a);
			case 'floor': return Math.floor(a);
			case 'ceil': return Math.ceil(a);
			case 'round': return javaRound(a);
			case 'sqrt': return Math.sqrt(a);
			case 'rand': return this.rng.nextDouble() * a;
			case 'sin': return Math.sin(a * Math.PI / 180);
			case 'cos': return Math.cos(a * Math.PI / 180);
			case 'tan': return Math.tan(a * Math.PI / 180);
			case 'asin': return Math.asin(a) * 180 / Math.PI;
			case 'acos': return Math.acos(a) * 180 / Math.PI;
			case 'atan': return Math.atan(a) * 180 / Math.PI;
			case 'atan2': return Math.atan2(a, b) * 180 / Math.PI;
			default: throw new Error(`unsupported operation: op ${sub}`);
		}
	}

	structsEq(a, b) {
		if (a === b) return true;
		if (a === null || b === null || a === undefined || b === undefined) return false;
		if (Array.isArray(a) && Array.isArray(b)) {
			if (a.length !== b.length) return false;
			for (let i = 0; i < a.length; i++) {
				if (!this.structsEq(a[i], b[i])) return false;
			}
			return true;
		}
		if (typeof a === 'string' || typeof b === 'string') {
			return typeof a === 'string' && typeof b === 'string' && a === b;
		}
		if (typeof a === 'object' && typeof b === 'object') {
			if (a.kind && b.kind) {
				if (a.kind !== b.kind) return false;
				if (a.kind === 'content') return a.type === b.type && a.raw === b.raw;
				if (a.kind === 'team') return a.id === b.id;
				if (a.kind === 'access') return a.name === b.name;
				if (a.id !== undefined && b.id !== undefined) return a.id === b.id;
			}
		}
		return false;
	}

	equalAccurate(x, y) {
		if (isObjectValue(x) && isObjectValue(y)) return this.structsEq(x, y);
		return Math.abs(this.num(x) - this.num(y)) < 0.000001;
	}

	looseEqual(x, y) {
		if (this.accurate) return this.equalAccurate(x, y);
		if (typeof x === 'object' || typeof y === 'object') return this.strictEq(x, y);
		if (typeof x === 'string' || typeof y === 'string') {
			return String(x) === String(y);
		}
		return this.toNumber(x) === this.toNumber(y);
	}

	strictEq(x, y) {
		if (this.accurate) {
			const xo = isObjectValue(x);
			const yo = isObjectValue(y);
			if (xo !== yo) return false;
			if (xo) return this.structsEq(x, y);
			return this.num(x) === this.num(y);
		}
		if (x && y && typeof x === 'object' && typeof y === 'object') return x.id === y.id;
		if (typeof x === 'string' && typeof y === 'string') return x === y;
		if (typeof x === 'object' || typeof y === 'object') return false;
		if (x === null || y === null) return (x === null && y === null);
		return this.toNumber(x) === this.toNumber(y);
	}

	testCondition(cond, x, y) {
		if (this.accurate) {
			switch (cond) {
				case 'always': return true;
				case 'equal': return this.equalAccurate(x, y);
				case 'notEqual': return !this.equalAccurate(x, y);
				case 'strictEqual': return this.strictEq(x, y);
				case 'lessThan': return this.num(x) < this.num(y);
				case 'lessThanEq': return this.num(x) <= this.num(y);
				case 'greaterThan': return this.num(x) > this.num(y);
				case 'greaterThanEq': return this.num(x) >= this.num(y);
				case 'and': return this.bool(x) && this.bool(y);
				case 'or': return this.bool(x) || this.bool(y);
				default: throw new Error(`unsupported condition: ${cond}`);
			}
		}
		switch (cond) {
			case 'always': return true;
			case 'equal': return this.looseEqual(x, y);
			case 'notEqual': return !this.looseEqual(x, y);
			case 'strictEqual': return this.strictEq(x, y);
			case 'lessThan': return this.toNumber(x) < this.toNumber(y);
			case 'lessThanEq': return this.toNumber(x) <= this.toNumber(y);
			case 'greaterThan': return this.toNumber(x) > this.toNumber(y);
			case 'greaterThanEq': return this.toNumber(x) >= this.toNumber(y);
			case 'and': return this.toNumber(x) !== 0 && this.toNumber(y) !== 0;
			case 'or': return this.toNumber(x) !== 0 || this.toNumber(y) !== 0;
			default: throw new Error(`unsupported condition: ${cond}`);
		}
	}

	/**
	 * Everything the processor asked the world to do: `control` calls, `draw`
	 * calls, unit / effect commands. Handy for checking generated code.
	 *
	 * @returns {string[]}
	 */
	actions() {
		return [...(this.controls ?? []), ...(this.draws ?? []), ...(this.effects ?? [])];
	}

	/**
	 * Execute ONE instruction.
	 *
	 * @returns {boolean} false once this program cannot continue any further
	 *          (halted, ran off the end, over its step limit, or trapped)
	 */
	stepOne() {
		if (this.halted) return false;
		if (this.pc < 0 || this.pc >= this.instructions.length) { this.halted = true; return false; }
		if (++this.steps > this.maxSteps) {
			this.trap = 'step limit exceeded (probably an infinite loop)';
			this.halted = true;
			return false;
		}
		this.counts ??= new Map();
		this.history ??= [];
		this.history.push(this.pc);
		if (this.history.length > 40) this.history.shift();
		this.counts.set(this.pc, (this.counts.get(this.pc) ?? 0) + 1);
		try {
			this.step();
		} catch (e) {
			this.trap = `${e.message} (at instruction ${this.pc}: ${this.instructions[this.pc]?.text ?? '?'})`;
			this.halted = true;
			return false;
		}
		return true;
	}

	/** Execute one 60Hz tick in the accurate model, yielding into the next tick. */
	stepTick() {
		if (this.halted) return 0;
		this.yielded = false;
		this.ended = false;
		let count = 0;
		const budget = Math.max(1, this.ipt);
		while (count < budget) {
			if (this.pc < 0 || this.pc >= this.instructions.length) {
				if (this.instructions.length === 0) {
					this.halted = true;
					break;
				}
				this.pc = 0;
				this.ended = false;
			}
			if (!this.stepOne()) break;
			count++;
			if (this.yielded || this.stopped || this.trap) break;
		}
		this.lastTickInstructions = count;
		this.tickInstructions.push(count);
		this.tick++;
		if (this.world && this.worldClockOwner && typeof this.world.advanceTick === 'function') {
			this.world.advanceTick();
			if (this.world.tick !== this.tick) this.tick = this.world.tick;
		}
		return count;
	}

	runTicks(ticks = 1) {
		const n = Math.max(0, Math.trunc(Number(ticks) || 0));
		for (let i = 0; i < n; i++) {
			if (this.halted || this.stopped || this.trap) break;
			this.stepTick();
		}
		return this;
	}

	runTick() {
		this.stepTick();
		return this;
	}

	run() {
		if (this.accurate) {
			this.pc = 0;
			this.steps = 0;
			this.halted = false;
			this.stopped = false;
			this.trap = null;
			this.tick = 0;
			const maxTicks = Math.max(1, Math.trunc(Number(this.maxTicks ?? 10_000) || 10_000));
			for (let i = 0; i < maxTicks && !this.halted && !this.stopped && !this.trap; i++) {
				this.stepTick();
			}
			if (!this.halted && !this.stopped && !this.trap) {
				this.trap = 'tick limit exceeded (probably an infinite loop)';
				this.halted = true;
			}
			return this;
		}
		this.pc = 0;
		this.steps = 0;
		while (this.stepOne()) { /* one instruction at a time */ }
		return this;
	}

	/** Everything printed, in order. */
	hotspots(n = 8) {
		const counts = this.counts ?? new Map();
		return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
			.map(([pc, c]) => `${c}x  ${pc}: ${this.instructions[pc]?.text ?? '?'}`);
	}

	recent(n = 20) {
		return (this.history ?? []).slice(-n)
			.map(pc => `${pc}: ${this.instructions[pc]?.text ?? '?'}`);
	}
	output() {
		return this.lines.map(l => l.text).join('');
	}
}

/**
 * Run several compiled programs together, as the processors of ONE world.
 *
 * This is what `remote` needs -- and what `int *remote` cannot be tested
 * without: the other processor has to really exist and really own the
 * variables being read and written. Two things make that work here:
 *
 *   - every program's registers ARE its processor building's `vars`, so
 *     `read x processor1 "n"` finds what the other program really stored;
 *   - a private pointer is a link INDEX, so two programs exchanging one have
 *     to agree on the order. The default links are one message board, then
 *     the shared memory blocks, then the processors, for every program.
 *     `options.linkOrder` can reverse a chosen program's block order: a
 *     SHARED pointer stores a program-level stable id, so it must keep
 *     working when the two processors number the blocks differently.
 *
 * @param {{name: string, code: string, deviceName?: string}[]} sources
 *        The LAST entry is the program under test; the others are the peers it
 *        talks to. `deviceName` is the name the OTHER programs know it by
 *        (`auto device processor1`), and defaults to its own name.
 * @param {{memoryBlocks?: {name: string, size: number}[], devices?: Object,
 *          maxSteps?: number, initSteps?: number,
 *          linkOrder?: string | string[]}} [options]
 *        `linkOrder[i]` (`'natural'` or `'reverse'`) chooses source i's
 *        memory-block link order; a bare string applies to every source.
 */
export function runProcessors(sources, options = {}) {
	const blocks = (options.memoryBlocks ?? [{ name: 'bank1', size: 64 }, { name: 'bank2', size: 64 }])
		.map(b => makeDevice('@memory-cell', b.name, b.size));
	/*
	`@micro-processor` gives the device a `vars` map, which the Processor then
	uses AS its registers -- that is what makes one program able to read the
	registers of another.
	*/
	const selves = sources.map(src => makeDevice('@micro-processor', src.name));
	const nameFor = i => sources[i].deviceName ?? sources[i].name;
	const shared = options.devices ?? {};
	/*
	`linkOrder` is per source: `'natural'` (declaration order) or
	`'reverse'`. Reversing only the memory blocks keeps the message board
	first and the processor links last, so `printer`/`remote` lookups are
	unchanged while the block indices really do differ.
	*/
	const orderFor = i => {
		const spec = options.linkOrder;
		const value = Array.isArray(spec) ? spec[i] : spec;
		return String(value ?? 'natural').toLowerCase() === 'reverse' ? 'reverse' : 'natural';
	};
	const procs = sources.map((src, i) => {
		const devices = { ...shared };
		for (let j = 0; j < sources.length; j++) {
			if (j === i) continue;
			devices[nameFor(j)] = selves[j];
		}
		const orderedBlocks = orderFor(i) === 'reverse' ? [...blocks].reverse() : blocks;
		return new Processor(parseProgram(src.code), {
			self: selves[i],
			links: [makeDevice('@message', 'message1'), ...orderedBlocks, ...selves],
			devices,
			maxSteps: options.maxSteps ?? 5_000_000,
			sensorProvider: options.sensorProvider ?? null,
			unitProvider: options.unitProvider ?? null,
			ucontrolProvider: options.ucontrolProvider ?? null,
			ulocateProvider: options.ulocateProvider ?? null,
			printTerminator: options.printTerminator ?? '\n'
		});
	});
	/*
	The peers publish their variables first. The main program is the one whose
	output matters, and it must not read registers that do not exist yet --
	`int *remote` reads `q_block` / `q_pos` straight out of the peer.
	*/
	/*
	`interleave`: every program steps from the very beginning, round robin.
	That is the only way to exercise something that needs the processors to
	CONTEND -- a mutual exclusion algorithm, for instance. Running the peers to
	completion first would let each of them finish before the next one starts,
	so nothing would ever contend at all.
	*/
	const initBudget = (options.interleave === true) ? 0 : (options.initSteps ?? 20000);
	for (let i = 0; i < procs.length - 1; i++) {
		while (!procs[i].halted && procs[i].steps < initBudget) {
			if (!procs[i].stepOne()) break;
		}
	}
	const limit = options.maxSteps ?? 5_000_000;
	let steps = 0;
	while (procs.some(p => !p.halted) && steps < limit) {
		for (const p of procs) {
			if (p.halted) continue;
			p.stepOne();
			if (++steps >= limit) break;
		}
	}
	const main = procs[procs.length - 1];
	return {
		procs,
		main,
		output: main.output(),
		outputs: procs.map(p => p.output()),
		trap: main.trap,
		traps: procs.map(p => p.trap),
		steps: procs.reduce((a, p) => a + p.steps, 0)
	};
}

/**
 * Compile-and-run helper: takes the emitted program text and runs it.
 */
export function runProgram(code, options = {}) {
	const instructions = parseProgram(code);
	const proc = new Processor(instructions, options);
	if (proc.accurate) {
		if (options.ticks !== undefined) proc.runTicks(options.ticks);
		else proc.run();
		return proc;
	}
	const runs = Math.max(1, Math.min(100, Number(options.runs) || 1));
	for (let pass = 0; pass < runs; pass++) {
		proc.pc = 0;
		proc.steps = 0;
		proc.halted = false;
		proc.ended = false;
		proc.run();
		if (proc.stopped || proc.trap) break;
	}
	return proc;
}
