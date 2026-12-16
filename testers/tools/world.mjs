/**
 * Shared world model for the Mindustry-C test simulator.
 *
 * This module owns the pieces that more than one processor must see:
 * content tables, deterministic RNG/noise, buildings/units, the tile map,
 * global flags, weather and world-processor state.  `sim.mjs` drives it with
 * instructions; `runsim.mjs` builds it from test annotations or a preset.
 */

import { objectList, liquidList, unitList, buildingList } from '../../mindcBase.js';

export const PER_TICK = { micro: 2, logic: 8, hyper: 25, world: 8 };
export const MAX_INSTRUCTIONS_PER_TICK = 1000;
export const CONTROL_TIMEOUT = 600;          // 10 seconds at 60 tick/s
export const MAX_TEXT_BUFFER = 400;
export const MAX_GRAPHICS_BUFFER = 256;
export const MAX_DISPLAY_BUFFER = 1024;
export const TICKS_PER_SECOND = 60;
export const SCALE_STEP = 20;
export const TEAM_IDS = {
	derelict: 0, sharded: 1, crux: 2, malis: 3, green: 4, blue: 5, neoplastic: 6
};
export const TEAM_NAMES = Object.fromEntries(Object.entries(TEAM_IDS).map(([k, v]) => [v, k]));

/* ------------------------------------------------------------------ *
 * Content values
 * ------------------------------------------------------------------ */

const TABLES = [
	['item', objectList],
	['liquid', liquidList],
	['unit', unitList],
	['block', buildingList]
];

/** raw `@name` -> single content object shared by every processor. */
export const CONTENT_BY_RAW = new Map();
export const CONTENT_BY_KIND = new Map();
for (const [kind, list] of TABLES) {
	const byKind = [];
	list.forEach((raw, index) => {
		const entry = Object.freeze({
			kind: 'content', type: kind, raw, name: raw.startsWith('@') ? raw.slice(1) : raw, id: index
		});
		byKind.push(entry);
		if (!CONTENT_BY_RAW.has(raw)) CONTENT_BY_RAW.set(raw, entry);
		CONTENT_BY_RAW.set(raw.slice(1), entry);
	});
	CONTENT_BY_KIND.set(kind, byKind);
}
CONTENT_BY_KIND.set('object', CONTENT_BY_KIND.get('item'));
CONTENT_BY_KIND.set('building', CONTENT_BY_KIND.get('block'));

export function contentFor(raw) {
	if (raw && typeof raw === 'object' && raw.kind === 'content') return raw;
	if (raw === null || raw === undefined) return null;
	const text = String(raw);
	const direct = CONTENT_BY_RAW.get(text) ?? CONTENT_BY_RAW.get(`@${text}`);
	if (direct) return direct;
	// A synthetic content object keeps unknown test device types usable.
	if (text.startsWith('@')) {
		const entry = Object.freeze({ kind: 'content', type: 'block', raw: text, name: text.slice(1), id: -1 });
		return entry;
	}
	return null;
}

export function lookupContent(table, index) {
	const i = Math.trunc(Number(index) || 0);
	const list = CONTENT_BY_KIND.get(String(table)) ?? [];
	return i >= 0 && i < list.length ? list[i] : null;
}

export function contentName(value) {
	if (value === null || value === undefined) return null;
	if (typeof value === 'object' && value.kind === 'content') return value.name;
	const text = String(value);
	return text.startsWith('@') ? text.slice(1) : text;
}

export function isContent(value) {
	return !!value && typeof value === 'object' && value.kind === 'content';
}

export function teamId(value) {
	if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : 0;
	if (value && typeof value === 'object' && value.kind === 'team') return value.id;
	if (typeof value === 'string') {
		const key = value.replace(/^@/, '').toLowerCase();
		if (key in TEAM_IDS) return TEAM_IDS[key];
		if (/^\d+$/.test(key)) return Number(key);
	}
	return 0;
}

export function teamName(id) {
	return TEAM_NAMES[id] ?? 'derelict';
}

/* ------------------------------------------------------------------ *
 * Deterministic RNG / noise
 * ------------------------------------------------------------------ */

/** Mulberry32: tiny, fast, deterministic across Node versions. */
export class DeterministicRandom {
	constructor(seed = 1) {
		this.seed = (Number(seed) >>> 0) || 1;
		this.state = this.seed;
	}
	next() {
		let t = (this.state += 0x6D2B79F5) >>> 0;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}
	nextDouble() { return this.next(); }
	reset(seed) { this.seed = (Number(seed) >>> 0) || 1; this.state = this.seed; }
}

const GRAD2 = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

/**
 * Deterministic 2D simplex-style noise in [-1, 1], seeded per world.
 * Not copied from any GPL implementation; the lattice/permutation is ours.
 */
export function noise2d(seed, x, y) {
	const rng = new DeterministicRandom(seed ^ 0x9E3779B9);
	const perm = new Uint8Array(512);
	const p = Array.from({ length: 256 }, (_, i) => i);
	for (let i = 255; i > 0; i--) {
		const j = Math.floor(rng.next() * (i + 1));
		[p[i], p[j]] = [p[j], p[i]];
	}
	for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
	const s = (x + y) * F2;
	const i = Math.floor(x + s), j = Math.floor(y + s);
	const t = (i + j) * G2;
	const x0 = x - (i - t), y0 = y - (j - t);
	const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
	const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
	const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
	const ii = i & 255, jj = j & 255;
	const corner = (gi, cx, cy) => {
		const g = GRAD2[perm[gi] & 7];
		const tt = 0.5 - cx * cx - cy * cy;
		if (tt <= 0) return 0;
		const tt2 = tt * tt;
		return tt2 * tt2 * (g[0] * cx + g[1] * cy);
	};
	const n0 = corner(perm[ii + perm[jj]], x0, y0);
	const n1 = corner(perm[ii + i1 + perm[jj + j1]], x1, y1);
	const n2 = corner(perm[ii + 1 + perm[jj + 1]], x2, y2);
	return 70 * (n0 + n1 + n2);
}

/* ------------------------------------------------------------------ *
 * Buildings and units
 * ------------------------------------------------------------------ */

let nextObjectId = 1;

function normalizeType(type) {
	const text = String(type ?? '@unknown');
	return text.startsWith('@') ? text : `@${text}`;
}

function defaultDisplaySize(type) {
	const raw = normalizeType(type);
	return raw.includes('large') || raw.includes('176') ? [176, 176] : [80, 80];
}

export function makeDevice(type, name, cells = 0, props = {}) {
	const rawType = normalizeType(type);
	const dev = {
		kind: 'device',
		type: rawType,
		block: contentFor(rawType),
		name,
		id: nextObjectId++,
		cells: new Array(Math.max(Number(cells) || 0, 0)).fill(0),
		enabled: true,
		config: null,
		color: [255, 255, 255, 255],
		x: 0,
		y: 0,
		team: TEAM_IDS.sharded,
		health: 100,
		maxHealth: 100,
		dead: false,
		items: Object.create(null),
		liquids: Object.create(null),
		itemCapacity: 0,
		liquidCapacity: 0,
		totalPower: 0,
		powerCapacity: 0,
		powerNetStored: 0,
		powerNetCapacity: 0,
		powerNetIn: 0,
		powerNetOut: 0,
		heat: 0,
		shield: 0,
		armor: 0,
		efficiency: 1,
		progress: 0,
		timescale: 1,
		rotation: 0,
		range: 40,
		radarRange: 40,
		shooting: false,
		shootX: 0,
		shootY: 0,
		boosting: false,
		flying: false,
		mineX: 0,
		mineY: 0,
		mining: false,
		buildX: 0,
		buildY: 0,
		breaking: false,
		objective: false,
		blockFlag: null
	};
	if (rawType === '@message' || rawType === '@message-board') {
		dev.text = '';
	}
	if (rawType.includes('display')) {
		const [w, h] = defaultDisplaySize(rawType);
		dev.displayWidth = w;
		dev.displayHeight = h;
		dev.drawBuffer = [];
		dev.draws = [];
	}
	if (rawType === '@memory-cell' || rawType === '@memory-bank' || rawType === '@world-cell') {
		dev.memory = true;
	}
	if (rawType.includes('processor')) {
		dev.vars = new Map();
	}
	if (rawType === '@container') { dev.itemCapacity = 300; dev.liquidCapacity = 0; }
	if (rawType === '@vault') { dev.itemCapacity = 1000; dev.liquidCapacity = 0; }
	if (rawType === '@core') { dev.itemCapacity = 4000; dev.blockFlag = 'core'; dev.objective = true; }
	if (rawType === '@switch') { dev.blockFlag = null; }
	if (rawType === '@thorium-reactor') { dev.heat = 0; dev.liquidCapacity = 40; }
	if (rawType === '@battery' || rawType === '@battery-large') { dev.powerCapacity = 4000; }
	if (rawType === '@diode' || rawType === '@power-node' || rawType === '@power-source') { dev.powerCapacity = 100; }
	Object.assign(dev, props);
	if (props.items && !dev.items) dev.items = props.items;
	if (props.color && Array.isArray(props.color)) dev.color = props.color;
	return dev;
}

export function makeUnit(type, opts = {}) {
	const raw = normalizeType(type);
	const content = contentFor(raw) ?? Object.freeze({ kind: 'content', type: 'unit', raw, name: raw.slice(1), id: -1 });
	const unit = {
		kind: 'unit',
		type: content,
		name: opts.name ?? `${content.name}${nextObjectId}`,
		id: opts.id ?? nextObjectId++,
		x: Number(opts.x ?? 0),
		y: Number(opts.y ?? 0),
		team: teamId(opts.team ?? TEAM_IDS.sharded),
		flag: Number(opts.flag ?? 0),
		health: Number(opts.health ?? 100),
		maxHealth: Number(opts.maxHealth ?? opts.health ?? 100),
		dead: opts.dead === true,
		flying: opts.flying === true || opts.air === true,
		controller: null,
		controllerSetTick: null,
		ai: null,
		items: { ...(opts.items ?? {}) },
		payload: Array.isArray(opts.payload) ? [...opts.payload] : [],
		payloadCapacity: Number(opts.payloadCapacity ?? 0),
		stackItem: opts.stackItem ?? null,
		stackAmount: Number(opts.stackAmount ?? 0),
		range: Number(opts.range ?? 40),
		statuses: new Map()
	};
	if (opts.health !== undefined && opts.dead === undefined) unit.dead = unit.health <= 0;
	if (opts.enabled !== undefined) unit.enabled = !!opts.enabled;
	return unit;
}

export function unitAlive(unit) {
	return !!unit && unit.kind === 'unit' && !unit.dead && unit.health > 0;
}

export function resetObjectIdsForTests(value = 1) {
	nextObjectId = value;
}

/* ------------------------------------------------------------------ *
 * World state
 * ------------------------------------------------------------------ */

export function createTile() {
	return {
		floor: contentFor('@stone'),
		ore: null,
		block: contentFor('@air'),
		team: TEAM_IDS.derelict,
		rotation: 0,
		building: null
	};
}

export class World {
	constructor(options = {}) {
		this.options = options;
		this.tick = 0;
		this.timeMs = 0;
		this.width = Number(options.width ?? 256);
		this.height = Number(options.height ?? 256);
		this.mapw = this.width;
		this.maph = this.height;
		this.seed = options.seed ?? 1;
		this.rng = new DeterministicRandom(this.seed);
		this.flags = new Map();
		if (options.flags instanceof Map) for (const [k, v] of options.flags) this.flags.set(k, !!v);
		else if (options.flags && typeof options.flags === 'object') {
			for (const [k, v] of Object.entries(options.flags)) this.flags.set(k, !!v);
		}
		this.devices = new Map();
		this.units = [];
		this.players = [];
		this.spawns = [];
		this.tiles = new Map();
		this.weathers = new Map();
		this.rules = {
			waveTimer: true, waves: true, waveSending: true, attackMode: false,
			waveSpacing: 60 * 60, wave: 1, wavetime: 0,
			enemyCoreBuildRadius: 0, dropZoneRadius: 0, unitCap: 0,
			lighting: false, canGameOver: true, pauseDisabled: false,
			musicVolume: 1, ambientLight: 0, unitLight: false,
			solarMultiplier: 1, dragMultiplier: 1, mission: '',
			logicUnitControl: true, logicUnitBuild: true, logicUnitDeconstruct: true,
			bannedBlocks: new Set(), bannedUnits: new Set(),
			...options.rules
		};
		if (options.wave !== undefined) this.rules.wave = Number(options.wave);
		this.effects = [];
		this.explosions = [];
		this.messages = [];
		this.localePrints = [];
		this.sounds = [];
		this.clientData = [];
		this.syncLog = [];
		this.markers = new Map();
		this.cutscene = { active: false, hideHud: false, x: 0, y: 0, speed: 1, zoom: 1 };
		this.queryResult = [];
		this.syncEnabled = options.syncEnabled !== false;
		this.registerDevice = (dev, opts = {}) => {
			if (!dev) return dev;
			if (dev.name) this.devices.set(dev.name, dev);
			if (dev.kind === 'device' && (dev.type === '@core' || dev.blockFlag === 'core')) {
				if (dev.team === undefined) dev.team = TEAM_IDS.sharded;
			}
			if (opts.link !== false && dev.kind === 'device' && !dev.vars?.size) { /* linked list is separate */ }
			return dev;
		};
		if (options.devices) {
			if (options.devices instanceof Map) for (const [k, d] of options.devices) { this.devices.set(k, d); if (!d.name) d.name = k; }
			else for (const [k, d] of Object.entries(options.devices)) { if (d && !d.name) d.name = k; this.devices.set(k, d); }
		}
		if (Array.isArray(options.units)) for (const u of options.units) this.addUnit(u);
		if (Array.isArray(options.players)) this.players = [...options.players];
		if (Array.isArray(options.spawns)) this.spawns = options.spawns.map(s => ({ ...s }));
		if (options.weathers) {
			const entries = options.weathers instanceof Map ? options.weathers : Object.entries(options.weathers);
			for (const [k, v] of entries) this.weathers.set(String(k).replace(/^@/, ''), !!v);
		}
		if (options.model === 'tilemap' || options.tiles) this.seedTiles(options.tiles);
	}

	seedTiles(tiles = {}) {
		if (Array.isArray(tiles)) {
			for (const t of tiles) this.setTile(t.x, t.y, t);
		} else if (tiles && typeof tiles === 'object') {
			for (const [key, t] of Object.entries(tiles)) {
				const [x, y] = key.split(',').map(Number);
				if (Number.isFinite(x) && Number.isFinite(y)) this.setTile(x, y, t);
			}
		}
	}

	deviceByName(name) {
		if (name && typeof name === 'object' && name.kind === 'device') return name;
		return this.devices.get(String(name)) ?? null;
	}

	addDevice(dev, name) {
		if (name) dev.name = name;
		if (dev.name) this.devices.set(dev.name, dev);
		return dev;
	}

	addUnit(unit) {
		if (!unit || unit.kind !== 'unit') return unit;
		if (!unit.id) unit.id = nextObjectId++;
		if (!this.units.includes(unit)) this.units.push(unit);
		return unit;
	}

	removeUnit(unit) {
		const i = this.units.indexOf(unit);
		if (i >= 0) this.units.splice(i, 1);
	}

	teamsUnits(team, type) {
		const t = teamId(team);
		return this.units.filter(u => unitAlive(u) && (t === null || u.team === t) &&
			(!type || (u.type && (u.type.raw === type.raw || u.type.name === type.name))));
	}

	createUnit(type, opts = {}) {
		const u = makeUnit(type, opts);
		return this.addUnit(u);
	}

	removeExpiredControllers() {
		for (const u of this.units) {
			if (u.dead) {
				u.controller = null;
				u.ai = null;
				continue;
			}
			if (u.controller && u.controllerSetTick != null &&
				this.tick - u.controllerSetTick > CONTROL_TIMEOUT) {
				u.controller = null;
				u.controllerSetTick = null;
				u.ai = null;
			}
		}
	}

	advanceTick() {
		this.tick++;
		this.timeMs = this.tick * 1000 / TICKS_PER_SECOND;
		this.removeExpiredControllers();
		// A minimal deterministic world evolution for preset scripts.
		if (typeof this.options.onTick === 'function') this.options.onTick(this);
		for (const entry of this.options.tickScript ?? []) {
			if (entry.tick === this.tick) {
				if (typeof entry.run === 'function') entry.run(this);
				if (entry.unit && entry.action === 'move') {
					entry.unit.x = entry.x ?? entry.unit.x;
					entry.unit.y = entry.y ?? entry.unit.y;
				}
			}
		}
	}

	tileAt(x, y, create = false) {
		const tx = Math.round(Number(x) || 0), ty = Math.round(Number(y) || 0);
		if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return null;
		const key = `${tx},${ty}`;
		let tile = this.tiles.get(key);
		if (!tile && create) {
			tile = createTile();
			this.tiles.set(key, tile);
		}
		return tile ?? null;
	}

	setTile(x, y, data = {}) {
		const tx = Math.round(Number(x) || 0), ty = Math.round(Number(y) || 0);
		if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return null;
		const key = `${tx},${ty}`;
		const tile = this.tiles.get(key) ?? createTile();
		if (data.floor !== undefined) tile.floor = data.floor === null ? null : contentFor(data.floor);
		if (data.ore !== undefined) tile.ore = data.ore === null ? null : contentFor(data.ore);
		if (data.block !== undefined) tile.block = data.block === null ? null : contentFor(data.block);
		if (data.team !== undefined) tile.team = teamId(data.team);
		if (data.rotation !== undefined) tile.rotation = Number(data.rotation) || 0;
		if (data.building !== undefined) tile.building = data.building;
		this.tiles.set(key, tile);
		return tile;
	}

	allTiles() {
		return [...this.tiles.entries()].map(([key, tile]) => {
			const [x, y] = key.split(',').map(Number);
			return { x, y, tile };
		});
	}

	allBuildings() {
		const list = [];
		const seen = new Set();
		for (const d of this.devices.values()) {
			if (!d || d.kind !== 'device' || d.vars instanceof Map) continue;
			if (seen.has(d)) continue;
			seen.add(d);
			list.push(d);
		}
		for (const tile of this.tiles.values()) {
			const b = tile.building;
			if (b && !seen.has(b)) { seen.add(b); list.push(b); }
		}
		return list;
	}
}

export function createWorld(options = {}) {
	return new World(options);
}
