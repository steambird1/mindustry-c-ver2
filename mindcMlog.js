/*
 * A small pass over the generated mlog, run BEFORE `Instruction.output()`.
 *
 * At this point jump targets are still `InstructionReferrer` objects, so
 * removing an instruction is safe: `raw_scan` will register every referrer
 * again at the new position. After `output()` the numbers are frozen, and the
 * pass would have to repair every jump and switch table by hand.
 *
 * The pass only looks at straight-line runs between barriers. A barrier is a
 * side effect, a jump, a value that is still a `{placeholder}`, or anything
 * the pass does not understand; being conservative is the point.
 */

import { Instruction } from "./mindcInstruction.js";

const PURE = new Set([
	'set', 'op', 'select', 'read', 'lookup', 'sensor', 'getlink', 'packcolor'
]);

const BARRIER = new Set([
	'jump', 'end', 'stop', 'write', 'print', 'printflush', 'printchar',
	'format', 'draw', 'drawflush', 'control', 'ucontrol', 'wait', 'asm',
	'cutscene', 'setrule', 'spawn', 'status', 'weather', 'effect'
]);

/**
 * Split an instruction line into tokens, keeping a quoted string in one
 * token even when it contains spaces.
 *
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
	const tokens = [];
	let current = '';
	let quote = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '"' && text[i - 1] !== '\\') {
			quote = !quote;
			current += ch;
			continue;
		}
		if (!quote && (ch === ' ' || ch === '\t')) {
			if (current) { tokens.push(current); current = ''; }
			continue;
		}
		current += ch;
	}
	if (current) tokens.push(current);
	return tokens;
}

/**
 * The operand index that receives the result of a pure instruction.
 *
 * @param {string[]} tokens
 * @returns {number}
 */
function targetIndex(tokens) {
	switch (tokens[0]) {
		case 'set': return 1;
		case 'op': return 2;
		case 'lookup': return 2;
		case 'select': return 1;
		case 'read': return 1;
		case 'sensor': return 1;
		case 'getlink': return 1;
		case 'packcolor': return 1;
		default: return -1;
	}
}

/**
 * Whether this leaf must stop optimisation on both sides.
 *
 * @param {any} node
 * @param {Set<any>} protectedNodes
 * @returns {boolean}
 */
function isBarrier(node, protectedNodes) {
	if (!node || !node.content) return true;
	if (protectedNodes.has(node)) return true;
	if (node.content.includes('{') || node.content.includes('}')) return true;
	const tokens = tokenize(node.content);
	if (!tokens.length || !PURE.has(tokens[0])) return true;
	// Computed jumps and function entries are line-number sensitive.
	if (node.content.includes('@counter')) return true;
	const target = tokens[targetIndex(tokens)];
	if (!target || target === '@counter') return true;
	return BARRIER.has(tokens[0]);
}

/**
 * Flatten every group except the rare `noLineCount` ones (asm labels), which
 * stay opaque. The grouping has no other meaning by the time output runs,
 * EXCEPT for numeric `referrer` offsets: those are relative to the start of
 * the group they live in. Flattening records each target's old absolute line
 * so the offsets can be rewritten after instructions are removed.
 *
 * Subtree groups marked `mlogProtected` are still flattened for line-number
 * accounting, but every instruction under them is collected in
 * `intrinsicProtected` so the peephole passes treat it as immutable.
 *
 * @param {Instruction} root
 * @returns {{leaves: any[], lineLeaves: any[], numeric: {leaf: any, index: number, targetOld: number}[], intrinsicProtected: Set<any>}}
 */
function flatten(root) {
	const leaves = [];
	const lineLeaves = [];
	const numeric = [];
	const intrinsicProtected = new Set();
	let nextLine = 0;
	const visit = (node, base, inheritedProtected = false) => {
		if (!node) return;
		if (node.isInstructionReferrer) { leaves.push(node); return; }
		if (!node.isInstructionGroup) {
			const referrers = node.referrer ?? [];
			for (let i = 0; i < referrers.length; i++) {
				if (typeof referrers[i] === 'number') {
					numeric.push({ leaf: node, index: i, targetOld: base + referrers[i] });
				}
			}
			node.__mlogPos = lineLeaves.length;
			lineLeaves.push(node);
			leaves.push(node);
			if (inheritedProtected || node.getAttribute?.('mlogProtected') === true) {
				intrinsicProtected.add(node);
				/*
				Keep the marker on the leaf itself: optimizeMlog returns a flat
				tree, so a later pass must still see that this instruction is
				part of a protected layout.
				*/
				node.setAttribute?.('mlogProtected', true);
			}
			nextLine++;
			return;
		}
		const protectedGroup = inheritedProtected
			|| node.getAttribute?.('mlogProtected') === true;
		if (node.getAttribute?.('noLineCount')) {
			leaves.push(node);
			if (protectedGroup) intrinsicProtected.add(node);
			return;
		}
		const groupBase = nextLine;
		for (const child of node.instructions ?? []) visit(child, groupBase, protectedGroup);
	};
	visit(root, 0);
	return { leaves, lineLeaves, numeric, intrinsicProtected };
}

/**
 * Every instruction that a referrer writes into, or that a numeric group
 * offset points at. Removing one would leave a jump pointing at a line that no
 * longer exists.
 *
 * @param {any[]} leaves
 * @param {{leaf: any, index: number, targetOld: number}[]} numeric
 * @param {any[]} lineLeaves
 * @returns {Set<any>}
 */
function collectProtected(leaves, numeric, lineLeaves, intrinsicProtected = null) {
	const protectedNodes = new Set();
	for (const node of leaves) {
		if (node?.isInstructionReferrer && node.towards) protectedNodes.add(node.towards);
	}
	for (const reference of numeric) {
		const target = lineLeaves[reference.targetOld];
		if (target) protectedNodes.add(target);
	}
	/*
	A whole subtree marked `mlogProtected` is immutable: computed handler
	addresses and jump tables depend on its exact instruction layout. It is
	still included in lineLeaves above so later numeric referrers are remapped
	around it.
	*/
	for (const node of intrinsicProtected ?? []) protectedNodes.add(node);
	return protectedNodes;
}

/**
 * Read the operands of one instruction, excluding its destination and its own
 * self-reads. A value that is only read to compute itself does not keep the
 * definition alive.
 *
 * @param {any} leaf
 * @returns {string[]}
 */
function readOperands(leaf) {
	if (!leaf?.content) return [];
	const tokens = tokenize(leaf.content);
	const index = targetIndex(tokens);
	const target = index >= 0 ? tokens[index] : null;
	const result = [];
	for (let i = 0; i < tokens.length; i++) {
		if (i === index) continue;
		if (target && tokens[i] === target) continue;
		result.push(tokens[i]);
	}
	return result;
}

/**
 * Count how often every name is read by the whole program.
 *
 * @param {any[]} leaves
 * @returns {Map<string, number>}
 */
function countReads(leaves) {
	const counts = new Map();
	for (const leaf of leaves) {
		for (const operand of readOperands(leaf)) {
			counts.set(operand, (counts.get(operand) ?? 0) + 1);
		}
	}
	return counts;
}

/**
 * Whether `target` is read again after `startPos`, before a new definition
 * gives it another value. The consumer at `allowedPos` does not count.
 *
 * @param {any[]} leaves
 * @param {number} startPos
 * @param {string} target
 * @returns {boolean}
 */
function hasAnotherUseAfter(leaves, startPos, target) {
	for (let i = startPos; i < leaves.length; i++) {
		const leaf = leaves[i];
		if (!leaf?.content) continue;
		if (readOperands(leaf).includes(target)) return true;
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		if (index >= 0 && tokens[index] === target) return false;
	}
	return false;
}

/**
 * @param {string?} token
 * @returns {boolean}
 */
function isIntegerText(token) {
	return typeof token === 'string' && /^-?\d+$/.test(token);
}

/**
 * Whether `token` is already known to hold an integer value.
 *
 * @param {string?} token
 * @param {Set<string>} integral
 * @returns {boolean}
 */
function isIntegralValue(token, integral) {
	return isIntegerText(token) || (typeof token === 'string' && integral.has(token));
}

/**
 * Remove a `floor`/`ceil`/`round` whose input is already integral.
 *
 * This is the product-level half of A3. The generator removes the floors it
 * can prove redundant; this catches the ones introduced by a helper or an
 * inlined expression after the generator's type facts were lost.
 *
 * @param {any[]} block
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function foldRedundantFloors(block, protectedNodes) {
	const integral = new Set();
	for (const leaf of block) {
		if (!leaf?.content) continue;
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		if (index < 0) continue;
		const target = tokens[index];
		if (!target || target === '@counter') continue;

		if (tokens[0] === 'op' && ['floor', 'ceil', 'round'].includes(tokens[1])
			&& target === tokens[3] && isIntegralValue(tokens[3], integral)
			&& !protectedNodes.has(leaf)) {
			leaf.content = '';
			continue;
		}

		let fact = false;
		switch (tokens[0]) {
			case 'set':
				fact = isIntegralValue(tokens[2], integral);
				break;
			case 'select':
				fact = tokens.length >= 7
					&& isIntegralValue(tokens[5], integral)
					&& isIntegralValue(tokens[6], integral);
				break;
			case 'op': {
				const operation = tokens[1];
				const operands = [tokens[3], tokens[4]].filter(value => value && value !== 'x');
				if (['floor', 'ceil', 'round', 'and', 'or', 'xor', 'shl', 'shr',
					'ushr', 'idiv', 'equal', 'notEqual', 'lessThan', 'lessThanEq',
					'greaterThan', 'greaterThanEq', 'strictEqual'].includes(operation)) {
					fact = true;
				} else if (['add', 'sub', 'mul', 'mod', 'abs', 'min', 'max'].includes(operation)) {
					fact = operands.every(value => isIntegralValue(value, integral));
				}
				break;
			}
			case 'lookup':
			case 'getlink':
				fact = true;
				break;
			case 'read':
			case 'sensor':
				fact = false;
				break;
		}
		if (fact) integral.add(target);
		else integral.delete(target);
	}
}

/**
 * Operand token positions that read values for copy propagation. The
 * destination and fixed keywords (the operation in `op`, the condition kind in
 * `select`, the table name in `lookup`) are not operands.
 *
 * @param {string[]} tokens
 * @returns {number[]}
 */
function copyReadIndexes(tokens) {
	const op = tokens[0];
	switch (op) {
		case 'set': return tokens.length > 2 ? [2] : [];
		case 'op': return tokens.slice(3).map((_, i) => i + 3);
		case 'select': return tokens.slice(3).map((_, i) => i + 3);
		case 'read':
		case 'sensor':
		case 'getlink':
		case 'packcolor':
			return tokens.slice(2).map((_, i) => i + 2);
		case 'lookup': return tokens.length > 3 ? [3] : [];
		default: return [];
	}
}

function isCopyableSource(token) {
	if (typeof token !== 'string' || !token) return false;
	if (token.startsWith('@') || token.startsWith('"') || token.startsWith("'")) return false;
	if (/^-?\d+(?:\.\d+)?$/.test(token)) return false;
	return true;
}

function copyStateEqual(a, b) {
	if (a === b) return true;
	if (a === null || b === null) return false;
	if (a.size !== b.size) return false;
	for (const [key, value] of a) {
		if (!b.has(key) || b.get(key) !== value) return false;
	}
	return true;
}

function meetCopyStates(a, b) {
	if (a === null) return b;
	if (b === null) return a;
	if (a.size === 0 || b.size === 0) return new Map();
	const out = new Map();
	for (const [key, value] of a) {
		if (b.has(key) && b.get(key) === value) out.set(key, value);
	}
	return out;
}

function resolveCopyToken(token, copies) {
	let current = token;
	for (let depth = 0; depth < 8; depth++) {
		if (!copies.has(current)) break;
		const next = copies.get(current);
		if (!next || next === current) break;
		current = next;
	}
	return current;
}

function invalidateCopyState(copies, name) {
	if (!name) return;
	copies.delete(name);
	for (const [key, value] of copies) {
		if (value === name) copies.delete(key);
	}
}

/**
 * Transfer copy facts through one instruction. `null` is the dataflow top
 * (no path facts known yet); barriers clear the state conservatively.
 *
 * @param {Map<string, string>|null} inState
 * @param {any} leaf
 * @param {Set<any>} protectedNodes
 * @returns {Map<string, string>|null}
 */
function transferCopyState(inState, leaf, protectedNodes) {
	if (!leaf?.content) return inState;
	const tokens = tokenize(leaf.content);
	if (!tokens.length) return inState;
	/*
	Jumps can be marked line-sensitive/protected because a referrer patches
	their placeholder, but they do not write registers: copies stay available
	across a branch/loop edge.
	*/
	if (tokens[0] === 'jump') return inState;
	if (protectedNodes.has(leaf)) return new Map();
	if (!PURE.has(tokens[0]) || (tokens[0] === 'set' && tokens[1] === '@counter')) {
		return new Map();
	}
	if (inState === null) return null;
	const next = new Map(inState);
	const targetPos = targetIndex(tokens);
	const target = targetPos >= 0 ? tokens[targetPos] : null;
	if (target) {
		invalidateCopyState(next, target);
		if (tokens[0] === 'set' && tokens.length >= 3
			&& (isInlineAliasTarget(target) || target.includes('__tempsym'))) {
			const source = resolveCopyToken(tokens[2], next);
			if (isCopyableSource(source) && target !== source && !target.startsWith('@')) {
				next.set(target, source);
			}
		}
	}
	return next;
}

/**
 * Cross-basic-block copy propagation for compiler-generated copy destinations
 * (inline parameter aliases and `__tempsym*` fields). Only copies whose
 * destination is such a generated name are tracked, so user registers are
 * never rewritten and their external visibility is unchanged.
 *
 * The CFG comes from the unresolved jump labels placed in the flattened leaf
 * stream: an `InstructionReferrer` marker names the label at its position,
 * and a jump's `{label}` placeholder resolves to the next real instruction.
 * Branches (conditional/unconditional jumps) get target and fallthrough edges;
 * computed jumps (`set @counter ...`) terminate a path because their target
 * cannot be read from the linear text here.
 *
 * @param {any[]} leaves
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function propagateCopiesAcrossBlocks(leaves, protectedNodes) {
	const nodes = [];
	const labelTargets = new Map();
	const pendingLabels = [];
	let hasCandidates = false;
	for (const leaf of leaves) {
		if (!leaf) continue;
		if (leaf.isInstructionReferrer) {
			if (typeof leaf.name === 'string') pendingLabels.push(leaf.name);
			continue;
		}
		if (leaf.isInstructionGroup || typeof leaf.content !== 'string' || !leaf.content) continue;
		const index = nodes.length;
		nodes.push(leaf);
		for (const label of pendingLabels) labelTargets.set(label, index);
		pendingLabels.length = 0;
		if (!protectedNodes.has(leaf)) {
			const tokens = tokenize(leaf.content);
			if (tokens[0] === 'set' && tokens.length >= 3
				&& (isInlineAliasTarget(tokens[1]) || tokens[1].includes('__tempsym'))) {
				hasCandidates = true;
			}
		}
	}
	if (!hasCandidates || nodes.length < 2) return;

	const count = nodes.length;
	const successors = Array.from({ length: count }, () => []);
	const predecessors = Array.from({ length: count }, () => []);
	const addEdge = (from, to) => {
		if (to < 0 || to >= count || successors[from].includes(to)) return;
		successors[from].push(to);
		predecessors[to].push(from);
	};
	for (let i = 0; i < count; i++) {
		const tokens = tokenize(nodes[i].content);
		if (tokens[0] === 'jump') {
			const targetToken = tokens[1] ?? '';
			const match = /^\{(.+)\}$/.exec(targetToken);
			const target = match && labelTargets.has(match[1]) ? labelTargets.get(match[1]) : -1;
			if (target >= 0) addEdge(i, target);
			if ((tokens[2] ?? 'always') !== 'always') addEdge(i, i + 1);
		} else if (tokens[0] === 'stop' || tokens[0] === 'end') {
			// no successors
		} else if (tokens[0] === 'set' && tokens[1] === '@counter') {
			// computed jump/return: no statically known successors
		} else {
			addEdge(i, i + 1);
		}
	}

	const inStates = new Array(count).fill(null);
	const outStates = new Array(count).fill(null);
	const worklist = [];
	const queued = new Set();
	const enqueue = index => {
		if (index < 0 || index >= count || queued.has(index)) return;
		queued.add(index);
		worklist.push(index);
	};
	for (let i = 0; i < count; i++) {
		if (predecessors[i].length === 0 || i === 0) {
			inStates[i] = new Map();
			enqueue(i);
		}
	}
	while (worklist.length) {
		const index = worklist.shift();
		queued.delete(index);
		const out = transferCopyState(inStates[index], nodes[index], protectedNodes);
		if (copyStateEqual(out, outStates[index])) continue;
		outStates[index] = out;
		if (out === null) continue;
		for (const successor of successors[index]) {
			if (successor === 0) continue;
			const merged = meetCopyStates(inStates[successor], out);
			if (!copyStateEqual(merged, inStates[successor])) {
				inStates[successor] = merged;
				enqueue(successor);
			}
		}
	}

	for (let i = 0; i < count; i++) {
		const state = inStates[i];
		if (!state || state.size === 0) continue;
		const leaf = nodes[i];
		if (protectedNodes.has(leaf)) continue;
		const tokens = tokenize(leaf.content);
		if (!tokens.length) continue;
		let readIndexes = [];
		if (tokens[0] === 'jump') {
			readIndexes = tokens.slice(3).map((_, k) => k + 3);
		} else if (PURE.has(tokens[0])) {
			readIndexes = copyReadIndexes(tokens);
		}
		let changed = false;
		for (const index of readIndexes) {
			const token = tokens[index];
			if (typeof token === 'string' && state.has(token)) {
				const replacement = resolveCopyToken(token, state);
				if (replacement !== token) {
					tokens[index] = replacement;
					changed = true;
				}
			}
		}
		if (changed) leaf.content = tokens.join(' ');
	}
}

/**
 * Forward copy propagation inside one straight-line block.
 *
 * A `set dst src` records that dst is a copy of src. Later reads of dst are
 * replaced by src until either name is written again. The copy instruction
 * itself is left in place for `eliminateDeadTemps` / the inline-alias cleanup
 * to remove if nothing reads dst anymore.
 *
 * Only plain register operands are substituted; literals, `@` builtins,
 * strings and protected instructions are left untouched.
 *
 * @param {any[]} block
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function propagateCopies(block, protectedNodes) {
	const copies = new Map();
	const invalidate = name => invalidateCopyState(copies, name);

	for (const leaf of block) {
		if (!leaf?.content) continue;
		if (protectedNodes.has(leaf)) {
			copies.clear();
			continue;
		}
		const tokens = tokenize(leaf.content);
		if (!tokens.length) continue;
		for (const index of copyReadIndexes(tokens)) {
			const token = tokens[index];
			if (typeof token === 'string' && copies.has(token)) {
				tokens[index] = copies.get(token);
			}
		}
		const targetPos = targetIndex(tokens);
		const target = targetPos >= 0 ? tokens[targetPos] : null;
		if (tokens[0] === 'set' && tokens.length >= 3) {
			const source = tokens[2];
			invalidate(target);
			if (isCopyableSource(source) && target !== source && !target.startsWith('@')) {
				copies.set(target, source);
			}
			leaf.content = tokens.join(' ');
			continue;
		}
		leaf.content = tokens.join(' ');
		if (target) invalidate(target);
	}
}

/**
 * Remove `set x x` self-assignments. Excludes `@` registers, placeholders and
 * protected instructions (jump-target/layout-sensitive lines).
 *
 * @param {any[]} block
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function eliminateSelfAssignments(block, protectedNodes) {
	for (const leaf of block) {
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		const tokens = tokenize(leaf.content);
		if (tokens.length !== 3 || tokens[0] !== 'set') continue;
		const [, target, source] = tokens;
		if (target !== source) continue;
		if (target.startsWith('@') || target.includes('{') || target.includes('}')) continue;
		leaf.content = '';
	}
}

/**
 * Optimise one straight-line run.
 *
 * @param {any[]} block
 * @param {Set<any>} protectedNodes
 * @param {any[]} leaves
 * @returns {void}
 */
function optimizeBlock(block, protectedNodes, leaves) {
	foldRedundantFloors(block, protectedNodes);
	propagateCopies(block, protectedNodes);
	eliminateSelfAssignments(block, protectedNodes);
	eliminateOverwrittenAliasStores(block, protectedNodes);
	const versions = new Map();
	const cse = new Map();
	const versionOf = name => versions.get(name) ?? 0;
	const touch = name => versions.set(name, versionOf(name) + 1);

	for (const leaf of block) {
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		if (index < 0) continue;
		const target = tokens[index];
		if (!target || target === '@counter') continue;
		/*
		`read` and `sensor` are not CSE candidates: another processor may write
		that memory, or the sensor's subject may change, between two
		instructions that this pass cannot see.
		*/
		if (tokens[0] === 'read' || tokens[0] === 'sensor') {
			touch(target);
			continue;
		}
		const operands = tokens.filter((_, i) => i !== index);
		// A read-modify-write depends on its own previous value; CSE needs a
		// value that is fully determined by the operands.
		if (operands.includes(target)) { touch(target); cse.clear(); continue; }

		const key = operands.join('\u0000');
		const entry = cse.get(key);
		const valid = !!entry
			&& versionOf(entry.dest) === entry.destVersion
			&& entry.versions.every(([name, version]) => versionOf(name) === version);
		if (valid) {
			leaf.content = `set ${target} ${entry.dest}`;
			touch(target);
			continue;
		}

		cse.set(key, {
			dest: target,
			destVersion: versionOf(target),
			versions: [...new Set(operands)].map(name => [name, versionOf(name)])
		});
		touch(target);
	}

	/*
	B4: `read <char>` gives `digit + 35`, and the generator undoes that with
	`op sub t t 35`. When the very next instruction folds the constant into an
	`add`/`sub`, correcting there is one instruction shorter.
	*/
	for (let i = 0; i < block.length - 1; i++) {
		const leaf = block[i];
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		const tokens = tokenize(leaf.content);
		if (tokens.length !== 5 || tokens[0] !== 'op' || tokens[1] !== 'sub') continue;
		const [, , target, source, correction] = tokens;
		if (target !== source || !/^-?\d+$/.test(correction)) continue;
		const next = block[i + 1];
		if (!next?.content || protectedNodes.has(next)) continue;
		const nextTokens = tokenize(next.content);
		if (nextTokens.length !== 5 || nextTokens[0] !== 'op'
			|| !['add', 'sub', 'lessThan', 'lessThanEq', 'greaterThan',
				'greaterThanEq', 'equal', 'notEqual', 'strictEqual'].includes(nextTokens[1])
			|| nextTokens[3] !== target || !/^-?\d+$/.test(nextTokens[4])) continue;
		/*
		Is this the only read of the intermediate before it is overwritten?
		Temporary names are reused between statements, so a whole-program count
		would see earlier uses of a previous value and refuse a valid fold.
		*/
		const nextPos = next.__mlogPos ?? -1;
		if (nextPos < 0 || hasAnotherUseAfter(leaves, nextPos + 1, target)) continue;
		/*
		`corrected = raw - K`. Folding into `corrected + C` gives
		`raw + (C - K)`; folding into `corrected - C` or any comparison gives
		`raw ... (C + K)`.
		*/
		const constant = nextTokens[1] === 'add'
			? Number(nextTokens[4]) - Number(correction)
			: Number(nextTokens[4]) + Number(correction);
		nextTokens[4] = String(constant);
		next.content = nextTokens.join(' ');
		leaf.content = '';
	}
}

/**
 * Fold `op sub t t <offset>` into the comparison of an immediately following
 * jump or `select`.
 *
 * `t` is `raw - offset`, so `t < C` is `raw < C + offset` (and the same shift
 * applies to every comparison and to equality). This is the branch half of the
 * encoded-correction fold; the arithmetic half runs inside a block.
 *
 * @param {any[]} leaves
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function foldCorrectionsIntoBranches(leaves, protectedNodes) {
	for (let i = 0; i < leaves.length - 1; i++) {
		const leaf = leaves[i];
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		const tokens = tokenize(leaf.content);
		if (tokens.length !== 5 || tokens[0] !== 'op' || tokens[1] !== 'sub') continue;
		const [, , target, source, correction] = tokens;
		if (target !== source || !/^-?\d+$/.test(correction)) continue;
		const next = leaves[i + 1];
		if (!next?.content || protectedNodes.has(next)) continue;
		const nextTokens = tokenize(next.content);
		let constantIndex = -1;
		if (nextTokens[0] === 'jump' && nextTokens.length >= 5
			&& nextTokens[3] === target && /^-?\d+$/.test(nextTokens[4])) {
			constantIndex = 4;
		} else if (nextTokens[0] === 'select' && nextTokens.length >= 5
			&& nextTokens[3] === target && /^-?\d+$/.test(nextTokens[4])) {
			constantIndex = 4;
		}
		if (constantIndex < 0) continue;
		const nextPos = next.__mlogPos ?? -1;
		if (nextPos < 0 || hasAnotherUseAfter(leaves, nextPos + 1, target)) continue;
		nextTokens[constantIndex] = String(Number(nextTokens[constantIndex]) + Number(correction));
		next.content = nextTokens.join(' ');
		leaf.content = '';
	}
}

/**
 * Whether a register name is an inlined function's parameter/return alias.
 * User variables never contain the extra `func:param:scope` or `:@scope`
 * segments these generated names carry.
 *
 * @param {string?} target
 * @returns {boolean}
 */
function isInlineAliasTarget(target) {
	if (!target || target.startsWith('@')) return false;
	return /:[A-Za-z_]\w*:\d+(?:\.|$)/.test(target) || /:@\d+:\d+(?:\.|$)/.test(target);
}

/**
 * A pure instruction is dead for a generated local if a later instruction in
 * the same straight-line block writes the same name before reading it. Limit
 * this to generated inline aliases / temporary symbols: user registers and
 * shared helper registers like `__return` are observable across calls and
 * branches, and must not be removed by a block-local scan.
 *
 * @param {any[]} block
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function eliminateOverwrittenAliasStores(block, protectedNodes) {
	for (let i = 0; i < block.length; i++) {
		const leaf = block[i];
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		if (isBarrier(leaf, protectedNodes)) continue;
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		const target = index >= 0 ? tokens[index] : null;
		const removable = target && (isInlineAliasTarget(target) || target.includes('__tempsym'));
		if (!removable) continue;
		let killed = false;
		for (let j = i + 1; j < block.length; j++) {
			const other = block[j];
			if (!other?.content) continue;
			if (protectedNodes.has(other)) break;
			const otherTokens = tokenize(other.content);
			const otherIndex = targetIndex(otherTokens);
			const otherTarget = otherIndex >= 0 ? otherTokens[otherIndex] : null;
			let readsTarget = false;
			for (const readIndex of copyReadIndexes(otherTokens)) {
				if (otherTokens[readIndex] === target) { readsTarget = true; break; }
			}
			if (readsTarget) break;
			if (otherTarget === target) { killed = true; break; }
		}
		if (killed) leaf.content = '';
	}
}

/**
 * Fold a pure definition immediately followed by `set dst src` into a
 * definition of `dst`, when `src` is a generated temporary that is dead after
 * the copy. Example:
 *
 *     op add alias.x src.x 10
 *     set out.x alias.x
 *
 * becomes `op add out.x src.x 10`. Only instructions in the same barrier-free
 * run are considered.
 *
 * @param {any[]} leaves
 * @param {Set<any>} protectedNodes
 * @returns {void}
 */
function countAllReads(leaves) {
	const counts = new Map();
	for (const leaf of leaves) {
		if (!leaf?.content) continue;
		const tokens = tokenize(leaf.content);
		if (!tokens.length) continue;
		let readTokens;
		if (PURE.has(tokens[0])) {
			readTokens = copyReadIndexes(tokens).map(i => tokens[i]);
		} else {
			const index = targetIndex(tokens);
			readTokens = tokens.filter((_, i) => i !== index);
		}
		for (const token of readTokens) {
			if (typeof token !== 'string' || !token || token.startsWith('@')) continue;
			counts.set(token, (counts.get(token) ?? 0) + 1);
		}
	}
	return counts;
}

function coalesceCopiesToTarget(leaves, protectedNodes) {
	let lastLiveIndex = null;
	const readCounts = countAllReads(leaves);
	/* Reads of variables named like opcode/condition keywords are not
	   register reads in the token positions this helper knows. */
	for (let i = 0; i < leaves.length; i++) {
		const leaf = leaves[i];
		if (!leaf) continue;
		if (leaf.isInstructionReferrer) {
			lastLiveIndex = null;
			continue;
		}
		if (!leaf.content) continue;
		if (protectedNodes.has(leaf) || isBarrier(leaf, protectedNodes)) {
			lastLiveIndex = null;
			continue;
		}
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		const target = index >= 0 ? tokens[index] : null;
		if (tokens[0] === 'set' && tokens.length >= 3) {
			const dst = target;
			const src = tokens[2];
			if ((isInlineAliasTarget(src) || src.includes('__tempsym'))
				&& dst !== src && !dst.startsWith('@')) {
				const prevIndex = lastLiveIndex;
				const prev = prevIndex !== null ? leaves[prevIndex] : null;
				if (prev?.content && !protectedNodes.has(prev)) {
					const prevTokens = tokenize(prev.content);
					const prevTargetPos = targetIndex(prevTokens);
					const prevTarget = prevTargetPos >= 0 ? prevTokens[prevTargetPos] : null;
					const prevReads = copyReadIndexes(prevTokens).map(i => prevTokens[i]);
					if (prevTarget === src && !prevReads.includes(src) && !prevReads.includes(dst)
						&& (readCounts.get(src) ?? 0) === 1) {
						prevTokens[prevTargetPos] = dst;
						prev.content = prevTokens.join(' ');
						leaf.content = '';
						readCounts.set(src, 0);
						// `prev` now defines dst and stays the live instruction.
						continue;
					}
				}
			}
		}
		lastLiveIndex = i;
	}
}

/**
 * Remove pure writes to generated temporaries that the whole program never
 * reads. `@` names are never touched; user variables and memory cells are left
 * alone even when they look dead.
 *
 * @param {any[]} leaves
 * @param {Set<any>} protectedNodes
 * @param {Map<string, number>} reads
 * @returns {void}
 */
function eliminateDeadTemps(leaves, protectedNodes, reads) {
	for (const leaf of leaves) {
		if (!leaf?.content || protectedNodes.has(leaf)) continue;
		if (isBarrier(leaf, protectedNodes)) continue;
		const tokens = tokenize(leaf.content);
		const index = targetIndex(tokens);
		if (index < 0) continue;
		const target = tokens[index];
		if (!target || target.startsWith('@')) continue;
		if (target.startsWith('__mc_')) continue;
		/*
		`__error` is read by the GAME, not by the program: nothing in the mlog
		ever reads it, so the dead-temp pass used to erase the very message
		that reports a stack overflow (or a bad `memsp` address).
		*/
		if (target === '__error') continue;
		if (!target.startsWith('__') && !target.includes('__tempsym') && !isInlineAliasTarget(target)) continue;
		if ((reads.get(target) ?? 0) > 0) continue;
		leaf.content = '';
	}
}

/**
 * Run the product-level peepholes.
 *
 * @param {Instruction} root
 * @returns {Instruction}
 */
export function optimizeMlog(root) {
	if (!root || !root.isInstructionGroup) return root;
	const { leaves, lineLeaves, numeric, intrinsicProtected } = flatten(root);
	const protectedNodes = collectProtected(leaves, numeric, lineLeaves, intrinsicProtected);
	/*
	Code generation can reuse the same mutable leaf object in more than one
	place (a shared instruction fragment or duplicated template). Rewriting
	one occurrence would silently rewrite all of them; treat such leaves as
	immutable for the peephole passes.
	*/
	const leafReferences = new Map();
	for (const leaf of leaves) {
		if (!leaf || leaf.isInstructionReferrer || leaf.isInstructionGroup) continue;
		leafReferences.set(leaf, (leafReferences.get(leaf) ?? 0) + 1);
	}
	for (const [leaf, count] of leafReferences) {
		if (count > 1) protectedNodes.add(leaf);
	}

	/*
	A sequence is optimised only while it stays inside one barrier-free run.
	The referrers themselves are barriers as well: a jump target sits between
	two sequences, never inside one.
	*/
	let start = 0;
	const flush = end => {
		if (end > start) {
			optimizeBlock(leaves.slice(start, end), protectedNodes, leaves);
		}
	};
	for (let i = 0; i < leaves.length; i++) {
		const leaf = leaves[i];
		if (!leaf || leaf.isInstructionReferrer || isBarrier(leaf, protectedNodes)) {
			flush(i);
			start = i + 1;
		}
	}
	flush(leaves.length);

	// Branches are barriers for the block pass, so their correction fold runs
	// over the flat sequence.
	foldCorrectionsIntoBranches(leaves, protectedNodes);

	/*
	Cross-block copy propagation for generated aliases (branches/loops),
	then fold a definition-copy chain, then remove any temporaries that no
	instruction reads anymore. Dead overwritten alias stores were already
	handled per block, where a straight-line lifetime is sound.
	*/
	propagateCopiesAcrossBlocks(leaves, protectedNodes);
	coalesceCopiesToTarget(leaves, protectedNodes);
	// `optimizeBlock` may blank an instruction; a second global pass sees the
	// reads that disappeared with it.
	eliminateDeadTemps(leaves, protectedNodes, countReads(leaves));

	/*
	Now that the final line count is known, turn every numeric group-relative
	referrer into an absolute line number. The flattened root has no groups, so
	`raw_output` adds nothing to them.
	*/
	const newLine = new Map();
	let line = 0;
	for (let old = 0; old < lineLeaves.length; old++) {
		const leaf = lineLeaves[old];
		if (leaf?.content && leaf.content.length > 0) {
			newLine.set(old, line++);
		}
	}
	for (const reference of numeric) {
		const mapped = newLine.get(reference.targetOld);
		if (mapped === undefined) continue;
		reference.leaf.referrer[reference.index] = mapped;
	}

	const kept = leaves.filter(leaf =>
		leaf?.isInstructionReferrer === true
		|| leaf?.isInstructionGroup === true
		|| (typeof leaf?.content === 'string' && leaf.content.length > 0));
	return new Instruction(kept, null, new Map(root._attributes ?? []));
}
