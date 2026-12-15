/*
 * Code generation for flat-slot cell array helpers.
 *
 * A helper is a width-1 primitive: it receives one flat storage slot in
 * `__arridx` and reads or writes exactly one register cell. A multi-register
 * struct element of width W occupies W consecutive slots:
 *
 *     slot = element * W + leaf
 *
 * `names[slot]` is the register holding that slot. This module only builds
 * helper bodies; choosing a body for an array or wiring it into the compiler
 * is deliberately left to callers.
 *
 * The variants trade dispatch code against per-access work:
 *
 *   flat-select        one select chain over all N*W slots
 *   leaf-chains        leaf = slot % W, dispatch to W chains of N elements
 *   element-chains     dispatch by slot / W, each chain selects W leaves
 *   slot-tree          binary jump tree directly to single-slot handlers
 *   computed-handlers  computed jump into a table of single-slot handlers
 *
 * leaf-chains / element-chains also accept dispatch = 'linear' | 'binary' |
 * 'computed'. All helper bodies use the same registers for their inputs and
 * outputs:
 *
 *     input   __arridx (get and set), __arrval (set)
 *     output  __arrret (get)
 *     return  set @counter __stackpos
 *
 * Bodies are complete: every path ends with the return instruction.
 */

import { Instruction, InstructionBuilder, InstructionReferrer } from "./mindcInstruction.js";

export const CELL_HELPER_VARIANTS = Object.freeze([
	"flat-select",
	"leaf-chains",
	"element-chains",
	"slot-tree",
	"computed-handlers"
]);

export const DEFAULT_CELL_HELPER_REGS = Object.freeze({
	index: "__arridx",
	result: "__arrret",
	value: "__arrval",
	selected: "__arrsel",
	leaf: "__arrleaf",
	target: "__arrtarget",
	temp: "__arrtmp",
	stackpos: "__stackpos"
});

let labelCounter = 0;

/**
 * Per-body label allocator. Placeholders live on the jump instruction itself,
 * so the names only need to be unique within one generated body.
 *
 * @returns {{
 *   token: (name: string) => string,
 *   jump: (name: string, condition?: string, a?: any, b?: any) => any,
 *   place: (name: string, body: Instruction) => void,
 *   refer: (owner: any, name: string) => InstructionReferrer
 * }}
 */
function makeLabeler() {
	const prefix = `__arrh${++labelCounter}`;
	const full = name => `${prefix}_${name}`;
	const pending = new Map();
	const token = name => `{${full(name)}}`;
	return {
		token,
		jump(name, condition = "always", a = null, b = null) {
			const instruction = condition === "always"
				? InstructionBuilder.jump(token(name), "always")
				: InstructionBuilder.jump(token(name), condition, a, b);
			if (!pending.has(name)) pending.set(name, []);
			pending.get(name).push(instruction);
			return instruction;
		},
		place(name, body) {
			for (const instruction of pending.get(name) ?? []) {
				body.concat(new InstructionReferrer(instruction, full(name)));
			}
			pending.delete(name);
		},
		refer(owner, name) {
			return new InstructionReferrer(owner, full(name));
		}
	};
}

/**
 * Quote a register name for use as a value in `set` / `select`.
 *
 * @param {string} name
 * @returns {string}
 */
function quoteName(name) {
	return `"${String(name).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * @param {any} options
 * @returns {{
 *   kind: "get" | "set",
 *   names: string[],
 *   width: number,
 *   length: number,
 *   variant: string,
 *   dispatch: string,
 *   dynamic: boolean,
 *   device: string,
 *   regs: Record<string, string>
 * }}
 */
function normalizeOptions(options) {
	if (!options || typeof options !== "object") {
		throw new TypeError("A cell helper needs an options object");
	}
	const kind = options.kind;
	if (kind !== "get" && kind !== "set") {
		throw new RangeError(`Unknown cell helper kind '${kind}'`);
	}
	const names = options.names;
	if (!Array.isArray(names) || names.length === 0
		|| names.some(name => typeof name !== "string" || name.length === 0)) {
		throw new RangeError("A cell helper needs a non-empty list of register names");
	}
	const width = Number(options.width);
	if (!Number.isInteger(width) || width < 1) {
		throw new RangeError(`Invalid element width '${options.width}'`);
	}
	if (names.length % width !== 0) {
		throw new RangeError(
			`Register name count ${names.length} is not a multiple of width ${width}`);
	}
	const variant = options.variant ?? "flat-select";
	if (!CELL_HELPER_VARIANTS.includes(variant)) {
		throw new RangeError(`Unknown cell helper variant '${variant}'`);
	}
	const dispatch = options.dispatch ?? "binary";
	if (!["linear", "binary", "computed"].includes(dispatch)) {
		throw new RangeError(`Unknown cell helper dispatch '${dispatch}'`);
	}
	return {
		kind,
		names: [...names],
		width,
		length: names.length / width,
		variant,
		dispatch,
		dynamic: options.dynamic === true,
		device: options.device ?? "@this",
		regs: { ...DEFAULT_CELL_HELPER_REGS, ...(options.registers ?? {}) }
	};
}

/**
 * Build one cell chain: select among `slots` by comparing the flat index, then
 * return. Every chain has the same instruction count for the same options,
 * which is what makes computed jumps into a chain table well-defined.
 *
 * @param {ReturnType<typeof normalizeOptions>} options
 * @param {number[]} slots Flat slot indices, in chain order.
 * @returns {Instruction}
 */
function buildCellChain(options, slots) {
	const { kind, names, dynamic, device, regs } = options;
	const chain = new Instruction();
	if (kind === "get") {
		const first = slots[0];
		chain.concat(dynamic
			? InstructionBuilder.read(regs.result, device, names[first])
			: InstructionBuilder.set(regs.result, names[first]));
		for (let k = 1; k < slots.length; k++) {
			const slot = slots[k];
			if (dynamic) {
				chain.concat(InstructionBuilder.read(regs.temp, device, names[slot]));
				chain.concat(InstructionBuilder.selectx(regs.result,
					`equal ${regs.index} ${slot}`, regs.temp, regs.result));
			} else {
				chain.concat(InstructionBuilder.selectx(regs.result,
					`equal ${regs.index} ${slot}`, names[slot], regs.result));
			}
		}
	} else {
		const source = slot => (dynamic ? names[slot] : quoteName(names[slot]));
		chain.concat(InstructionBuilder.set(regs.selected, source(slots[0])));
		for (let k = 1; k < slots.length; k++) {
			const slot = slots[k];
			chain.concat(InstructionBuilder.selectx(regs.selected,
				`equal ${regs.index} ${slot}`, source(slot), regs.selected));
		}
		chain.concat(InstructionBuilder.write(regs.value, device, regs.selected));
	}
	chain.concat(InstructionBuilder.set("@counter", regs.stackpos));
	return chain;
}

/**
 * All slot indices (flat order).
 *
 * @param {number} count
 * @returns {number[]}
 */
function rangeSlots(count) {
	return Array.from({ length: count }, (_, index) => index);
}

/**
 * Slot indices belonging to one leaf across all elements.
 *
 * @param {number} length
 * @param {number} width
 * @param {number} leaf
 * @returns {number[]}
 */
function leafSlots(length, width, leaf) {
	return Array.from({ length }, (_, element) => element * width + leaf);
}

/**
 * Slot indices belonging to one element across all leaves.
 *
 * @param {number} element
 * @param {number} width
 * @returns {number[]}
 */
function elementSlots(element, width) {
	return Array.from({ length: width }, (_, leaf) => element * width + leaf);
}

/**
 * Build a get/set helper body for flat register names.
 *
 * @param {{
 *   kind: "get" | "set",
 *   names: string[],
 *   width: number,
 *   variant?: "flat-select" | "leaf-chains" | "element-chains" | "slot-tree" | "computed-handlers",
 *   dispatch?: "linear" | "binary" | "computed",
 *   dynamic?: boolean,
 *   device?: string,
 *   registers?: Record<string, string>
 * }} options
 * @returns {Instruction}
 */
export function buildCellHelperBody(options) {
	const body = buildCellHelperBodyRaw(options);
	/*
	The helpers contain computed entry points / jump chains whose addresses
	assume an unchanged layout. The post-generation mlog optimizer understands
	this marker and keeps the body byte-for-byte intact while still remapping
	line numbers outside it.
	*/
	body.setAttribute("mlogProtected", true);
	return body;
}

/**
 * Build a get/set helper body without the protection marker.
 *
 * @param {any} options
 * @returns {Instruction}
 */
function buildCellHelperBodyRaw(options) {
	const normalized = normalizeOptions(options);
	const {
		kind, names, width, length, variant, dispatch, dynamic, device, regs
	} = normalized;
	const slotCount = names.length;

	if (variant === "flat-select") {
		return buildCellChain(normalized, rangeSlots(slotCount));
	}

	if (variant === "leaf-chains") {
		if (width === 1) {
			return buildCellChain(normalized, rangeSlots(slotCount));
		}
		const chains = Array.from({ length: width }, (_, leaf) =>
			buildCellChain(normalized, leafSlots(length, width, leaf)));
		const body = new Instruction();
		// slot = element * width + leaf, so width divides the slot.
		if ((width & (width - 1)) === 0) {
			body.concat(InstructionBuilder.op("and", regs.leaf, regs.index, String(width - 1)));
		} else {
			body.concat(InstructionBuilder.op("mod", regs.leaf, regs.index, String(width)));
		}
		if (dispatch === "computed") {
			const labeler = makeLabeler();
			const stride = chains[0].size();
			body.concat(InstructionBuilder.op("mul", regs.target, regs.leaf, String(stride)));
			const addBase = InstructionBuilder.op("add", regs.target, regs.target,
				labeler.token("chains"));
			body.concat(addBase);
			body.concat(InstructionBuilder.set("@counter", regs.target));
			chains.forEach((chain, index) => {
				if (index === 0) body.concat(labeler.refer(addBase, "chains"));
				body.concat(chain);
			});
			return body;
		}
		const labeler = makeLabeler();
		if (dispatch === "linear") {
			for (let leaf = 0; leaf < width - 1; leaf++) {
				body.concat(labeler.jump(`leaf${leaf}`, "equal", regs.leaf, String(leaf)));
			}
			body.concat(labeler.jump(`leaf${width - 1}`));
			for (let leaf = 0; leaf < width; leaf++) {
				labeler.place(`leaf${leaf}`, body);
				body.concat(chains[leaf]);
			}
			return body;
		}
		// Binary tree over the leaf ranges. The fallthrough edge is the left
		// child, so each internal node costs one jump instruction.
		const emitLeafTree = (lo, hi) => {
			if (hi - lo === 1) {
				body.concat(chains[lo]);
				return;
			}
			const mid = Math.floor((lo + hi) / 2);
			const right = `leaf${lo}_${hi}`;
			body.concat(labeler.jump(right, "greaterThanEq", regs.leaf, String(mid)));
			emitLeafTree(lo, mid);
			labeler.place(right, body);
			emitLeafTree(mid, hi);
		};
		emitLeafTree(0, width);
		return body;
	}

	if (variant === "element-chains") {
		if (width === 1 || length === 1) {
			return buildCellChain(normalized, rangeSlots(slotCount));
		}
		const chains = Array.from({ length }, (_, element) =>
			buildCellChain(normalized, elementSlots(element, width)));
		const body = new Instruction();
		if (dispatch === "computed") {
			const labeler = makeLabeler();
			const stride = chains[0].size();
			body.concat(InstructionBuilder.op("idiv", regs.temp, regs.index, String(width)));
			body.concat(InstructionBuilder.op("mul", regs.target, regs.temp, String(stride)));
			const addBase = InstructionBuilder.op("add", regs.target, regs.target,
				labeler.token("chains"));
			body.concat(addBase);
			body.concat(InstructionBuilder.set("@counter", regs.target));
			chains.forEach((chain, index) => {
				if (index === 0) body.concat(labeler.refer(addBase, "chains"));
				body.concat(chain);
			});
			return body;
		}
		const labeler = makeLabeler();
		if (dispatch === "linear") {
			for (let element = 0; element < length - 1; element++) {
				body.concat(labeler.jump(`elem${element}`, "lessThan", regs.index,
					String((element + 1) * width)));
			}
			body.concat(labeler.jump(`elem${length - 1}`));
			for (let element = 0; element < length; element++) {
				labeler.place(`elem${element}`, body);
				body.concat(chains[element]);
			}
			return body;
		}
		const emitElementTree = (lo, hi) => {
			if (hi - lo === 1) {
				body.concat(chains[lo]);
				return;
			}
			const mid = Math.floor((lo + hi) / 2);
			const right = `elem${lo}_${hi}`;
			body.concat(labeler.jump(right, "greaterThanEq", regs.index,
				String(mid * width)));
			emitElementTree(lo, mid);
			labeler.place(right, body);
			emitElementTree(mid, hi);
		};
		emitElementTree(0, length);
		return body;
	}

	if (variant === "slot-tree") {
		const handlers = rangeSlots(slotCount).map(slot =>
			buildCellChain(normalized, [slot]));
		const body = new Instruction();
		const labeler = makeLabeler();
		const emitSlotTree = (lo, hi) => {
			if (hi - lo === 1) {
				body.concat(handlers[lo]);
				return;
			}
			const mid = Math.floor((lo + hi) / 2);
			const right = `slot${lo}_${hi}`;
			body.concat(labeler.jump(right, "greaterThanEq", regs.index, String(mid)));
			emitSlotTree(lo, mid);
			labeler.place(right, body);
			emitSlotTree(mid, hi);
		};
		emitSlotTree(0, slotCount);
		return body;
	}

	// computed-handlers: fixed-size handler blocks, target = base + slot * stride.
	const handlers = rangeSlots(slotCount).map(slot =>
		buildCellChain(normalized, [slot]));
	const stride = handlers[0].size();
	const body = new Instruction();
	const labeler = makeLabeler();
	body.concat(InstructionBuilder.op("mul", regs.target, regs.index, String(stride)));
	const addBase = InstructionBuilder.op("add", regs.target, regs.target,
		labeler.token("handlers"));
	body.concat(addBase);
	body.concat(InstructionBuilder.set("@counter", regs.target));
	handlers.forEach((handler, index) => {
		if (index === 0) body.concat(labeler.refer(addBase, "handlers"));
		body.concat(handler);
	});
	return body;
}

/**
 * Exact instruction count of a helper body, including its final return.
 *
 * This mirrors `buildCellHelperBody`; keeping it separate lets the planner
 * compare candidates without allocating placeholder labels in the builder.
 * `dynamic` only changes get chains (each extra slot needs a `read`).
 */
export function estimateCellHelperSize(options = {}) {
	const kind = options.kind;
	if (kind !== "get" && kind !== "set") {
		throw new RangeError(`Unknown cell helper kind '${kind}'`);
	}
	const length = Number(options.length);
	const width = Number(options.width);
	if (!Number.isInteger(length) || length < 1) {
		throw new RangeError(`Invalid cell helper length '${options.length}'`);
	}
	if (!Number.isInteger(width) || width < 1) {
		throw new RangeError(`Invalid cell helper width '${options.width}'`);
	}
	const variant = options.variant ?? "flat-select";
	if (!CELL_HELPER_VARIANTS.includes(variant)) {
		throw new RangeError(`Unknown cell helper variant '${variant}'`);
	}
	const dispatch = options.dispatch ?? "binary";
	if (!["linear", "binary", "computed"].includes(dispatch)) {
		throw new RangeError(`Unknown cell helper dispatch '${dispatch}'`);
	}
	const dynamic = options.dynamic === true;
	const N = length;
	const W = width;
	const M = N * W;
	const chain = count => kind === "get"
		? (dynamic ? 2 * count : count + 1)
		: count + 2;

	if (variant === "flat-select") return chain(M);

	if (variant === "leaf-chains") {
		if (W === 1) return chain(M);
		const base = W * chain(N);
		if (dispatch === "linear") return base + W + 1;
		if (dispatch === "computed") return base + 4;
		return base + W;
	}

	if (variant === "element-chains") {
		if (W === 1 || N === 1) return chain(M);
		const base = N * chain(W);
		if (dispatch === "linear") return base + N;
		if (dispatch === "computed") return base + 4;
		return base + N - 1;
	}

	if (variant === "slot-tree") {
		return kind === "get" ? 3 * M - 1 : 4 * M - 1;
	}

	return kind === "get" ? 2 * M + 3 : 3 * M + 3;
}

/**
 * Pick a helper shape from array dimensions and a size/speed objective.
 *
 * `flat-select` has the shortest body; chain variants spend O(dispatch)
 * extra lines to shorten the runtime select chain. `slot-tree` is only
 * considered for an explicit speed objective, and computed jumps are left
 * for callers that explicitly name one of the computed wrappers.
 *
 * @param {{
 *   kind: "get" | "set",
 *   length: number,
 *   width: number,
 *   dynamic?: boolean,
 *   objective?: "size" | "balanced" | "speed",
 *   instructionBudget?: number?
 * }} options
 * @returns {{variant: string, dispatch: string, estimate: number, reason: string}}
 */
export function chooseCellHelperPlan(options = {}) {
	const kind = options.kind;
	const N = Number(options.length);
	const W = Number(options.width);
	const dynamic = options.dynamic === true;
	const objective = options.objective ?? "balanced";
	if (!Number.isInteger(N) || N < 1 || !Number.isInteger(W) || W < 1) {
		throw new RangeError("A cell helper plan needs positive integer length and width");
	}
	if (!["size", "balanced", "speed"].includes(objective)) {
		throw new RangeError(`Unknown cell helper objective '${objective}'`);
	}
	const describe = (variant, dispatch = "linear") => ({
		variant,
		dispatch,
		estimate: estimateCellHelperSize({ kind, length: N, width: W, variant, dispatch, dynamic }),
		reason: variant === "flat-select" ? "one select chain"
			: variant === "leaf-chains" ? "dispatch on leaves"
				: variant === "element-chains" ? "dispatch on elements"
					: "slot tree"
	});

	if (W === 1) return describe("flat-select");
	if (N <= 2 || N * W <= 4) return describe("flat-select");
	if (objective === "size") return describe("flat-select");

	const candidates = [
		describe("flat-select"),
		describe("leaf-chains", "binary"),
		describe("element-chains", "binary")
	];
	if (objective === "speed") candidates.push(describe("slot-tree"));

	const runtimeOf = plan => {
		if (plan.variant === "flat-select") return N * W;
		if (plan.variant === "slot-tree") {
			return Math.max(1, Math.ceil(Math.log2(N * W))) + 2;
		}
		// leaf-chains walks a chain of N elements per leaf; element-chains walks
		// a chain of W leaves per element.
		const chain = plan.variant === "leaf-chains" ? N : W;
		const dispatch = plan.variant === "leaf-chains" ? W : N;
		return chain + Math.max(1, Math.ceil(Math.log2(dispatch)));
	};
	const score = plan => {
		const runtime = runtimeOf(plan);
		if (objective === "speed") return runtime * 1_000_000 + plan.estimate;
		if (objective === "balanced") return plan.estimate + runtime * 2;
		return plan.estimate;
	};
	let pool = candidates;
	const budget = options.instructionBudget;
	if (Number.isFinite(budget) && budget > 0) {
		const fits = candidates.filter(plan => plan.estimate <= budget);
		if (fits.length > 0) pool = fits;
		else pool = [describe("flat-select")];
	}
	pool.sort((a, b) => score(a) - score(b) || a.estimate - b.estimate);
	return pool[0];
}

/**
 * Convenience wrappers for callers that pick a concrete variant up front.
 */
export function buildFlatSelectCellHelper(options) {
	return buildCellHelperBody({ ...options, variant: "flat-select" });
}

export function buildLeafChainCellHelper(options) {
	return buildCellHelperBody({ ...options, variant: "leaf-chains" });
}

export function buildElementChainCellHelper(options) {
	return buildCellHelperBody({ ...options, variant: "element-chains" });
}

export function buildSlotTreeCellHelper(options) {
	return buildCellHelperBody({ ...options, variant: "slot-tree" });
}

export function buildComputedHandlerCellHelper(options) {
	return buildCellHelperBody({ ...options, variant: "computed-handlers" });
}
