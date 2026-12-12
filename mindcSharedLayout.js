/*
The cross-program shared-memory ABI, as a value instead of a convention.

Two Mindustry processors share physical memory blocks, but neither program can
see the other at compile time. The contract is therefore entirely declarative:

  - the same shared blocks, in the same declaration order, with the same
    sizes and stable ids;
  - the same shared objects, in the same declaration order, so they land on
    the same cells.

Until now nothing checked that contract: two programs that disagreed compiled
successfully and only misbehaved at run time. This module turns the layout the
generator actually produced into a manifest, hashes the ABI-relevant part, and
compares two manifests. It is the static half of the "shared segment linking"
model; the runtime half is the stable-id chain (`stableIdToBuilding`).

What the hash covers:
  - the shared blocks, in declaration order (bases are accumulated in that
    order, so reordering them moves every object);
  - the reserved cell count (slot 2 capacity / slot 3 base are part of the
    ABI);
  - every shared allocation's region, as `{name, stableId, offset, size}`.

What it deliberately does not cover:
  - the mangled name of a BLOCK -- `stableId` is the block's identity, and
    renaming a block in the UI must not break the ABI;
  - private blocks and private objects -- each program owns those;
  - the runtime `@links` order -- stable ids exist precisely so that it does
    not matter;
  - whether a program initialized an object -- an owner and a non-owner must
    match, and the pairing tool warns if both initialize it.
*/

export const SHARED_LAYOUT_VERSION = 1;

/**
 * @param {unknown} value
 * @returns {number}
 */
function num(value) {
	const number = Number(value);
	return Number.isFinite(number) ? number : 0;
}

/**
 * JSON with object keys in a fixed order, so the same manifest always hashes
 * the same way. `JSON.stringify` preserves insertion order, which would make
 * the digest depend on how an object happened to be built.
 *
 * @param {unknown} value
 * @returns {string}
 */
function stableStringify(value) {
	if (value === null || value === undefined) return 'null';
	if (typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) {
		return `[${value.map(stableStringify).join(',')}]`;
	}
	const keys = Object.keys(value).sort();
	return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/**
 * The ABI-relevant projection of a manifest: the hash itself is dropped and
 * object regions are sorted, but the object NAME stays in.
 *
 * A name is not cosmetic here. Two programs refer to the same shared cells by
 * the same source symbol, so `first` at offset 4 on one side and `first` at
 * offset 8 on the other is a real disagreement even when the SET of regions is
 * identical. The block name is excluded instead: `stableId` is the block's
 * identity, and renaming a block in the UI must not break the ABI.
 *
 * @param {any} manifest
 * @returns {string}
 */
export function canonicalSharedLayout(manifest) {
	const objects = (manifest?.objects ?? [])
		.map(object => ({
			name: String(object?.name ?? ''),
			stableId: num(object?.stableId),
			offset: num(object?.offset),
			size: num(object?.size)
		}))
		.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
			|| (left.stableId - right.stableId)
			|| (left.offset - right.offset) || (left.size - right.size));
	return stableStringify({
		version: num(manifest?.version),
		reserve: num(manifest?.reserve),
		blocks: (manifest?.blocks ?? []).map(block => ({
			stableId: num(block?.stableId),
			size: num(block?.size)
		})),
		objects
	});
}

/**
 * A short digest of {@link canonicalSharedLayout}. FNV-1a with two different
 * primes, printed as 16 hex digits: enough to catch a real mismatch, cheap
 * enough to run in the browser, and dependency-free.
 *
 * @param {any} manifest
 * @returns {string}
 */
export function sharedLayoutHash(manifest) {
	const text = canonicalSharedLayout(manifest);
	let low = 0x811c9dc5;
	let high = 0x9e3779b9;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		low ^= code;
		low = Math.imul(low, 0x01000193) >>> 0;
		high ^= (code + index) & 0xff;
		high = Math.imul(high, 0x85ebca6b) >>> 0;
	}
	return low.toString(16).padStart(8, '0') + high.toString(16).padStart(8, '0');
}

/**
 * Build the manifest for one compiled program.
 *
 * @param {{
 *   blocks?: {role?: string, stableId?: number|null, size?: number}[],
 *   allocations?: {name?: string, stableId?: number, position?: number, offset?: number, size?: number, initialized?: boolean}[],
 *   reservedSize?: number
 * }} [input]
 * @returns {{version: number, reserve: number,
 *   blocks: {stableId: number, size: number}[],
 *   objects: {name: string, stableId: number, offset: number, size: number, initialized: boolean}[],
 *   hash: string}}
 */
export function buildSharedLayout({ blocks = [], allocations = [], reservedSize = 4 } = {}) {
	const manifest = {
		version: SHARED_LAYOUT_VERSION,
		reserve: num(reservedSize),
		blocks: (blocks ?? [])
			.filter(block => block && block.role === 'shared')
			.map(block => ({ stableId: num(block.stableId), size: num(block.size) })),
		objects: (allocations ?? []).map(allocation => ({
			name: String(allocation?.name ?? ''),
			stableId: num(allocation?.stableId),
			offset: num(allocation?.position ?? allocation?.offset),
			size: num(allocation?.size),
			/*
			Kept in the manifest, but NOT in the hash: an owner and a
			non-owner have the same layout, and only one of them initializes
			the cells. A pairing tool reports a conflict instead.
			*/
			initialized: allocation?.initialized !== false
		}))
	};
	manifest.hash = sharedLayoutHash(manifest);
	return manifest;
}

/**
 * Object names in the manifest are assembly symbols (`g:.data`). They are used
 * verbatim in the hash, because both programs mangle identically, but a
 * diagnostic reads better without the prefix.
 *
 * @param {string} name
 * @returns {string}
 */
function displayName(name) {
	const text = String(name ?? '');
	const cleaned = text.replace(/^g:\.?/, '').replace(/^f:[^.]+\./, '');
	return cleaned || text;
}

/**
 * Two programs writing the same shared object at startup can overwrite each
 * other's state non-deterministically. It is not a layout disagreement -- the
 * owner/non-owner pair is expected to differ here -- so it is a warning.
 *
 * @param {any} left
 * @param {any} right
 * @returns {string[]}
 */
function initializationConflicts(left, right) {
	const byName = list => new Map((list ?? [])
		.map(object => [String(object?.name ?? ''), object]));
	const leftObjects = byName(left?.objects);
	const rightObjects = byName(right?.objects);
	const conflicts = [];
	for (const [name, object] of leftObjects) {
		const other = rightObjects.get(name);
		if (other && object?.initialized !== false && other?.initialized !== false) {
			conflicts.push(`shared object '${displayName(name) || '(unnamed object)'}' `
				+ 'is initialized by both programs');
		}
	}
	return conflicts;
}

/**
 * Compare two manifests, producing messages a build log can print directly.
 * Object names are part of the ABI (they are the shared symbol), but the
 * assembly prefix is dropped from the message only.
 *
 * @param {any} left
 * @param {any} right
 * @returns {{ok: boolean, hash: [string|null, string|null],
 *   differences: string[], warnings: string[]}}
 */
export function compareSharedLayouts(left, right) {
	const differences = [];
	if (!left || !right) {
		return {
			ok: false,
			hash: [left?.hash ?? null, right?.hash ?? null],
			differences: ['one program produced no shared layout'],
			warnings: []
		};
	}
	const warnings = initializationConflicts(left, right);
	if (canonicalSharedLayout(left) === canonicalSharedLayout(right)) {
		return { ok: true, hash: [left.hash, right.hash], differences, warnings };
	}
	if (num(left.version) !== num(right.version)) {
		differences.push(`layout version ${num(left.version)} vs ${num(right.version)}`);
	}
	if (num(left.reserve) !== num(right.reserve)) {
		differences.push(`reserved cells ${num(left.reserve)} vs ${num(right.reserve)}`);
	}
	const blockCount = Math.max(left.blocks?.length ?? 0, right.blocks?.length ?? 0);
	for (let index = 0; index < blockCount; index++) {
		const a = left.blocks?.[index];
		const b = right.blocks?.[index];
		if (!a || !b) {
			differences.push(`shared block #${index + 1} exists on only one side`);
			continue;
		}
		if (num(a.stableId) !== num(b.stableId) || num(a.size) !== num(b.size)) {
			differences.push(`shared block #${index + 1}: stableId ${num(a.stableId)} size `
				+ `${num(a.size)} vs stableId ${num(b.stableId)} size ${num(b.size)}`);
		}
	}
	const byName = list => new Map((list ?? []).map(object => [String(object?.name ?? ''), object]));
	const leftObjects = byName(left.objects);
	const rightObjects = byName(right.objects);
	for (const [name, object] of leftObjects) {
		const other = rightObjects.get(name);
		const label = displayName(name) || '(unnamed object)';
		if (!other) {
			differences.push(`object '${label}' is only in the left program`);
			continue;
		}
		for (const field of ['stableId', 'offset', 'size']) {
			if (num(object?.[field]) !== num(other?.[field])) {
				differences.push(`object '${label}' ${field}: `
					+ `${num(object?.[field])} vs ${num(other?.[field])}`);
			}
		}
	}
	for (const name of rightObjects.keys()) {
		if (!leftObjects.has(name)) {
			differences.push(`object '${displayName(name) || '(unnamed object)'}' `
				+ 'is only in the right program');
		}
	}
	if (differences.length === 0) differences.push('shared layout differs');
	return { ok: false, hash: [left.hash, right.hash], differences, warnings };
}

/**
 * Human-readable dump, used by the verifier and by `--json` output.
 *
 * @param {any} manifest
 * @returns {string[]}
 */
export function describeSharedLayout(manifest) {
	if (!manifest) return ['(no shared layout)'];
	const lines = [`hash ${manifest.hash}`, `version ${manifest.version}, reserve ${manifest.reserve}`];
	(manifest.blocks ?? []).forEach((block, index) => {
		lines.push(`  block #${index + 1}: stableId ${block.stableId}, size ${block.size}`);
	});
	(manifest.objects ?? []).forEach(object => {
		lines.push(`  object '${object.name}': stableId ${object.stableId}, `
			+ `offset ${object.offset}, size ${object.size}`
			+ (object.initialized === false ? ', not initialized' : ''));
	});
	return lines;
}
