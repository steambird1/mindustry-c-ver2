/**
 * Shared scenario helpers: memory-block specs, target version, and reusable
 * `// WORLD: name` presets under `testers/unit_tests/stdlib/worlds/`.
 *
 * A preset is a JS/ESM module (default export object or function returning an
 * object) or a JSON file with the same declarative fields as a live scenario:
 *
 *   memoryBlocks: [{ name: 'bank1', size: 64, role: 'private', stableId: null }]
 *   devices:      [{ name: 'switch1', block: 'switch', enabled: true, ... }]
 *   units:        [{ type: 'dagger', team: 'sharded', x: 20, y: 20, ... }]
 *   rules:        { wave: 42 }
 *   tiles:        [{ x: 3, y: 4, block: 'router' }]
 *   flags:        ['ready']
 *   ticks:        8
 *   graphics:     false
 *   links:        { proc1: ['message1', 'switch1'] }
 *
 * Tests can add/override individual entries with their own annotations.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { annotationsOf, hasBareAnnotation } from './annotations.mjs';

const TOOLS = import.meta.dirname ?? path.resolve('.');
const ROOT = path.resolve(TOOLS, '..', '..');
const UNIT = path.join(ROOT, 'testers', 'unit_tests');
export const WORLDS_DIR = path.join(UNIT, 'stdlib', 'worlds');

/** Parse one `name=size[:role[:stableId]]` list (comma separated). */
export function parseMemoryBlockSpec(text) {
	const blocks = [];
	for (const part of String(text ?? '').split(',')) {
		const [name, rest] = part.split('=').map(value => value.trim());
		if (!name || !rest) continue;
		const [sizeText, roleText, stableText, ...extra] = rest.split(':').map(value => value.trim());
		if (extra.length) throw new Error(`invalid memory block spec: ${part}`);
		const size = Number.parseInt(sizeText, 10);
		if (!Number.isInteger(size) || size <= 0) {
			throw new Error(`invalid memory block size in: ${part}`);
		}
		const stableId = stableText ? Number.parseInt(stableText, 10) : null;
		if (stableText && (!Number.isInteger(stableId) || stableId <= 0)) {
			throw new Error(`invalid memory block stable id in: ${part}`);
		}
		blocks.push({
			name,
			size,
			role: String(roleText ?? '').toLowerCase() === 'shared' ? 'shared' : 'private',
			stableId: Number.isInteger(stableId) && stableId > 0 ? stableId : null
		});
	}
	return blocks;
}

/** Parse every `// MEMORY:` annotation in a source file. */
export function parseMemoryBlocks(source) {
	const lines = annotationsOf(source, 'MEMORY');
	if (!lines.length) return [];
	return parseMemoryBlockSpec(lines.join(','));
}

/** Normalize preset `memoryBlocks` arrays (objects or spec strings). */
export function normalizeMemoryBlocks(value) {
	if (!value) return [];
	if (typeof value === 'string') return parseMemoryBlockSpec(value);
	const out = [];
	for (const block of value) {
		if (typeof block === 'string') {
			out.push(...parseMemoryBlockSpec(block));
			continue;
		}
		if (!block || !block.name) continue;
		const size = Number.parseInt(block.size, 10);
		if (!Number.isInteger(size) || size <= 0) throw new Error(`invalid preset memory block: ${JSON.stringify(block)}`);
		const stableId = block.stableId === undefined || block.stableId === null
			? null : Number.parseInt(block.stableId, 10);
		out.push({
			name: String(block.name),
			size,
			role: String(block.role ?? '').toLowerCase() === 'shared' ? 'shared' : 'private',
			stableId: Number.isInteger(stableId) && stableId > 0 ? stableId : null
		});
	}
	return out;
}

/** `// VERSION: ...` or a fallback (default target used by the test tools). */
export function parseTargetVersion(source, fallback = 154.3) {
	const value = Number.parseFloat(annotationsOf(source, 'VERSION')[0] ?? '');
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function worldPresetName(source) {
	const value = annotationsOf(source, 'WORLD')[0]?.trim();
	return value || null;
}

/** Load a named preset from `testers/unit_tests/stdlib/worlds/`. */
export async function loadWorldPreset(name) {
	const text = String(name ?? '').trim();
	if (!text) return null;
	if (!/^[A-Za-z0-9_.\/-]+$/.test(text) || text.split(/[\\/]/).includes('..')) {
		throw new Error(`invalid WORLD preset name: ${name}`);
	}
	const base = path.join(WORLDS_DIR, text);
	const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.json`];
	const file = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
	if (!file) throw new Error(`WORLD preset not found: ${name} (looked under ${WORLDS_DIR})`);
	let data;
	if (file.endsWith('.json')) {
		data = JSON.parse(fs.readFileSync(file, 'utf8'));
	} else {
		const module = await import(pathToFileURL(file).href);
		data = module?.default ?? module;
		if (typeof data === 'function') data = await data();
	}
	if (!data || typeof data !== 'object') {
		throw new Error(`WORLD preset ${name} must export an object (or a function returning one)`);
	}
	return normalizePreset(data);
}

export function normalizePreset(preset) {
	const out = {
		memoryBlocks: normalizeMemoryBlocks(preset.memoryBlocks),
		devices: Array.isArray(preset.devices) ? preset.devices.map(d => ({ ...d })) : [],
		units: Array.isArray(preset.units) ? preset.units.map(u => ({ ...u })) : [],
		tiles: Array.isArray(preset.tiles) ? preset.tiles.map(t => ({ ...t })) : [],
		flags: Array.isArray(preset.flags) ? [...preset.flags] : [],
		rules: { ...(preset.rules ?? {}) },
		world: { ...(preset.world ?? {}) },
		links: new Map(),
		observeRules: Array.isArray(preset.observeRules) ? [...preset.observeRules] : []
	};
	if (preset.width !== undefined) out.world.width = preset.width;
	if (preset.height !== undefined) out.world.height = preset.height;
	for (const key of ['ticks', 'graphics', 'logicUpdate']) {
		if (preset[key] !== undefined) out[key] = preset[key];
	}
	if (preset.processor && typeof preset.processor === 'object') out.processor = { ...preset.processor };
	if (preset.peer && typeof preset.peer === 'object') out.peer = { ...preset.peer };
	const linkSource = preset.links;
	if (linkSource instanceof Map) {
		for (const [name, targets] of linkSource) out.links.set(name, [...targets]);
	} else if (linkSource && typeof linkSource === 'object') {
		for (const [name, targets] of Object.entries(linkSource)) {
			out.links.set(name, Array.isArray(targets) ? [...targets] : [targets]);
		}
	}
	return out;
}

/** Merge named entries; later entries replace earlier ones with the same name. */
export function mergeNamed(base, extra) {
	const out = [];
	const index = new Map();
	for (const item of [...(base ?? []), ...(extra ?? [])]) {
		if (!item) continue;
		if (item.name !== undefined) {
			if (index.has(item.name)) out[index.get(item.name)] = { ...item };
			else {
				index.set(item.name, out.length);
				out.push({ ...item });
			}
		} else {
			out.push({ ...item });
		}
	}
	return out;
}

export function loadPresetForSource(source) {
	const name = worldPresetName(source);
	return name ? loadWorldPreset(name) : Promise.resolve(null);
}

export function noMemoryRequested(source) {
	return hasBareAnnotation(source, 'NO-MEMORY');
}

export { annotationsOf, hasBareAnnotation };
