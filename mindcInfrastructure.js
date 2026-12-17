/*
MinCCompiler on JS
By Seabird Starch Gunnhildr and Deepseek, 2025 - 2026.

mindcInfrastructure.js -- the object-oriented "value" layer of the code generator.

WHY THIS FILE EXISTS
--------------------
The original mindcGenerator.js described every intermediate value as an `Instruction`
plus a bag of loosely documented boolean attributes (`isPointer`, `isPointerAccess`,
`disallowReplacement`, `isTemporary`, `isSymbolic`, `isNearPointer`, ...) and a set of
string templates (`{op}`, `{opw}`, `{op_r0}`, `{value_entry}`, `{pointer_block_entry}`).
That made every consumer re-implement the same decision tree, and the templates were
replaced through raw string substitution -- fragile and hard to maintain.

This file replaces that by classes. Every value produced while generating code is a
`VariableRet`, which *is* an `Instruction` (so it can still be concatenated into any
instruction sequence and consumed by not-yet-refactored code) *and* knows what it is:

    VariableRet
      |
      +-- ImmediateRet        常量 / @常量 / null -- 只读，不占存储
      |
      +-- BasicRet            单字值，位于某个名字（寄存器或符号）中，可读写
      |     +-- IntRet -- BoolRet
      |     +-- FloatRet
      |     +-- ContentRet
      |     +-- DeviceRet / NullRet
      |
      +-- PointerRet          指针值，占两个字 P_block / P_pos
      |     +-- RefPointerRet     指针值就在 P_block / P_pos 里
      |     +-- MemPointerRet     指针值本身位于内存中（需要读出来）
      |           +-- VolatilePointerRet
      |
      +-- MemoryRefRet        值位于内存中某个地址 P 处（读写都要经过内存）
      |     +-- StructRefRet      结构体 / 联合体
      |           +-- RegistryStructRet  成员各自占一个寄存器（registry struct）
      |
      +-- (references above are all "ReferenceRet": they have get() and set())

PREPARATION (not wired into the generator yet)
      |
      +-- PackedPointerRet    单字打包地址 block*SPAN+pos -- 只能存地址 / 解引用
      |     +-- PackedSlotRet
      |
      +-- ArrayRet            只支持下标访问的数组表示
            +-- TraditionalArrayRet   内存数组（可转指针）
            +-- PseudoListArrayRet    生成代码（pdread/pdwrite 式），句柄为整数
            +-- PackedArrayRet        位域打包进一个寄存器
            +-- ConstantArrayRet      常量表，常量下标直接折叠

USAGE
-----
    const lval = cg.getLValue(node.left);      // ReferenceRet
    const rval = cg.visitValue(node.right);    // VariableRet
    return lval.assign(rval);                  // Instruction (a VariableRet as well)

IMPORTANT (recursion safety)
----------------------------
Only *single-operand* methods live here. Any operation with two or more operands
(`a + b`, `f(a, b)`, ...) must first put every operand into its own temporary
**symbol** (`getTempSymbol`) -- never into a temporary register (`__register_N`):
registers are not saved on the stack, and one name maps to exactly one register, so
the evaluation of the second operand (which may contain a call) would clobber the
first one. `materialize()` does exactly that, and it is free when the value already
sits in a temporary symbol (it just renames, emitting no instruction).
*/

// `Instruction` is the one binding in this file read while the module body runs
// (`class VariableRet extends Instruction`), so it comes from the leaf module
// rather than from `mindcGeneratorBase.js` -- that one and `mindcSemantic.js`
// import each other, and a browser that starts from either can reach this file
// while the other is still mid-body, which is what put `Instruction` in the
// temporal dead zone. `MEMORY_RESERVE_SIZE` is only read inside a constructor
// below, so it can stay where it is defined.
import { Instruction, InstructionBuilder, InstructionReferrer } from "./mindcInstruction.js";
import { MEMORY_RESERVE_SIZE } from "./mindcGeneratorBase.js";
import { SemanticAnalyzer, TypeInfo } from "./mindcSemantic.js";
import { buildCellHelperBody, chooseCellHelperPlan } from "./mindcArrayHelperCodegen.js";

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

/**
 * Flatten nested arrays of instructions (nesting happens when Rets are combined).
 * @param {any} parts
 * @returns {any[]}
 */
function flattenParts(parts) {
	const result = [];
	const push = item => {
		if (item === null || item === undefined || item === false) return;
		if (Array.isArray(item)) {
			item.forEach(push);
			return;
		}
		result.push(item);
	};
	push(parts);
	return result;
}

/**
 * @param {any} target string | SymbolEntry
 * @returns {string}
 */
function nameOf(target) {
	if (target === null || target === undefined) return 'null';
	if (typeof target === 'string') return target;
	if (typeof target.getAssemblySymbol === 'function') return target.getAssemblySymbol();
	return `${target}`;
}

/** item_t -> item, liquid_t -> liquid ... */
export const contentTypeOf = typeName => {
	// item_t -> item, liquid_t -> liquid ... everything else (int!) defaults to item
	return (typeName && SPECIAL_CONTENT_TYPES.includes(typeName)) ? typeName.slice(0, typeName.length - 2) : 'item';
};

export const SPECIAL_CONTENT_TYPES = ['item_t', 'liquid_t', 'unit_t', 'block_t'];

/**
 * @param {Globals} glob
 * @param {TypeInfo?} type
 * @returns {boolean}
 */
const isIntegerLike = (glob, type) => !!type && glob.semantic.isIntegerType(type.name);
const isFloatLike = (glob, type) => !!type && ['float', 'double'].includes(type.name);
const isBoolLike = (glob, type) => !!type && type.name === 'bool';
const isContentLike = (glob, type) => !!type && type.name === 'content_t';
const isSpecialLike = (glob, type) => !!type && SPECIAL_CONTENT_TYPES.includes(type.name);

/**
 * How many words a value of this type occupies.
 *
 * NOTE: `TypeInfo.isPointerImpl()` is true for every `volatile` type, but a volatile
 * **scalar** still occupies a single word -- volatile only means "keep it in memory".
 * Only real pointers/arrays (and memory-implemented structs) take two words.
 *
 * @param {TypeInfo?} type
 * @returns {number}
 */
/**
 * The numeric id of a `@name` constant, when the compiler knows it.
 *
 * @param {import('./mindcGeneratorBase.js').Globals?} glob
 * @param {string} name
 * @returns {number?} null when unknown (so a runtime `sensor @id` is needed)
 */
export function knownContentIdOf(glob, name) {
	if (typeof name !== 'string' || name[0] !== '@') return null;
	const table = glob?.semantic?.contentTable ?? null;
	if (!table) return null;
	for (const category of ['item', 'liquid', 'unit', 'block']) {
		const id = table.idOf(category, name);
		if (id !== undefined) return (id === null) ? null : id;
	}
	return null;
}

/** Whether a dimension list has a dimension that is not a compile-time number
 *  (the open `int s[]` -- its length is not part of the type). */
function hasOpenDimension(type) {
	return isHandleArrayType(type);
}

/**
 * Whether an ARRAY VALUE travels as a packed handle instead of storing its
 * elements: `int s[]` / `device s[]` (and a `typedef ... s[]` alias).
 *
 * Only the OUTERMOST dimension is open in a handle. `int m[][3]` is still a
 * handle (a row of three cells per element); `int m[4]` stores four cells and
 * is an ordinary inline array. A VLA is excluded: its dimensions are runtime
 * values kept in a hidden cell, and its storage is memory.
 *
 * The test deliberately accepts `NaN`, a missing entry, a literal node whose
 * value is not finite, and a zero-length dimension: all of them mean "the
 * type does not say how many elements there are".
 *
 * @param {any} type
 * @returns {boolean}
 */
export function isHandleArrayType(type) {
	if (!type || type.isTypeInfo !== true || type.kind !== 'array') return false;
	if (type.isVLA === true) return false;
	const dims = type.arraySize;
	/*
	A missing size is the same statement as `[]`: a typedef such as
	`typedef int harr[];` records `null` where a variable records `NaN`.
	Both mean the type does not say how many elements there are, which is
	what makes a handle.
	*/
	if (dims === null || dims === undefined) return true;
	const list = Array.isArray(dims) ? dims : [dims];
	const outer = list[0];
	if (outer === undefined || outer === null) return true;
	/*
	`arraySize` holds either a number or the AST node the declarator wrote
	(`n`, `4`, `n + 1`, ...). It must never be turned into a number by
	`Number(node)`: that calls the node's `toString()`, which reaches for a
	source location and throws when the dimension was synthesised or the
	declaration was already rejected. An AST node that is not a numeric
	literal is an unknown/open dimension, the same answer as NaN below.
	*/
	const numericOf = item => {
		if (typeof item === 'number') return item;
		if (typeof item === 'string') return item.trim() === '' ? NaN : Number(item);
		if (!item || typeof item !== 'object') return NaN;
		if (typeof item.value === 'number') return item.value;
		if (typeof item.value === 'string') return item.value.trim() === '' ? NaN : Number(item.value);
		if (item.node !== undefined && item.node !== item) return numericOf(item.node);
		return NaN;
	};
	const numeric = numericOf(outer?.node ?? outer?.value ?? outer);
	return !Number.isFinite(numeric) || numeric <= 0;
}

/**
 * How many REGISTERS a value of this type occupies -- the width a temporary
 * is allocated with and the width a conversion between two types must bridge.
 *
 * One word: numbers, and the two single-register representations a pointer
 * or an array can take:
 *   - a NAME pointer (`int *byname`, `int *byvaluename`): one register
 *     holds the name,
 *   - an array travelling as a HANDLE: an array with no length of its own
 *     (`int s[]`, `int s[] = r`) and a `remote` array both ride in one
 *     register holding the packed helper line.
 *
 * `remote` on a POINTER says where the pointer is STORED, not how wide it
 * is, so `int *remote` is still two words. `sizeof` keeps its own meaning --
 * "cells in memory", frame offsets, `__step` -- and deliberately does NOT go
 * through this function.
 */
export function widthOfType(type) {
	if (!type || !type.isTypeInfo) return 1;
	if (type.kind === 'pointer') {
		const quals = type.qualifiers ?? [];
		return (quals.includes('byname') || quals.includes('byvaluename')) ? 1 : 2;
	}
	if (type.kind === 'array') {
		if (type.isVLA === true) return 2;
		if ((type.qualifiers ?? []).includes('remote') || hasOpenDimension(type)) return 1;
		return 2;
	}
	if (type.kind === 'struct' || type.kind === 'union') return type.isPointerImpl() ? 2 : 1;
	return 1;
}

/**
 * Whether a pointer stores the NAME of its target instead of a block/position.
 * @param {any} type
 * @returns {boolean}
 */
export function isNamePointerType(type) {
	return !!type && type.isTypeInfo === true && type.kind === 'pointer'
		&& ((type.qualifiers ?? []).includes('byname')
			|| (type.qualifiers ?? []).includes('byvaluename'));
}

/**
 * How many registers one array element occupies when it stays out of memory.
 *
 * A leaf is one register: a single-cell value, a `byname` pointer, or a
 * bitfield storage cell (a bitfield shares that cell with its neighbours).
 * Ordinary pointers (block/pos), arrays and unions return null and have to
 * use the memory layout.
 *
 * @param {any} type
 * @returns {{kind: 'cell'|'name-pointer'|'struct', components: number}?}
 */
export function registerElementLayoutOf(type) {
	if (!type || type.isTypeInfo !== true) return null;
	if (type.kind === 'pointer') {
		return isNamePointerType(type)
			? { kind: 'name-pointer', components: 1 } : null;
	}
	if (type.kind === 'struct') {
		/*
		A registry struct can be laid out as one register per (recursive)
		storage leaf. A bitfield's storage cell is one leaf even though several
		visible fields share it; a memory-implemented struct, an embedded
		array or a union still needs a representation the flat element names
		cannot provide.
		*/
		if (type.isPointerImpl?.() || type.isRequireMem?.()) return null;
		let components = 0;
		for (const member of type.members ?? []) {
			// Visible bitfields are slices of a storage cell handled below.
			if (member.isBitfield === true) continue;
			if (member.isBitfieldStorage === true) {
				components += 1;
				continue;
			}
			const layout = registerElementLayoutOf(member.type ?? member.memberType);
			if (!layout || !['cell', 'struct', 'name-pointer', 'handle'].includes(layout.kind)) return null;
			components += layout.components;
		}
		return components > 0 ? { kind: 'struct', components } : null;
	}
	/*
	An open array is a HANDLE: one register holding the packed line/offset,
	not a pointer pair and not the elements. That is what lets a struct keep
	one in a register (`struct Q { device data[]; }`).
	*/
	if (type.kind === 'array') {
		return isHandleArrayType(type) ? { kind: 'handle', components: 1 } : null;
	}
	if (type.kind === 'union') return null;
	return { kind: 'cell', components: 1 };
}

/**
 * Paths to the storage leaves of a register-layout struct.
 *
 * A leaf is one register: a scalar member, a `byname` pointer, a bitfield
 * storage cell (`__bitsN`), or the recursion into a nested struct. Visible
 * bitfield fields are skipped because they live inside their storage cell.
 *
 * @param {any} type
 * @param {string[]} [prefix]
 * @returns {string[][]}
 */
export function structStorageLeafPathsOf(type, prefix = []) {
	const result = [];
	for (const member of type?.members ?? []) {
		if (member.isBitfield === true) continue;
		const path = [...prefix, member.name];
		const memberType = member.type ?? member.memberType;
		if (memberType?.kind === 'struct' || memberType?.kind === 'union') {
			result.push(...structStorageLeafPathsOf(memberType, path));
		} else {
			result.push(path);
		}
	}
	return result;
}

/**
 * The member type at a path produced by `structStorageLeafPathsOf`.
 * @param {any} type
 * @param {string[]} path
 * @returns {any}
 */
export function typeAtStoragePath(type, path) {
	let current = type;
	for (const part of path) {
		const member = (current?.members ?? []).find(m => m.name === part);
		if (!member) return null;
		current = member.type ?? member.memberType;
	}
	return current;
}

/**
 * The flat storage slots of a register-layout struct element.
 *
 * One leaf is one cell: a scalar, a bitfield storage cell, a `byname` pointer
 * or a handle array member. Nested structs are flattened in declaration order.
 * `offset` is the member's cell offset in the memory layout; for a flat
 * registry struct it must equal the leaf index (no padding), which is what
 * lets the same flat slot number address both register and memory arrays.
 *
 * @param {any} type
 * @returns {{
 *   width: number,
 *   paths: string[][],
 *   leaves: {path: string[], index: number, offset: number, type: any}[],
 *   keyToIndex: Map<string, number>
 * }?}
 */
export function flatStructLeafLayoutOf(type) {
	const layout = registerElementLayoutOf(type);
	if (layout?.kind !== 'struct') return null;
	const paths = structStorageLeafPathsOf(type);
	const leaves = paths.map((path, index) => {
		let current = type;
		let offset = 0;
		for (const part of path) {
			const member = (current?.members ?? []).find(m => m.name === part);
			if (!member) {
				offset = NaN;
				current = null;
				break;
			}
			offset += Number(member.offset) || 0;
			current = member.type ?? member.memberType ?? null;
		}
		return { path, index, offset, type: current };
	});
	return {
		width: leaves.length,
		paths,
		leaves,
		keyToIndex: new Map(paths.map((path, index) => [path.join('\u0000'), index]))
	};
}

/**
 * Whether a struct is one packed register that lookup can address.
 *
 * This is deliberately stricter than `components === 1`: a single `byname`
 * leaf would make the packed value a name, and lookup would have to dereference
 * it with owner/device semantics. Packed lookup covers scalar leaves, bitfield
 * storage cells and nested versions of those.
 *
 * @param {any} type
 * @returns {boolean}
 */
export function packedStructLookupCompatible(type) {
	const layout = registerElementLayoutOf(type);
	if (layout?.kind !== 'struct' || layout.components !== 1) return false;
	/*
	A packed single-cell struct is copied/compared as one register. A handle
	member happens to be one cell too, but it points AT an array, and packing
	it into an opaque `__bits0` would hide that from every array operation.
	*/
	if (structStorageLeafPathsOf(type).some(path => isHandleArrayType(typeAtStoragePath(type, path)))) {
		return false;
	}
	return structStorageLeafPathsOf(type).every(path =>
		!isNamePointerType(typeAtStoragePath(type, path)));
}

/* ------------------------------------------------------------------ *
 * Exceptions
 * ------------------------------------------------------------------ */

export class InfrastructureNotImplementedExpection extends Error {
	constructor(info = '') {
		super(`Feature not implemented in infrastructure: ${info}`);
		this.info = info;
	}
}

export class InvalidCastException extends Error {
	constructor(from, to) {
		const describe = v => (v && v.type) ? v.type.name : (v ? `${v.constructor?.name ?? v}` : '?');
		super(`Invalid cast: cannot store ${describe(from)} into ${describe(to)}`);
		this.from = from;
		this.to = to;
	}
}

/* ------------------------------------------------------------------ *
 * Globals -- everything the value classes need from the outer world
 * ------------------------------------------------------------------ */

/**
 * @callback tempVarAssigner
 * @param {TypeInfo?} type
 * @param {string?} kind
 * @returns {string} The **assembly name** of a freshly allocated temporary symbol.
 */
export class Globals {
	/**
	 * @param {import('./mindcGeneratorBase.js').MemoryManager} mem
	 * @param {tempVarAssigner} tmpCaller
	 * @param {SemanticAnalyzer} semantic
	 * @param {import('./mindcGeneratorBase.js').FunctionRegisterer?} funcReg
	 * @param {any?} generator The CodeGenerator itself (for struct copy, etc.)
	 */
	constructor(mem, tmpCaller, semantic, funcReg = null, generator = null) {
		this.memory = mem;
		this.tmpCaller = tmpCaller;
		this.semantic = semantic;
		this.funcReg = funcReg;
		this.generator = generator;
		this.reservedSize = (mem && mem.reservedSize) ? mem.reservedSize : MEMORY_RESERVE_SIZE;
	}

	/**
	 * Allocate a fresh temporary symbol and return its assembly name.
	 * @param {TypeInfo?} type
	 * @param {string?} kind
	 * @returns {string}
	 */
	tmp(type = null, kind = null) {
		return this.tmpCaller(type, kind);
	}
}

/* ------------------------------------------------------------------ *
 * Memory primitives (pointer arithmetic / indirect access)
 * ------------------------------------------------------------------ */

/**
 * Move a pointer forward (or backward) by `step`.
 * @param {Globals} glob
 * @param {string} pointer base name (P_block / P_pos)
 * @param {number|string} step
 * @param {boolean} isNear
 * @param {boolean} backward
 * @returns {Instruction}
 */
export function pointerStep(glob, pointer, step, isNear = false, backward = false,
	shared = false, blockIsBuilding = true) {
	if (shared) {
		/*
		The shared chain stores stable ids, so it needs its own walker. A
		shared pointer is normally building-backed, but a fixed shared array
		keeps a numeric local id in `_block`; the walker normalises it with
		`getlink` before reading the chain.
		*/
		return backward
			? glob.memory.outputSharedPointerBackwardCall(step, pointer, glob.funcReg,
				true, true, blockIsBuilding, isNear)
			: glob.memory.outputSharedPointerForwardCall(step, pointer, glob.funcReg,
				true, true, blockIsBuilding, isNear);
	}
	if (!backward) {
		return glob.memory.outputPointerForwardCall(step, pointer, glob.funcReg, false, true, isNear);
	}
	return glob.memory.outputPointerBackwardCall(step, pointer, glob.funcReg, true, isNear);
}

/**
 * Read `width` words from the address stored in pointer `pointer` into `target`.
 * @param {Globals} glob
 * @param {string} pointer
 * @param {string} target
 * @param {number} width 1 = scalar, 2 = pointer
 * @param {boolean} isNear
 * @returns {Instruction}
 */
/**
 * Move `pointer` one cell forward WITHOUT moving the pointer itself.
 *
 * Reading or writing a two-word value needs the address of the second word, but
 * that must not disturb the pointer: it may be a variable's save slot, and
 * `pointerStep` (which writes the advanced address back) would slowly walk it
 * into somebody else's storage.
 *
 * @param {import('./mindcGeneratorBase.js').Globals?} glob
 * @param {string} pointer
 * @param {boolean} isNear
 * @returns {Instruction}
 */
function peekNext(glob, pointer, isNear = false) {
	return glob.memory.outputPointerForwardCall(1, pointer, glob.funcReg, false, false, isNear);
}

/**
 * Whether a pointer type points into shared memory.
 *
 * `shared` is an address-space qualifier on the pointee:
 *   shared int *p;
 *
 * @param {TypeInfo?} type
 * @returns {boolean}
 */
export function isSharedPointerType(type) {
	return !!type && type.kind === 'pointer'
		&& (type.pointerTo?.qualifiers ?? []).includes('shared');
}

/**
 * Whether an OBJECT (not a pointer value) is placed in shared memory:
 *   shared int data[4];
 *   int *shared slot;
 * The first has the qualifier on the element type, the second on the pointer
 * itself. A `shared T *p` pointer whose own storage is ordinary does NOT
 * match: only its target is shared.
 *
 * @param {any} type
 * @returns {boolean}
 */
export function isSharedStorageType(type) {
	if (!type || type.isTypeInfo !== true) return false;
	if ((type.qualifiers ?? []).includes('shared')) return true;
	return type.kind === 'array'
		&& (type.pointerTo?.qualifiers ?? []).includes('shared');
}

/**
 * The address space a pointer value belongs to.
 *
 * `name` and `remote` are not memory addresses; `near` and `shared` are both
 * memory addresses but with different portability. `ordinary` is the default.
 *
 * @param {any} type
 * @returns {'ordinary'|'shared'|'name'|'remote'|'near'|null}
 */
export function pointerAddressSpaceOf(type) {
	if (!type || type.isTypeInfo !== true) return null;
	if (type.kind === 'pointer') {
		if (isNamePointerType(type)) return 'name';
		const qualifiers = type.qualifiers ?? [];
		if (qualifiers.includes('remote')) return 'remote';
		if (qualifiers.includes('near')) return 'near';
		if ((type.pointerTo?.qualifiers ?? []).includes('near')) return 'near';
		if ((type.pointerTo?.qualifiers ?? []).includes('shared')) return 'shared';
		return 'ordinary';
	}
	if (type.kind === 'array') {
		if ((type.pointerTo?.qualifiers ?? []).includes('shared')) return 'shared';
		return 'ordinary';
	}
	return null;
}

/**
 * The program-level stable id of a configured memory block, or 0.
 * @param {Globals} glob
 * @param {string} name
 * @returns {number}
 */
export function stableIdOfBlock(glob, name) {
	const block = (glob.memory?.memoryBlocks ?? [])
		.find(candidate => candidate.name === name);
	return (block && block.role === 'shared') ? (block.stableId ?? 0) : 0;
}

/**
 * Whether a configured memory block may be the target of a shared pointer.
 * @param {Globals} glob
 * @param {string} name
 * @returns {boolean}
 */
export function isSharedMemoryBlock(glob, name) {
	const block = (glob.memory?.memoryBlocks ?? [])
		.find(candidate => candidate.name === name);
	return !!block && block.role === 'shared';
}

/**
 * Emit `stableId -> building` for the configured memory blocks.
 *
 * The table is a select chain, not a memory lookup: the entries are building
 * values and therefore have to live in registers/code.
 *
 * @param {Globals} glob
 * @param {string} idOperand
 * @param {string} target
 * @returns {Instruction}
 */
export function stableIdToBuilding(glob, idOperand, target) {
	if (glob.funcReg?.sharedIdHelpersEnabled === true) {
		return new Instruction([
			glob.funcReg.getFunctionCall('__sharedIdToBuilding',
				new Map([['__shared_id', idOperand]]), null),
			InstructionBuilder.set(target, '__shared_building')
		]);
	}
	const result = new Instruction([InstructionBuilder.set(target, 'null')]);
	for (const block of (glob.memory?.memoryBlocks ?? [])
		.filter(candidate => candidate.role === 'shared')) {
		result.concat(InstructionBuilder.select(target, 'equal', idOperand,
			String(block.stableId ?? 0), block.name, target));
	}
	return result;
}

/**
 * Emit `building -> stableId` for the configured memory blocks.
 * @param {Globals} glob
 * @param {string} buildingOperand
 * @param {string} target
 * @returns {Instruction}
 */
export function buildingToStableId(glob, buildingOperand, target) {
	if (glob.funcReg?.sharedIdHelpersEnabled === true) {
		return new Instruction([
			glob.funcReg.getFunctionCall('__sharedBuildingToId',
				new Map([['__shared_building', buildingOperand]]), null),
			InstructionBuilder.set(target, '__shared_id_out')
		]);
	}
	const result = new Instruction([InstructionBuilder.set(target, '0')]);
	for (const block of (glob.memory?.memoryBlocks ?? [])
		.filter(candidate => candidate.role === 'shared')) {
		result.concat(InstructionBuilder.select(target, 'equal', buildingOperand,
			block.name, String(block.stableId ?? 0), target));
	}
	return result;
}

/**
 * Emit `building -> local link id` for the configured blocks.
 * @param {Globals} glob
 * @param {string} buildingOperand
 * @param {string} target
 * @returns {Instruction}
 */
export function buildingToLocalId(glob, buildingOperand, target) {
	const result = new Instruction([InstructionBuilder.set(target, '0')]);
	for (const block of glob.memory?.memoryBlocks ?? []) {
		result.concat(InstructionBuilder.select(target, 'equal', buildingOperand,
			block.name, `${block.name}_id`, target));
	}
	return result;
}

/**
 * Emit `local link id -> stable id` for the shared blocks.
 * A private block has no stable id, so the result is 0 for it.
 * @param {Globals} glob
 * @param {string} idOperand
 * @param {string} target
 * @returns {Instruction}
 */
export function localIdToStableId(glob, idOperand, target) {
	const result = new Instruction([InstructionBuilder.set(target, '0')]);
	for (const block of (glob.memory?.memoryBlocks ?? [])
		.filter(candidate => candidate.role === 'shared')) {
		result.concat(InstructionBuilder.select(target, 'equal', idOperand,
			`${block.name}_id`, String(block.stableId ?? 0), target));
	}
	return result;
}

/**
 * Emit `stable id -> local link id` for the shared blocks.
 * @param {Globals} glob
 * @param {string} idOperand
 * @param {string} target
 * @returns {Instruction}
 */
export function stableIdToLocalId(glob, idOperand, target) {
	const result = new Instruction([InstructionBuilder.set(target, '0')]);
	for (const block of (glob.memory?.memoryBlocks ?? [])
		.filter(candidate => candidate.role === 'shared')) {
		result.concat(InstructionBuilder.select(target, 'equal', idOperand,
			String(block.stableId ?? 0), `${block.name}_id`, target));
	}
	return result;
}

/**
 * Convert a pointer between the ordinary and shared address spaces.
 *
 * The offset is the same in both; only the block half changes:
 *   ordinary -> shared : local link id  -> building (or stable id)
 *   shared   -> ordinary: building      -> local link id
 *
 * A shared pointer keeps a BUILDING in registers, so the ordinary -> shared
 * result is building-backed. The shared -> ordinary result keeps the numeric
 * link id and walks the local chain again.
 *
 * @param {Globals} glob
 * @param {PointerRet} value
 * @param {TypeInfo} dst
 * @param {string} srcSpace
 * @param {string} dstSpace
 * @returns {RefPointerRet}
 */
export function convertPointerAddressSpace(glob, value, dst, srcSpace, dstSpace) {
	if (!(value instanceof PointerRet)) {
		throw new InfrastructureNotImplementedExpection(
			`cannot convert '${value?.type?.toString?.() ?? 'unknown'}' to a pointer`);
	}
	if (srcSpace === 'name' || dstSpace === 'name'
		|| srcSpace === 'remote' || dstSpace === 'remote') {
		throw new InfrastructureNotImplementedExpection(
			`cannot convert a '${srcSpace}' pointer to '${dstSpace}': `
			+ `a name/remote pointer is not a memory address`);
	}
	if (srcSpace === 'near' || dstSpace === 'near') {
		throw new InfrastructureNotImplementedExpection(
			`cannot convert a '${srcSpace}' pointer to '${dstSpace}': `
			+ `near and shared pointers step differently`);
	}

	const target = glob.tmp(dst, 'pointer');
	if (srcSpace === 'ordinary' && dstSpace === 'shared') {
		const instructions = [value.instructions];
		let alias = value.buildingAlias ?? null;
		/*
		A fixed global aggregate's address is often a `.__pointer` slot, not a
		register carrying the building. Recover the static building alias the
		same way `RefPointerRet.set` does, otherwise a shared pointer to a
		known global would run through `getlink` and lose the direct form.
		*/
		if (!alias && typeof value.name === 'string'
			&& (value.name.endsWith('.__pointer') || value.name.endsWith('_block'))) {
			const suffix = value.name.endsWith('.__pointer') ? '.__pointer' : '_block';
			const base = value.name.slice(0, -suffix.length)
				.split(':').pop().replace(/^\./, '');
			const symbol = glob.semantic?.globalScope?.lookup?.(base)
				?? glob.generator?.currentScope?.lookup?.(base) ?? null;
			if (symbol) alias = fixedArrayStorageAlias(glob, symbol)
				?? fixedStorageBuildingAlias(glob, symbol);
		}
		/*
		A live-pair aggregate address knows its object directly; recover the
		building from that allocation rather than trusting the block register
		to be a numeric address.
		*/
		if (!alias) {
			const aggregateTarget = value.getAttribute?.('aggregateAddress') ?? null;
			if (aggregateTarget) alias = fixedStorageBuildingAlias(glob, aggregateTarget);
		}
		if (alias && !isSharedMemoryBlock(glob, alias)) {
			throw new InfrastructureNotImplementedExpection(
				`a shared pointer cannot refer to the private memory block '${alias}'`);
		}
		let building;
		if (alias) {
			building = alias;
		} else if (value.blockIsBuilding) {
			building = `${value.name}_block`;
		} else {
			/*
			The ordinary pointer only holds a run-time link id. A building
			lookup would work locally, but the landing block might be private;
			a shared pointer needs a statically known shared block, just like
			the shared pointer ABI does when it is written to memory.
			*/
			throw new InfrastructureNotImplementedExpection(
				'a shared pointer needs a statically known shared building '
				+ 'to serialize');
		}
		instructions.push(InstructionBuilder.set(`${target}_block`, building));
		instructions.push(InstructionBuilder.set(`${target}_pos`, `${value.name}_pos`));
		return new RefPointerRet(glob, instructions, target, dst, true, alias, true);
	}
	if (srcSpace === 'shared' && dstSpace === 'ordinary') {
		const instructions = [value.instructions];
		const id = `${target}_block`;
		if (value.buildingAlias) {
			instructions.push(InstructionBuilder.set(id, `${value.buildingAlias}_id`));
		} else if (value.blockIsBuilding) {
			instructions.push(buildingToLocalId(glob, `${value.name}_block`, id));
		} else {
			instructions.push(stableIdToLocalId(glob, `${value.name}_block`, id));
		}
		instructions.push(InstructionBuilder.set(`${target}_pos`, `${value.name}_pos`));
		/*
		Keep the statically known building even though the value is ordinary
		now. A later ordinary -> shared cast can then recover the shared block
		instead of asking for a run-time `getlink` that might see a private
		block.
		*/
		return new RefPointerRet(glob, instructions, target, dst, true,
			value.buildingAlias ?? null, false);
	}
	throw new InfrastructureNotImplementedExpection(
		`cannot convert a '${srcSpace}' pointer to '${dstSpace}'`);
}

/**
 * Whether an operand names a configured memory block outright (a static
 * building), as opposed to a register that holds a building at run time.
 * @param {Globals} glob
 * @param {string?} operand
 * @returns {boolean}
 */
function isStaticBlockName(glob, operand) {
	return !!operand && (glob.memory?.memoryBlocks ?? [])
		.some(block => block.name === operand);
}

/**
 * The address of the cell after `pointer`, for a two-word value.
 *
 * A static building (`bank2`) holds both cells: the object fits by
 * construction. A run-time building or a numeric id may sit on a block
 * boundary, so it has to use the address space's own walker: `shared` follows
 * the stable-id chain, anything else the private link chain.
 *
 * @param {Globals} glob
 * @param {string} pointer
 * @param {boolean} isNear
 * @param {string?} buildingAlias
 * @param {boolean} shared
 * @param {boolean} blockIsBuilding
 * @returns {Instruction}
 */
function stepForSecondCell(glob, pointer, shared, blockIsBuilding) {
	if (shared) {
		return glob.memory.outputSharedPointerStepCall(1, pointer, glob.funcReg,
			false, false, blockIsBuilding, false, false);
	}
	return peekNext(glob, pointer, false);
}

export function readThrough(glob, pointer, target, width = 1, isNear = false, buildingAlias = null,
	shared = false, blockIsBuilding = false) {
	if (width <= 1) {
		/*
		When the pointer's block is statically known to be one building (a
		global array that fits inside its block), read directly instead of
		walking the block id through `getlink` first.
		*/
		if (buildingAlias) {
			return InstructionBuilder.read(target, buildingAlias, `${pointer}_pos`);
		}
		// A stepped pointer keeps the block half of whatever it stepped from,
		// so the block may be read straight from there instead of a copy.
		return glob.memory.outputPointerFetchOf(pointer, target);
	}
	/*
	A static building holds both cells. A shared object that fits in one block
	can also be read directly; a shared slot with a run-time building must use
	the shared walker, because its two cells may straddle a block boundary.
	*/
	const directAlias = buildingAlias
		&& (!shared || isNear || isStaticBlockName(glob, buildingAlias));
	if (directAlias || isNear) {
		const first = [];
		let block = buildingAlias ?? (blockIsBuilding ? `${pointer}_block` : null);
		if (!block) {
			first.push(InstructionBuilder.getlink('__ptrblock', `${pointer}_block`));
			block = '__ptrblock';
		}
		const next = glob.tmp(glob.semantic.getTypeInfo('int'));
		first.push(InstructionBuilder.read(`${target}_block`, block, `${pointer}_pos`));
		first.push(InstructionBuilder.op('add', next, `${pointer}_pos`, 1));
		first.push(InstructionBuilder.read(`${target}_pos`, block, next));
		return new Instruction(first);
	}
	if (!shared) {
		/* The private chain: `reads` / `writes` normalise the numeric id. */
		return new Instruction([
			InstructionBuilder.reads(`${target}_block`, `${pointer}_block`, `${pointer}_pos`),
			peekNext(glob, pointer, isNear),
			InstructionBuilder.reads(`${target}_pos`, '__ptrblock', '__ptrpos')
		]);
	}
	/*
	The shared walker works with a real building. A numeric block id is
	normalised first, and both cells are addressed through that building.
	*/
	const first = [];
	let firstBlock = `${pointer}_block`;
	if (!blockIsBuilding) {
		first.push(InstructionBuilder.getlink('__ptrblock', `${pointer}_block`));
		firstBlock = '__ptrblock';
	}
	first.push(InstructionBuilder.read(`${target}_block`, firstBlock, `${pointer}_pos`));
	first.push(stepForSecondCell(glob, pointer, shared, blockIsBuilding));
	first.push(InstructionBuilder.read(`${target}_pos`, '__ptrblock', '__ptrpos'));
	return new Instruction(first);
}

/**
 * Write `width` words from `value` into the address stored in pointer `pointer`.
 * @param {Globals} glob
 * @param {string} pointer
 * @param {string} value
 * @param {number} width
 * @param {boolean} isNear
 * @returns {Instruction}
 */
export function writeThrough(glob, pointer, value, width = 1, isNear = false,
	buildingAlias = null, valueBlock = null, shared = false, blockIsBuilding = false) {
	if (width <= 1) {
		if (buildingAlias) {
			return InstructionBuilder.write(value, buildingAlias, `${pointer}_pos`);
		}
		return glob.memory.outputPointerStorageOf(pointer, value);
	}
	const directAlias = buildingAlias
		&& (!shared || isNear || isStaticBlockName(glob, buildingAlias));
	if (directAlias || isNear) {
		const first = [];
		let block = buildingAlias ?? (blockIsBuilding ? `${pointer}_block` : null);
		if (!block) {
			first.push(InstructionBuilder.getlink('__ptrblock', `${pointer}_block`));
			block = '__ptrblock';
		}
		const next = glob.tmp(glob.semantic.getTypeInfo('int'));
		first.push(InstructionBuilder.write(valueBlock ?? `${value}_block`, block, `${pointer}_pos`));
		first.push(InstructionBuilder.op('add', next, `${pointer}_pos`, 1));
		first.push(InstructionBuilder.write(`${value}_pos`, block, next));
		return new Instruction(first);
	}
	if (!shared) {
		return new Instruction([
			InstructionBuilder.writes(valueBlock ?? `${value}_block`, `${pointer}_block`, `${pointer}_pos`),
			peekNext(glob, pointer, isNear),
			InstructionBuilder.writes(`${value}_pos`, '__ptrblock', '__ptrpos')
		]);
	}
	const first = [];
	let firstBlock = `${pointer}_block`;
	if (!blockIsBuilding) {
		first.push(InstructionBuilder.getlink('__ptrblock', `${pointer}_block`));
		firstBlock = '__ptrblock';
	}
	first.push(InstructionBuilder.write(valueBlock ?? `${value}_block`, firstBlock, `${pointer}_pos`));
	first.push(stepForSecondCell(glob, pointer, shared, blockIsBuilding));
	first.push(InstructionBuilder.write(`${value}_pos`, '__ptrblock', '__ptrpos'));
	return new Instruction(first);
}

/**
 * Read the value a reference points at (honouring compile-time known locations).
 * @param {Globals} glob
 * @param {MemoryRefRet | MemPointerRet} ref
 * @param {string} target
 * @param {number} width
 * @returns {Instruction}
 */
function referenceRead(glob, ref, target, width) {
	if (ref.fixedLocation) {
		if (width >= 2) {
			return new Instruction([
				glob.memory.outputFetchOf(ref.fixedLocation, `${target}_block`),
				glob.memory.outputFetchOf(ref.fixedLocation.duplicate().forwarding(1), `${target}_pos`)
			]);
		}
		return glob.memory.outputFetchOf(ref.fixedLocation, target);
	}
	const building = ref.blockIsBuilding
		? (ref.buildingAlias ?? `${ref.name}_block`)
		: (ref.buildingAlias ?? ref.blockAlias ?? null);
	/*
	`MemPointerRet` names the ADDRESS OF A POINTER SLOT. The slot lives in the
	frame (or another memory block) and may straddle a block boundary; the
	near flag on the pointer VALUE says the POINTEE is near, not the slot.
	Stepping the slot must therefore always use the block chain.
	*/
	const slotNear = (ref instanceof MemPointerRet) ? false : ref.isNear;
	return readThrough(glob, ref.name, target, width, slotNear, building,
		ref.slotIsShared === true, ref.blockIsBuilding === true);
}

/**
 * Write the value a reference points at.
 * @param {Globals} glob
 * @param {MemoryRefRet | MemPointerRet} ref
 * @param {string} value
 * @param {number} width
 * @returns {Instruction}
 */
function referenceWrite(glob, ref, value, width, valueBlock = null) {
	if (ref.fixedLocation) {
		if (width >= 2) {
			return new Instruction([
				glob.memory.outputStorageOf(ref.fixedLocation, valueBlock ?? `${value}_block`),
				glob.memory.outputStorageOf(ref.fixedLocation.duplicate().forwarding(1), `${value}_pos`)
			]);
		}
		return glob.memory.outputStorageOf(ref.fixedLocation, value);
	}
	const building = ref.blockIsBuilding
		? (ref.buildingAlias ?? `${ref.name}_block`)
		: (ref.buildingAlias ?? ref.blockAlias ?? null);
	// See `referenceRead`: the slot is an address, not the near pointee.
	const slotNear = (ref instanceof MemPointerRet) ? false : ref.isNear;
	return writeThrough(glob, ref.name, value, width, slotNear, building, valueBlock,
		ref.slotIsShared === true, ref.blockIsBuilding === true);
}

/**
 * Turn a pointer into its linear (integer) address.
 * @param {Globals} glob
 * @param {string} pointer
 * @param {string} target
 * @param {boolean} blockIsBuilding `pointer_block` holds a building instead
 *        of a numeric local link id
 * @returns {Instruction}
 */
export function pointerToValue(glob, pointer, target, blockIsBuilding = false) {
	return new Instruction([
		/*
		A building-backed pointer (a shared pointer, or a fixed array that
		keeps its building) must be read directly: `getlink` on a building
		object is meaningless and yields 0.
		*/
		blockIsBuilding
			? InstructionBuilder.read(target, `${pointer}_block`, 3)
			: InstructionBuilder.reads(target, `${pointer}_block`, 3),
		InstructionBuilder.op('sub', target, target, glob.reservedSize),
		InstructionBuilder.op('add', target, target, `${pointer}_pos`)
	]);
}

/**
 * Build the type `inner *`.
 * @param {Globals} glob
 * @param {TypeInfo?} inner
 * @returns {TypeInfo?}
 */
function pointerTypeOf(glob, inner) {
	if (!inner) return null;
	const pointer = new TypeInfo('', 'pointer', 2);
	pointer.pointerTo = inner;
	pointer.qualifiers = [...(inner.qualifiers ?? [])].filter(q => q !== 'volatile');
	return pointer;
}

/**
 * Turn an integer address back into a pointer (starting from the very beginning
 * of the managed memory).
 * @param {Globals} glob
 * @param {string} value
 * @param {string} target
 * @param {TypeInfo?} [targetType=null] The pointer type being built. The
 *        address space comes from here, not from the register name: an
 *        integer address is relative to its own space, so a `shared T*`
 *        has to start the walk at the first shared block.
 * @returns {Instruction}
 */
export function valueToPointer(glob, value, target, targetType = null) {
	const blocks = glob.memory?.memoryBlocks ?? [];
	const shared = pointerAddressSpaceOf(targetType) === 'shared';
	/*
	Integer addresses are relative to their own address space, so the walk
	has to start at the first block of the TARGET's role. Starting at block 0
	used to make a shared address resolve through the private chain.
	*/
	let start = 0;
	const index = blocks.findIndex(block =>
		(block.role === 'shared') === shared);
	if (index >= 0) start = index;
	const startBlock = blocks[start] ?? blocks[0];
	if (shared) {
		/*
		Shared chain slots hold program-level stable ids, not local link
		ids, so `__pointerForward` would resolve the next block against the
		private chain. Start at the first shared block and walk with the
		shared helper; the numeric `_block` id is normalised on entry and the
		result is building-backed, as a shared pointer register must be.
		*/
		return new Instruction([
			InstructionBuilder.set(`${target}_block`, `${startBlock.name}_id`),
			InstructionBuilder.set(`${target}_pos`, glob.memory.reservedSize),
			glob.memory.outputSharedPointerStepCall(value, target, glob.funcReg,
				true, true, false, false, false)
		]);
	}
	return glob.memory.outputPointerForwardCall(value, target, glob.funcReg, true, true, false, start);
}

/* ------------------------------------------------------------------ *
 * Operations with more than one operand
 * ------------------------------------------------------------------ */

/**
 * Any operation with two operands must materialize BOTH operands into their own
 * temporary symbols first: the evaluation of the second one may contain a call,
 * which would clobber registers (and registers are not saved on the stack).
 *
 * `pointer + int` / `pointer - int` are handled through the pointer stepping
 * routine instead of a plain `op`.
 *
 * @param {Globals} glob
 * @param {string} op mlog operation name (add, sub, mul, ...)
 * @param {VariableRet} left
 * @param {VariableRet} right
 * @param {TypeInfo?} type Result type
 * @returns {VariableRet}
 */
export function arithmetic(glob, op, left, right, type = null) {
	const resultType = type ?? left.type ?? right.type;
	const isAddLike = op === 'add' || op === 'sub';

	// pointer (+|-) integer  ->  move the pointer
	if ((left instanceof PointerRet) && !(right instanceof PointerRet) && isAddLike) {
		const base = left.get();				// read the pointer out (once!)
		if (base instanceof NamePointerRet || base instanceof NameStructPointerRet
			|| base instanceof RemotePointerRet) {
			throw new InfrastructureNotImplementedExpection(
				'pointer arithmetic on a pointer that holds a name: it names a register, '
				+ 'so it has no address that could be moved');
		}
		const step = right.materialize();	// own temporary symbol: safe against calls
		const target = glob.tmp(resultType, 'pointer');
		const baseType = base.type ?? resultType;
		const sharedAddress = pointerAddressSpaceOf(baseType) === 'shared'
			|| isSharedStorageType(baseType);
		if (sharedAddress && (base.isNear === true || base.buildingAlias != null)) {
			const block = base.buildingAlias ?? `${base.name}_block`;
			return new RefPointerRet(glob, [
				base.instructions,
				InstructionBuilder.set(`${target}_block`, block),
				InstructionBuilder.set(`${target}_pos`, `${base.name}_pos`),
				InstructionBuilder.op(op, `${target}_pos`, `${target}_pos`, step.name)
			], target, resultType, true, base.buildingAlias,
				base.buildingAlias != null || base.blockIsBuilding);
		}
		if (!sharedAddress && base.blockIsBuilding) {
			return new RefPointerRet(glob, [
				base.instructions,
				InstructionBuilder.set(`${target}_block`, `${base.name}_block`),
				InstructionBuilder.set(`${target}_pos`, `${base.name}_pos`),
				InstructionBuilder.op(op, `${target}_pos`, `${target}_pos`, step.name)
			], target, resultType, true, base.buildingAlias, true);
		}
		return new RefPointerRet(glob, [
			base.instructions,
			InstructionBuilder.set(`${target}_block`, `${base.name}_block`),
			InstructionBuilder.set(`${target}_pos`, `${base.name}_pos`),
			pointerStep(glob, target, step.name, base.isNear, op === 'sub',
				sharedAddress, base.blockIsBuilding)
		], target, resultType, true,
			sharedAddress ? null : base.buildingAlias,
			sharedAddress ? true : base.blockIsBuilding);
	}

	// pointer - pointer -> difference of the two addresses, as an integer
	if ((left instanceof PointerRet) && (right instanceof PointerRet) && op === 'sub') {
		const l = left.convertTo(glob.semantic.getTypeInfo('int')).materialize();
		const r = right.convertTo(glob.semantic.getTypeInfo('int')).materialize();
		const target = glob.tmp(glob.semantic.getTypeInfo('int'));
		return new IntRet(glob, [l.instructions, r.instructions,
			InstructionBuilder.op('sub', target, l.name, r.name)], target,
			glob.semantic.getTypeInfo('int'), true);
	}

	/*
	Everything else: BOTH operands are materialized into their own temporary symbol
	first, because evaluating the second one may contain a function call, and a
	temporary register (`__register_N`) is neither saved on the stack nor unique per
	value -- a nested (or recursive) call would happily clobber it.
	*/
	const l = left.materialize();
	const r = right.materialize();
	const target = glob.tmp(resultType, widthOfType(resultType) === 2 ? 'pointer' : null);
	const instruction = InstructionBuilder.op(op, target, l.name, r.name);
	return valueClassOf(glob, resultType).create(glob,
		[l.instructions, r.instructions, instruction], target, resultType, true);
}

/* ------------------------------------------------------------------ *
 * VariableRet -- base class
 * ------------------------------------------------------------------ */

export class VariableRet extends Instruction {

	/**
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string?} returner
	 * @param {TypeInfo?} type
	 * @param {boolean} temporary Whether the value lives in a temporary symbol
	 *                            (which means: it may be renamed for free).
	 */
	constructor(glob, instructions, returner, type, temporary = false) {
		super(flattenParts(instructions), returner);
		this.glob = glob;
		this.type = type ?? null;
		this.temporary = temporary;
		this.setAttribute('isTemporary', temporary);
		if (type && type.isTypeInfo) {
			this.setAttribute('isRegStruct', type.isRegStruct());
			this.setAttribute('isStructRet', ['struct', 'union'].includes(type.kind));
		}
	}

	/** The assembly name carrying the value (or pointing at it). */
	get name() {
		return this.instructionReturn;
	}

	/** How many words the value occupies (2 for pointers, 1 otherwise). */
	get width() {
		return widthOfType(this.type);
	}

	get isNear() {
		return this.getAttribute('isNearPointer') === true;
	}

	/**
	 * Shallow copy. Sub-instructions are shared (that is what the legacy code does
	 * as well -- `replace_variable` mutates them in place).
	 * @returns {VariableRet}
	 */
	clone() {
		const copy = Object.create(Object.getPrototypeOf(this));
		Object.assign(copy, this);
		copy.instructions = [...this.instructions];
		copy._attributes = new Map(this._attributes);
		return copy;
	}

	/**
	 * Copy this Ret while renaming its value. Only legal for temporary values
	 * (or for values that are allowed to be replaced), and never for constants.
	 * @param {string|SymbolEntry} target
	 * @returns {VariableRet}
	 */
	rename(target) {
		if (!this.canRename) {
			// Not allowed to rename (a constant, or a protected name): copy instead.
			return this.storeTo(target, this.temporary);
		}
		const name = nameOf(target);
		const copy = this.clone();
		if (this.instructionReturn && this.instructionReturn !== 'null') {
			copy.replace_variable(name, this.instructionReturn);
		}
		copy.temporary = this.temporary;
		return copy;
	}

	/**
	 * Get the value: the returned Ret is guaranteed to be usable **directly** as an
	 * operand of another instruction (its `name` holds the value -- or, for pointers,
	 * `name_block` / `name_pos` do).
	 * @returns {VariableRet}
	 */
	get() {
		return this;
	}

	/**
	 * Store `other` into the position described by `this`.
	 * @param {VariableRet} other
	 * @returns {VariableRet} A Ret describing the position after the write.
	 */
	set(other) {
		throw new InvalidCastException(other, this);
	}

	/**
	 * Alias of set(), provided because `set` is easy to confuse with AttributeClass
	 * semantics when reading call sites.
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	assign(other) {
		return this.set(other);
	}

	/**
	 * Uniform constructor entry point, so that the factories in this file do not
	 * need to know how many arguments each subclass takes.
	 *
	 * It dispatches on `this`, which means **every** subclass (including ones added
	 * later) builds an instance of its own class. Classes with extra constructor
	 * arguments override it.
	 *
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string?} returner
	 * @param {TypeInfo?} type
	 * @param {boolean} [temporary=false]
	 * @param {SymbolEntry?} [symbol=null]
	 * @returns {VariableRet}
	 */
	static create(glob, instructions, returner, type, temporary = false, symbol = null) {
		return new this(glob, instructions, returner, type, temporary);
	}

	/**
	 * Whether this value may simply be *renamed* to another name instead of being
	 * copied: that is allowed only for values that own their storage (temporary
	 * symbols), whose name is not protected (`disallowRename`), and whose name
	 * really occurs in their own instructions. (`disallowReplacement` is NOT
	 * part of it: producers write it for every storage/view reference, and a
	 * temporary that carries it is still a value that may be renamed -- see the
	 * comment in `buildRet`.)
	 *
	 * The last condition is not a heuristic: `rename()` works by replacing the
	 * name inside those instructions, so a value that never mentions its own
	 * name (a constant index into a register array, a symbol read, `&st`) would
	 * be renamed into nothing at all. Such a value has to be copied explicitly.
	 * @returns {boolean}
	 */
	get canRename() {
		if (this instanceof ImmediateRet) return false;
		if (!this.temporary) return false;
		if (this.getAttribute('disallowRename') === true) return false;
		return this.mentionsName(this.instructionReturn);
	}

	/**
	 * Make sure the value can safely be used as an operand of a multi-operand
	 * operation, i.e. that it survives the evaluation of the *other* operands
	 * (which may contain calls, possibly recursive ones).
	 *
	 * This is free of cost when the value
	 *  - owns its storage (a temporary symbol), or
	 *  - is a persistent symbol (a real variable: nested code does not reuse it), or
	 *  - is a constant.
	 * Only values sitting in a **temporary register** (`__register_N`) have to be
	 * copied: a register is neither saved on the stack nor unique per value.
	 * @returns {VariableRet}
	 */
	materialize() {
		const value = this.get();
		if (value.canRename) return value;
		if (value instanceof ImmediateRet) return value;
		if (value.getAttribute('isSymbolic') || value.symbol) return value;
		return value.storeTo(this.glob.tmp(value.type, value.width === 2 ? 'pointer' : null), true);
	}

	/**
	 * Copy the value into the given (fresh) name.
	 * @param {string|SymbolEntry} target
	 * @returns {VariableRet}
	 */
	storeTo(target, temporary = true) {
		const name = nameOf(target);
		const value = this.get();
		/*
		A registry struct is a GROUP of registers, not one word: copying it is
		`copyStruct` (one `set` per member). `rename()` falls back to this for
		every value that cannot be renamed, so the fallback has to be correct for
		every kind of value -- a plain `set <target> <source>` would claim the
		copy happened while every member stayed unset.
		*/
		if (value.type && ['struct', 'union'].includes(value.type.kind)
			&& value.type.isRegStruct?.()) {
			const gen = this.glob.generator;
			if (!gen || typeof gen.copyStruct !== 'function') {
				throw new InfrastructureNotImplementedExpection(
					`copy of registry struct '${value.instructionReturn}' without a generator`);
			}
			return new RegistryStructRet(this.glob,
				[value.instructions, gen.copyStruct(name, value.name, value.type, value.type)],
				name, value.type, temporary);
		}
		if (value.width >= 2) {
			return new RefPointerRet(this.glob, [
				value.instructions,
				InstructionBuilder.set(`${name}_block`, `${value.name}_block`),
				InstructionBuilder.set(`${name}_pos`, `${value.name}_pos`)
			], name, value.type, temporary);
		}
		return valueClassOf(this.glob, value.type).create(
			this.glob,
			[value.instructions, InstructionBuilder.set(name, value.name)],
			name, value.type, temporary);
	}

	/**
	 * The address of this value, as a pointer value.
	 * @returns {PointerRet}
	 */
	address() {
		throw new InfrastructureNotImplementedExpection('address of a value');
	}

	/**
	 * Dereference (pointers only).
	 * @returns {VariableRet}
	 */
	deref() {
		throw new InfrastructureNotImplementedExpection('dereference');
	}

	/**
	 * Convert the value to another type, producing conversion instructions when the
	 * Mindustry VM cannot do it implicitly.
	 * @param {TypeInfo} type
	 * @param {string?} category For conversions to content_t: item / liquid / unit / block
	 * @returns {VariableRet}
	 */
	convertTo(type, category = null) {
		const glob = this.glob;
		if (!type || !this.type || glob.semantic.isSameType(this.type, type)) return this.get();
		const src = this.type, dst = type;
		/*
		Address spaces are NOT a qualifier that can be dropped: the same
		two-word value means a local link id in one space and a building (or
		stable id) in the other. Convert before the same-width fast path.
		*/
		const srcSpace = pointerAddressSpaceOf(src);
		const dstSpace = pointerAddressSpaceOf(dst);
		if (srcSpace && dstSpace && srcSpace !== dstSpace
			&& (srcSpace === 'shared' || dstSpace === 'shared')) {
			return convertPointerAddressSpace(glob, this.get(), dst, srcSpace, dstSpace);
		}
		// Fast path: qualifiers (volatile / static / const) never change the
		// representation, so no instruction has to be emitted at all.
		if (widthOfType(src) === widthOfType(dst)
			&& !isFloatLike(glob, src) && !isFloatLike(glob, dst)
			&& !isContentLike(glob, src) && !isContentLike(glob, dst)
			&& !isBoolLike(glob, src) && !isBoolLike(glob, dst)) {
			return this.get();
		}
		const value = this.get();
		const target = glob.tmp(dst, widthOfType(dst) === 2 ? 'pointer' : null);

		/** @type {any} */
		let conversion = null;
		if (widthOfType(dst) === 2 && widthOfType(src) === 1) {
			conversion = valueToPointer(glob, value.name, target, dst);
		} else if (widthOfType(dst) === 1 && widthOfType(src) === 2) {
			conversion = pointerToValue(glob, value.name, target,
				value.blockIsBuilding === true);
		} else if (isIntegerLike(glob, dst) && isFloatLike(glob, src)) {
			conversion = InstructionBuilder.op('floor', target, value.name);
		} else if (isIntegerLike(glob, dst) && isContentLike(glob, src)) {
			/*
			The id of a `@name` is known at compile time, so write it out instead
			of asking the processor with `sensor x @name @id` -- one instruction
			less, and the value is right even when nothing is linked. Only when
			the id is unknown (declared as `null`) does the sensor stay.
			*/
			const knownId = knownContentIdOf(glob, value.name);
			conversion = knownId === null
				? InstructionBuilder.sensor(target, value.name, '@id')
				: InstructionBuilder.set(target, String(knownId));
		} else if (isSpecialLike(glob, dst) && isContentLike(glob, src)) {
			/*
			`item_t` & friends are stored in their integral form, so a content
			HANDLE has to become its id. Without this an explicit cast such as
			`(block_t)@router` kept the handle, and `(int)`/comparison on the
			result read a different representation from the one an implicit
			`block_t b = @router` produced.
			*/
			const knownId = knownContentIdOf(glob, value.name);
			conversion = knownId === null
				? InstructionBuilder.sensor(target, value.name, '@id')
				: InstructionBuilder.set(target, String(knownId));
		} else if (isContentLike(glob, dst) && (isIntegerLike(glob, src) || isSpecialLike(glob, src))) {
			/*
			A symbol that is already a content handle (an `@name` folded into a
			`block_t` by the optimizer, or one written through an explicit cast)
			needs no `lookup`: feeding it to `lookup` as an index would read
			`null`. Only an integral value is an id that has to be looked up.
			*/
			conversion = (typeof value.name === 'string' && value.name[0] === '@')
				? InstructionBuilder.set(target, value.name)
				: InstructionBuilder.lookup(category ?? contentTypeOf(src.name), target, value.name);
		} else if (isBoolLike(glob, dst)) {
			conversion = InstructionBuilder.op('notEqual', target, value.name, 0);
		} else if (isIntegerLike(glob, dst) && isBoolLike(glob, src)) {
			conversion = null;		// bool is already 0/1
		}

		if (!conversion) {
			// Nothing to do but a plain copy (this covers item_t <-> int, etc.)
			return value.storeTo(target, true);
		}
		const converted = valueClassOf(glob, dst).create(glob,
			[value.instructions, conversion], target, dst, true);
		/*
		An integer address converted to a SHARED pointer is walked with the
		shared helper, which leaves a building in the block half. Mark it so a
		later assignment does not `getlink` that building as if it were a
		numeric link id.
		*/
		if (converted instanceof PointerRet && widthOfType(dst) === 2
			&& widthOfType(src) === 1 && pointerAddressSpaceOf(dst) === 'shared') {
			converted.blockIsBuilding = true;
		}
		return converted;
	}

	/**
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	static wrap(other) {
		return new this(other.glob, other.instructions, other.instructionReturn, other.type, other.temporary);
	}
}

/* ------------------------------------------------------------------ *
 * Immediate values
 * ------------------------------------------------------------------ */

/**
 * A constant: numeric literal, `@copper`-like content constant, `null`, string...
 * It can be read (used as operand) but never written.
 */
export class ImmediateRet extends VariableRet {
	constructor(glob, value, type, builtin = false) {
		super(glob, [], `${value}`, type, false);
		this.setAttribute('disallowReplacement', true);
		if (builtin) this.setAttribute('builtinConstant', true);
	}

	get() {
		return this;
	}

	/** Constants never need materialization: they cannot be clobbered. */
	materialize() {
		return this;
	}

	set(other) {
		throw new InvalidCastException(other, this);
	}

	storeTo(target, temporary = true) {
		const name = nameOf(target);
		return valueClassOf(this.glob, this.type).create(this.glob,
			[InstructionBuilder.set(name, this.name)], name, this.type, temporary);
	}

	address() {
		throw new InfrastructureNotImplementedExpection('address of a constant');
	}
}

/* ------------------------------------------------------------------ *
 * Values living in a name (register / symbol)
 * ------------------------------------------------------------------ */

/**
 * A single-word value that lives in `name`. Reading it is free; writing it is
 * a `set` (or, when the source is temporary, a pure rename).
 */
export class BasicRet extends VariableRet {

	/**
	 * @param {VariableRet} other
	 * @returns {BasicRet}
	 */
	set(other) {
		const glob = this.glob;
		// References (values still living in memory) have to be read out first.
		if ((other instanceof MemoryRefRet) || (other instanceof MemPointerRet)) {
			return this.set(other.get());
		}
		if ((other instanceof BasicRet) || (other instanceof ImmediateRet)) {
			if (other.canRename) {
				// The source owns its storage: just redirect it to us, emitting nothing.
				return valueClassOf(glob, this.type).create(glob,
					[this.instructions, other.rename(this.instructionReturn).instructions],
					this.instructionReturn, this.type, this.temporary);
			}
			return valueClassOf(glob, this.type).create(glob,
				[this.instructions, other.instructions,
					InstructionBuilder.set(this.instructionReturn, other.instructionReturn)],
				this.instructionReturn, this.type, this.temporary);
		}
		if (other instanceof PointerRet) {
			// A pointer stored into a scalar slot: take its linear address.
			const converted = other.convertTo(glob.semantic.getTypeInfo('int'));
			if (converted === other) {
				throw new InvalidCastException(other, this);
			}
			return this.set(converted);
		}
		if (other instanceof StructRefRet) {
			return super.set(other);
		}
		return super.set(other);
	}

	address() {
		/*
		A variable that is only ever reached through name pointers never has to
		be moved into memory: `&x` is simply the NAME of x.
		*/
		if (this.isNameAddressable) {
			const glob = this.glob;
			const target = glob.tmp(pointerTypeOf(glob, this.type), 'pointer');
			return new NamePointerRet(glob,
				[this.instructions, NamePointerRet.pointAt(glob, target, this.name)],
				target, pointerTypeOf(glob, this.type), true, this.name);
		}
		throw new InfrastructureNotImplementedExpection(
			`${this.instructionReturn} has no address (use 'volatile', 'static' or '&')`);
	}

	/**
	 * Whether `&x` may be taken as the name of x.
	 *
	 * The name pointer analysis (`SemanticOptimizer.analyzeNamePointers`) marks
	 * every such variable `namePointersOnly`, and it is the only place allowed
	 * to: it is where the two ends of a `byname` request are put together, and
	 * where a program that asks for something impossible is refused. Asking
	 * again here -- as this used to, by asking the generator whether name
	 * pointers were on -- meant a `*byname` pointer and a plain one could reach
	 * opposite answers about the same variable.
	 *
	 * @returns {boolean}
	 */
	get isNameAddressable() {
		if (this.getAttribute('namePointersOnly') === true
			|| this.symbol?.namePointersOnly === true) return true;
		/*
		The pointer pass only marks variables it could see. A pointer that was
		optimised away (`int *p = &x;` where p is never used) leaves no trace,
		and a variable handed to `ulocate` / `ucontrol` is named by the
		instruction itself -- in both cases `&x` is still just the NAME of x.
		`SemanticAnalyzer.collectAddressUses` records which it is.
		*/
		const symbol = this.symbol;
		if (!symbol) return false;
		const generator = this.glob?.generator ?? null;
		const table = generator?.semantic?.addressUseTable ?? null;
		const uses = table?.get(symbol.getAssemblySymbol?.() ?? symbol.name) ?? null;
		if (!uses || uses.other !== 0 || uses.aggregate !== 0) return false;
		if (uses.builtin > 0 && uses.pointers.size === 0) return true;
		if (uses.pointers.size === 0) return false;
		/*
		Stored into a pointer: only a pointer that really holds a name can take
		one. The flag is the analysis's verdict, so no option is consulted here.
		*/
		const takers = [...uses.pointers].map(name => symbol.scope?.lookup?.(name)
			?? generator?.semantic?.globalScope?.lookup?.(name) ?? null);
		return takers.length > 0 && takers.every(p => p !== null && p.usesNamePointer === true);
	}
}

export class IntRet extends BasicRet {
	/**
	 * @param {VariableRet} other
	 * @returns {IntRet}
	 */
	set(other) {
		const glob = this.glob;
		if (other instanceof IntRet || other instanceof BoolRet) {
			return IntRet.wrap(super.set(other));
		}
		if (other instanceof FloatRet) {
			const result = super.set(other);
			return new IntRet(glob, [
				result.instructions,
				InstructionBuilder.op('floor', this.instructionReturn, this.instructionReturn)
			], this.instructionReturn, this.type, this.temporary);
		}
		if (other instanceof ContentRet) {
			const result = super.set(other);
			return new IntRet(glob, [
				result.instructions,
				InstructionBuilder.sensor(this.instructionReturn, this.instructionReturn, '@id')
			], this.instructionReturn, this.type, this.temporary);
		}
		if (other instanceof PointerRet) {
			const converted = other.convertTo(glob.semantic.getTypeInfo('int'));
			if (converted === other) throw new InvalidCastException(other, this);
			return this.set(converted);
		}
		return IntRet.wrap(super.set(other));
	}
}

export class BoolRet extends IntRet {
	/**
	 * @param {VariableRet} other
	 * @returns {BoolRet}
	 */
	set(other) {
		/*
		Normalise STRAIGHT into the destination: `op notEqual dst src 0`.

		The old form emitted `set dst src` followed by
		`op notEqual dst dst 0`, i.e. two instructions to store one bool.
		Anything that is not `bool` in the destination needs this conversion;
		a bool-typed source is already 0/1 (that is the invariant `bool`
		keeps), so it only has to be copied -- no extra instruction.
		*/
		if (!(other instanceof BoolRet)
			&& (other instanceof IntRet || other instanceof FloatRet
				|| other instanceof ContentRet || other instanceof ImmediateRet)) {
			const glob = this.glob;
			return new BoolRet(glob, [
				this.instructions,
				other.instructions,
				InstructionBuilder.op('notEqual', this.instructionReturn, other.instructionReturn, 0)
			], this.instructionReturn, this.type, this.temporary);
		}
		return BoolRet.wrap(super.set(other));
	}
}

export class FloatRet extends BasicRet {
	set(other) {
		return FloatRet.wrap(super.set(other));
	}
}

/** content_t -- game contents (@copper & friends). Never stored in memory. */
export class ContentRet extends BasicRet {
	set(other) {
		const glob = this.glob;
		if (other instanceof ContentRet || other instanceof ImmediateRet) {
			return ContentRet.wrap(super.set(other));
		}
		if (isIntegerLike(glob, other.type) || isSpecialLike(glob, other.type)) {
			const converted = other.convertTo(this.type, contentTypeOf(other.type?.name));
			return this.set(converted);
		}
		return ContentRet.wrap(super.set(other));
	}
}

/** device / unit_t-like handles. */
export class DeviceRet extends BasicRet {
	set(other) {
		return DeviceRet.wrap(super.set(other));
	}
}

export class NullRet extends BasicRet {
	set(other) {
		return NullRet.wrap(super.set(other));
	}
}

/* ------------------------------------------------------------------ *
 * Pointers
 * ------------------------------------------------------------------ */

/**
 * A pointer value: `name_block` is the memory block number, `name_pos` the offset.
 */
export class PointerRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string} name
	 * @param {TypeInfo?} type
	 * @param {boolean} [temporary=false]
	 * @param {string?} [buildingAlias=null] Statically known building for
	 *        `name_block`; when set, direct `read/write` needs no `getlink`.
	 * @param {boolean} [blockIsBuilding=false] `name_block` itself holds the
	 *        building rather than a numeric block id.
	 */
	constructor(glob, instructions, name, type, temporary = false,
		buildingAlias = null, blockIsBuilding = false) {
		super(glob, instructions, name, type, temporary);
		this.buildingAlias = buildingAlias;
		this.blockIsBuilding = blockIsBuilding;
		/*
		Whether this address points into shared memory. It matters when a
		value is copied TO/FROM this address: its own pointer representation
		says shared, but an aggregate member address is described by the
		aggregate's storage type instead.
		*/
		this.sharedAddress = isSharedPointerType(type) || isSharedStorageType(type);
	}

	get width() {
		return 2;
	}

	/**
	 * The block-half operand suitable for writing this pointer into memory.
	 *
	 * A numeric pointer already is that operand. A building-backed pointer is
	 * converted to the corresponding `bank_id` cell. Only fixed arrays that
	 * lie in a known memory block can carry a building; for them the id
	 * register exists.
	 *
	 * @returns {string}
	 */
	storageBlockName() {
		if (isSharedPointerType(this.type)) {
			if (this.blockIsBuilding && this.buildingAlias) {
				if (!isSharedMemoryBlock(this.glob, this.buildingAlias)) {
					throw new InfrastructureNotImplementedExpection(
						`a shared pointer cannot refer to the private memory block `
						+ `'${this.buildingAlias}'`);
				}
				const id = stableIdOfBlock(this.glob, this.buildingAlias);
				if (id > 0) return String(id);
			}
			throw new InfrastructureNotImplementedExpection(
				'a shared pointer needs a statically known building to serialize');
		}
		if (!this.blockIsBuilding) return `${this.name}_block`;
		if (!this.buildingAlias) {
			throw new InfrastructureNotImplementedExpection(
				'a building pointer without a serializable block id');
		}
		return `${this.buildingAlias}_id`;
	}

	/**
	 * Read what the pointer points at.
	 * @param {string|SymbolEntry} target Where to store the result.
	 * @returns {VariableRet}
	 */
	fetch(target) {
		const glob = this.glob;
		const name = nameOf(target);
		const inner = (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
		const width = (inner && inner.isPointerImpl()) ? 2 : 1;
		const blockForRead = this.blockIsBuilding
			? (this.buildingAlias ?? `${this.name}_block`)
			: (this.blockAlias ?? null);
		const targetShared = isSharedPointerType(this.type) || isSharedStorageType(this.type);
		const instructions = [this.instructions,
			readThrough(glob, this.name, name, width, this.isNear, blockForRead,
				targetShared, this.blockIsBuilding)];
		if (width >= 2) {
			return new RefPointerRet(glob, instructions, name, inner, this.temporary);
		}
		return valueClassOf(glob, inner).create(glob, instructions, name, inner, this.temporary);
	}

	/**
	 * Dereference into a fresh temporary symbol.
	 * @returns {VariableRet}
	 */
	deref() {
		const inner = (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
		return this.fetch(this.glob.tmp(inner, inner && inner.isPointerImpl() ? 'pointer' : null));
	}

	/**
	 * Write into the pointed-to slot.
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	pointedSet(other) {
		const glob = this.glob;
		const inner = (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
		const value = other.get().convertTo(inner ?? other.type);
		const valueBlock = (value instanceof PointerRet && value.blockIsBuilding)
			? value.storageBlockName() : null;
		const blockForWrite = this.blockIsBuilding
			? (this.buildingAlias ?? `${this.name}_block`)
			: (this.blockAlias ?? null);
		const targetShared = isSharedPointerType(this.type) || isSharedStorageType(this.type);
		return valueClassOf(glob, inner).create(glob,
			[this.instructions, value.instructions,
				writeThrough(glob, this.name, value.name, value.width, this.isNear,
					blockForWrite, valueBlock, targetShared, this.blockIsBuilding)],
			this.name, inner, false);
	}

	/** p + n / p - n */
	/**
	 * The register holding the memory block number.
	 *
	 * Stepping a pointer never changes which block it points into, so the
	 * result can keep reading the block from the pointer it came from and
	 * skip copying it.
	 *
	 * @returns {string}
	 */
	blockOperand() {
		return this.blockAlias ?? `${this.name}_block`;
	}

	offset(step, backward = false) {
		const glob = this.glob;
		const target = glob.tmp(this.type, 'pointer');
		/*
		`this.temporary` means the pointer itself lives in a scratch register
		that a nested call may overwrite; then the block has to be copied. A
		named pointer (a variable, an array base) is stable, so only the offset
		needs a copy.
		*/
		/*
		Both halves are copied: the pointer is stepped in place, and the block
		half cannot be borrowed from `this.name`, because that register is
		re-written when the same base is stepped again (or by a nested call),
		while the stepped copy is still being read through.
		*/
		const sharedAddress = pointerAddressSpaceOf(this.type) === 'shared'
			|| isSharedStorageType(this.type);
		/*
		A shared object that fits in one block is a static fast path: the
		building is known and the object cannot cross a boundary. A shared
		pointer read back from a slot, or one whose fixed array straddles
		blocks, has no alias and has to use the shared chain walker.
		*/
		if (sharedAddress && (this.isNear === true || this.buildingAlias != null)) {
			const block = this.buildingAlias ?? `${this.name}_block`;
			return new RefPointerRet(glob, [
				this.instructions,
				InstructionBuilder.set(`${target}_block`, block),
				InstructionBuilder.set(`${target}_pos`, `${this.name}_pos`),
				InstructionBuilder.op(backward ? 'sub' : 'add', `${target}_pos`,
					`${target}_pos`, step)
			], target, this.type, true, this.buildingAlias,
				this.buildingAlias != null || this.blockIsBuilding);
		}
		if (!sharedAddress && this.blockIsBuilding) {
			/*
			The whole object is known to live inside one block, so stepping
			within it is just an offset addition -- no block-chain walk and no
			`getlink`.
			*/
			const result = new RefPointerRet(glob, [
				this.instructions,
				InstructionBuilder.set(`${target}_block`, `${this.name}_block`),
				InstructionBuilder.set(`${target}_pos`, `${this.name}_pos`),
				InstructionBuilder.op('add', `${target}_pos`, `${target}_pos`, step)
			], target, this.type, true, this.buildingAlias, true);
			result.setAttribute('isNearPointer', true);
			return result;
		}
		const result = new RefPointerRet(glob, [
			this.instructions,
			InstructionBuilder.set(`${target}_block`, `${this.name}_block`),
			InstructionBuilder.set(`${target}_pos`, `${this.name}_pos`),
			pointerStep(glob, target, step, this.isNear, backward,
				sharedAddress, this.blockIsBuilding)
		], target, this.type, true,
			sharedAddress ? null : this.buildingAlias,
			sharedAddress ? true : this.blockIsBuilding);
		/*
		`near` is a property of WHERE this pointer points, so every stepped
		copy inherits it. Losing it here made a second offset on a near array
		or struct member walk the block chain again.
		*/
		if (!sharedAddress) result.setAttribute('isNearPointer', this.isNear === true);
		return result;
	}

	address() {
		/*
		A MEMORY array's block/offset pair IS the address of its first
		element, so `&a` is just the array's own pointer. A handle or remote
		array is a one-register cell and reaches its address as a name
		pointer through its own classes; a pointer VARIABLE's pair is the
		pointer's own storage, which a block/offset pointer cannot describe.
		*/
		/*
		An aggregate value IS its address here, even when its size is one
		word: a `struct {int x;}` still lives in memory and `&s` is its
		block/offset pair.
		*/
		if (this.type && ['array', 'struct', 'union'].includes(this.type.kind)) {
			return this;
		}
		throw new InfrastructureNotImplementedExpection('address of a pointer');
	}
}

/** The pointer itself is stored in `name_block` / `name_pos`. */
export class RefPointerRet extends PointerRet {
	/**
	 * @param {VariableRet} other
	 * @returns {RefPointerRet}
	 */
	set(other) {
		const glob = this.glob;
		let value = other.get();
		/*
		A struct/union delivered by reference is a POINTER to storage, not a
		pointer value. Assigning a struct to it must copy the struct contents
		into that storage; converting a struct value to a pointer type can
		never succeed and used to recurse until the stack overflowed.
		*/
		if (this.type && ['struct', 'union'].includes(this.type.kind)
			&& value?.type && ['struct', 'union'].includes(value.type.kind)) {
			const gen = glob.generator;
			if (!gen) {
				throw new InfrastructureNotImplementedExpection(
					'struct copy without generator');
			}
			const shared = isSharedStorageType(this.type) || this.sharedAddress === true;
			/*
			A static `buildingAlias` does NOT mean the block register holds a
			building: an escaping array keeps a numeric link id and only uses
			the alias for direct scalar access. `blockIsBuilding` is the flag
			that says the register itself is a building.
			*/
			const copy = gen.copyStructToPointer(this.name, value, this.type, value.type,
				shared, this.blockIsBuilding === true);
			return new StructRefRet(glob,
				[this.instructions, value.instructions, copy],
				this.name, this.type, true);
		}
		if (!(value instanceof PointerRet)) {
			// Storing a plain integer into a pointer: rebuild the pointer from the address.
			const converted = value.convertTo(this.type ?? glob.semantic.getTypeInfo('void*'));
			/*
			`convertTo` may return the same non-pointer value (e.g. a struct
			value for a struct type). Retrying `set` in that case would recurse
			forever; report the impossible conversion instead.
			*/
			if (converted instanceof PointerRet && converted !== value) {
				return this.set(converted);
			}
			throw new InfrastructureNotImplementedExpection(
				`cannot assign a value of type '${value.type?.toString?.() ?? 'unknown'}' to a pointer`);
		}
		/*
		A pointer variable is a VALUE, not a byte container: assigning a
		pointer from the other address space has to change the representation,
		not just copy `_block`/`_pos`. `convertTo` emits the getlink /
		building-to-id mapping.
		*/
		const targetSpace = pointerAddressSpaceOf(this.type);
		const valueSpace = pointerAddressSpaceOf(value.type);
		if (targetSpace && valueSpace && targetSpace !== valueSpace
			&& (targetSpace === 'shared' || valueSpace === 'shared')) {
			const converted = value.convertTo(this.type);
			if (converted instanceof PointerRet && converted !== value) {
				value = converted;
			} else {
				throw new InfrastructureNotImplementedExpection(
					`cannot assign a '${value.type?.toString?.() ?? 'unknown'}' pointer `
					+ `to '${this.type?.toString?.() ?? 'unknown'}'`);
			}
		}
		const sharedTarget = isSharedPointerType(this.type);
		/*
		`memsp` is single-block. A plain `T*` variable initialized from it must
		keep that property, or later stepping would walk the block chain. C has
		no syntax for "single-block" on the variable's type, so preserve the
		source value's near flag and remember it on the target symbol.
		*/
		const keepNear = value.isNear === true;
		if (keepNear) {
			const symbol = this.getAttribute('relevantSymbol');
			if (symbol) symbol.isNearPointer = true;
		}
		if (value.canRename && !sharedTarget) {
			const renamed = new RefPointerRet(glob, [
				this.instructions, value.rename(this.instructionReturn).instructions
			], this.instructionReturn, this.type, this.temporary);
			if (keepNear) renamed.setAttribute('isNearPointer', true);
			return renamed;
		}
		let blockValue = null, blockIsBuilding = false, alias = null;
		const preInstructions = [];
		if (sharedTarget) {
			alias = value.buildingAlias ?? null;
			if (!alias && typeof value.name === 'string'
				&& (value.name.endsWith('.__pointer') || value.name.endsWith('_block'))) {
				const suffix = value.name.endsWith('.__pointer') ? '.__pointer' : '_block';
				const base = value.name.slice(0, -suffix.length)
					.split(':').pop().replace(/^\./, '');
				const symbol = glob.semantic?.globalScope?.lookup?.(base)
					?? glob.generator?.currentScope?.lookup?.(base) ?? null;
				if (symbol) {
					alias = fixedArrayStorageAlias(glob, symbol)
						?? fixedStorageBuildingAlias(glob, symbol);
				}
			}
			/*
			A live-pair aggregate address (`X_block` / `X_pos`, not a
			`.__pointer` slot) carries the object itself. Keep its fixed
			building when the whole object fits; a straddling object has none
			and falls through to the run-time `getlink` below, which the shared
			walker needs to cross the boundary.
			*/
			const aggregateTarget = value.getAttribute?.('aggregateAddress') ?? null;
			if (!alias && aggregateTarget) {
				alias = fixedStorageBuildingAlias(glob, aggregateTarget);
			}
			if (alias && !isSharedMemoryBlock(glob, alias)) {
				throw new InfrastructureNotImplementedExpection(
					`a shared pointer cannot refer to the private memory block '${alias}'`);
			}
			blockIsBuilding = !!alias || value.blockIsBuilding;
			blockValue = alias ?? (value.blockIsBuilding ? `${value.name}_block` : null);
			if (!blockValue && isSharedPointerType(value.type)) {
				/*
				The value carries a NUMERIC local block id: an integer cast to
				`shared T*` (the typed walk starts at the shared chain), or the
				live pair of a shared aggregate that straddles two blocks (so it
				has no single static building). Resolve the id to this
				processor's building; the shared walker below then crosses
				block boundaries correctly, and serialization writes the stable
				id as usual.
				*/
				const building = glob.tmp(glob.semantic.getTypeInfo('void*'), 'pointer');
				preInstructions.push(InstructionBuilder.getlink(building, `${value.name}_block`));
				blockValue = building;
				blockIsBuilding = true;
			}
			if (!blockValue) {
				throw new InfrastructureNotImplementedExpection(
					'a shared pointer needs a statically known building');
			}
		} else {
			blockValue = value.storageBlockName();
		}
		const result = new RefPointerRet(glob, [
			this.instructions, value.instructions, ...preInstructions,
			InstructionBuilder.set(`${this.instructionReturn}_block`, blockValue),
			InstructionBuilder.set(`${this.instructionReturn}_pos`, `${value.name}_pos`)
		], this.instructionReturn, this.type, this.temporary,
			alias, blockIsBuilding);
		if (keepNear) result.setAttribute('isNearPointer', true);
		return result;
	}
}

/** The pointer value itself lives in memory: `name` is the *address of the pointer*. */
export class MemPointerRet extends PointerRet {

	/**
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string} pointerName Address of the pointer (${X}.__pointer style)
	 * @param {TypeInfo?} type
	 * @param {boolean} temporary
	 * @param {import('./mindcGeneratorBase.js').MemoryBlockInfo?} fixedLocation
	 * @param {SymbolEntry?} symbol
	 */
	constructor(glob, instructions, pointerName, type, temporary = false, fixedLocation = null, symbol = null) {
		super(glob, instructions, pointerName, type, temporary);
		this.fixedLocation = fixedLocation;
		this.symbol = symbol;
		/*
		Where the SLOT lives, which is independent of where the pointer
		points: a `shared T *shared slot` has a shared slot, while a local
		`shared T *p` keeps its two words in a private frame.
		*/
		this.slotIsShared = symbol?.isSharedStorage === true;
		this.setAttribute('isPointer', true);
		this.setAttribute('isPointerAccess', true);
		this.setAttribute('pointerAccess', true);
		this.setAttribute('disallowReplacement', true);
		if (symbol) {
			this.setAttribute('relevantSymbol', symbol);
			this.setAttribute('relevantSymbolRead', symbol);
			this.setAttribute('isSymbolic', true);
			this.setAttribute('isNearPointer', symbol.isNearPointer);
		}
	}

	/** @returns {MemPointerRet} */
	static create(glob, instructions, returner, type, temporary = false, symbol = null, fixedLocation = null) {
		return new this(glob, instructions, returner, type, temporary, fixedLocation, symbol);
	}

	/**
	 * Read the pointer out of memory.
	 * @returns {RefPointerRet}
	 */
	get() {
		const glob = this.glob;
		const target = glob.tmp(this.type, 'pointer');
		if (isSharedPointerType(this.type)) {
			const id = glob.tmp(glob.semantic.getTypeInfo('int'));
			const result = new RefPointerRet(glob,
				[this.instructions, referenceRead(glob, this, target, 2),
					InstructionBuilder.set(id.name ?? id, `${target}_block`),
					stableIdToBuilding(glob, id.name ?? id, `${target}_block`)],
				target, this.type, true, null, true);
			result.setAttribute('isNearPointer', this.isNear === true);
			return result;
		}
		const result = new RefPointerRet(glob,
			[this.instructions, referenceRead(glob, this, target, 2)], target, this.type, true);
		result.setAttribute('isNearPointer', this.isNear === true);
		return result;
	}

	/**
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	set(other) {
		const glob = this.glob;
		let value = other.get();
		if (!(value instanceof PointerRet)) {
			const converted = value.convertTo(this.type ?? glob.semantic.getTypeInfo('void*'));
			if (converted instanceof PointerRet && converted !== value) {
				return this.set(converted);
			}
			throw new InfrastructureNotImplementedExpection(
				`cannot assign a value of type '${value.type?.toString?.() ?? 'unknown'}' to a pointer`);
		}
		/*
		Writing to a pointer SLOT has to go through the same address-space
		conversion as writing to a pointer variable. Without this, an ordinary
		address assigned to a `shared T *shared` slot was serialized as-is: a
		private block became stable id 0, so the reader silently got `null`.
		`convertPointerAddressSpace` also rejects a private landing block.
		*/
		const targetSpace = pointerAddressSpaceOf(this.type);
		const valueSpace = pointerAddressSpaceOf(value.type);
		if (targetSpace && valueSpace && targetSpace !== valueSpace
			&& (targetSpace === 'shared' || valueSpace === 'shared')) {
			const converted = value.convertTo(this.type);
			if (converted instanceof PointerRet && converted !== value) {
				value = converted;
			} else {
				throw new InfrastructureNotImplementedExpection(
					`cannot assign a '${value.type?.toString?.() ?? 'unknown'}' pointer `
					+ `to '${this.type?.toString?.() ?? 'unknown'}'`);
			}
		}
		let valueBlock = null;
		const writeInstructions = [this.instructions, value.instructions];
		if (isSharedPointerType(this.type)) {
			let buildingOperand = value.buildingAlias
				?? (value.blockIsBuilding ? `${value.name}_block` : null);
			if (!buildingOperand && isSharedPointerType(value.type)) {
				/*
				An integer cast to `shared T*` carries a numeric local block id.
				Resolve it to this processor's building before serializing the
				stable id.
				*/
				const building = glob.tmp(glob.semantic.getTypeInfo('void*'), 'pointer');
				writeInstructions.push(
					InstructionBuilder.getlink(building, `${value.name}_block`));
				buildingOperand = building;
			}
			if (!buildingOperand) {
				throw new InfrastructureNotImplementedExpection(
					'a shared pointer needs a building-backed value to serialize');
			}
			/*
			A shared slot is read by another processor, so its landing block has
			to be shared as well. A private block has no stable id; writing 0
			instead made the reader resolve `null` without any diagnostic.
			`RefPointerRet.set` already checks this for pointer VARIABLES; a
			slot stored in memory never goes through it.
			*/
			if (value.buildingAlias && !isSharedMemoryBlock(glob, value.buildingAlias)) {
				throw new InfrastructureNotImplementedExpection(
					`a shared pointer cannot refer to the private memory block '${value.buildingAlias}'`);
			}
			if (value.buildingAlias) {
				const id = stableIdOfBlock(glob, value.buildingAlias);
				if (id > 0) valueBlock = String(id);
			}
			if (!valueBlock) {
				const idTarget = glob.tmp(glob.semantic.getTypeInfo('int'));
				const idName = idTarget.name ?? idTarget;
				writeInstructions.push(buildingToStableId(glob,
					buildingOperand, idName));
				valueBlock = idName;
			}
		} else {
			/*
			An ordinary pointer slot holds NUMBERS. A building-backed value
			(`&g[0]` on a fixed array) keeps the building itself in `_block`
			while it is a register, so it has to be serialized before it is
			written to memory -- exactly what `RefPointerRet.set` does for a
			pointer variable. Without this, the slot held the building object,
			which memory cannot store, and reading it back produced block 0
			(the first link, usually `message1`).
			*/
			valueBlock = value.storageBlockName();
		}
		const result = new RefPointerRet(glob,
			[...writeInstructions,
				referenceWrite(glob, this, value.name, 2, valueBlock)],
			this.name, this.type, false);
		if (value.isNear === true) {
			result.setAttribute('isNearPointer', true);
			if (this.symbol) this.symbol.isNearPointer = true;
		}
		return result;
	}

	fetch(target) {
		return this.get().fetch(target);
	}

	deref() {
		return this.get().deref();
	}

	offset(step, backward = false) {
		return this.get().offset(step, backward);
	}

	/** The address of the pointer is known: it is our own address. */
	address() {
		/*
		The type of an address is a POINTER to what we hold. `TypeInfo.pointerTo`
		is null for a struct or union, which would make the address look like a
		single word -- so build the pointer type explicitly.
		*/
		const kind = this.symbol?.myType?.()?.kind ?? null;
		const alias = (kind === 'struct' || kind === 'union')
			? fixedStorageBuildingAlias(this.glob, this.symbol) : null;
		const result = new RefPointerRet(this.glob, this.instructions, this.name,
			pointerTypeOf(this.glob, this.type), false, alias, !!alias);
		result.sharedAddress = this.slotIsShared === true;
		return result;
	}
}

export class VolatilePointerRet extends MemPointerRet {
}

/* ------------------------------------------------------------------ *
 * Values that live in memory (accessed through a pointer)
 * ------------------------------------------------------------------ */

/**
 * The value is stored in memory at the address described by pointer `name`
 * (`name_block` / `name_pos`). Reading emits a read; writing emits a write.
 *
 * `fixedLocation`, when set, is a compile-time known MemoryBlockInfo, which allows
 * direct `read/write block pos` without getlink.
 */
export class MemoryRefRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string} pointerName
	 * @param {TypeInfo?} type
	 * @param {boolean} temporary
	 * @param {import('./mindcGeneratorBase.js').MemoryBlockInfo?} fixedLocation
	 * @param {SymbolEntry?} symbol
	 */
	constructor(glob, instructions, pointerName, type, temporary = false, fixedLocation = null, symbol = null) {
		super(glob, instructions, pointerName, type, temporary);
		this.fixedLocation = fixedLocation;
		this.symbol = symbol;
		this.buildingAlias = null;
		this.blockIsBuilding = false;
		/* The address space of the VALUE's own cell(s), not the pointee. */
		this.slotIsShared = symbol?.isSharedStorage === true;
		this.setAttribute('isPointerAccess', true);
		this.setAttribute('pointerAccess', true);
		this.setAttribute('disallowReplacement', true);
		if (symbol) {
			this.setAttribute('relevantSymbol', symbol);
			this.setAttribute('relevantSymbolRead', symbol);
			this.setAttribute('isSymbolic', true);
			this.setAttribute('isNearPointer', symbol.isNearPointer);
			this.setAttribute('isRegStruct', symbol.isRegistryStruct());
		}
	}

	/** @returns {MemoryRefRet} */
	static create(glob, instructions, returner, type, temporary = false, symbol = null, fixedLocation = null) {
		return new this(glob, instructions, returner, type, temporary, fixedLocation, symbol);
	}

	/**
	 * Read the value out of memory.
	 * @returns {VariableRet}
	 */
	get() {
		const glob = this.glob;
		const width = this.width;
		/*
		A struct/union in memory IS its address: reading it must hand back
		that address, never the words stored there. `(*p).m` asks this Ret
		for the aggregate and then steps to a member; a `referenceRead` of
		two words first made the struct's leading members masquerade as a
		pointer, so the member was read from the wrong place.
		*/
		if (this.type && (this.type.kind === 'struct' || this.type.kind === 'union'
			|| (this.type.kind === 'array' && !isHandleArrayType(this.type)))) {
			if (this.fixedLocation) {
				// A compile-time constant address has to be materialized first.
				const target = glob.tmp(this.type, 'pointer');
				const result = new RefPointerRet(glob,
					[this.instructions,
						this.fixedLocation.getAssignmentInstruction(target)],
					target, this.type, true, null, false);
				result.setAttribute('isNearPointer', this.isNear === true);
				return result;
			}
			const result = new RefPointerRet(glob, this.instructions, this.name,
				this.type, this.temporary, this.buildingAlias ?? null,
				this.blockIsBuilding === true);
			result.setAttribute('isNearPointer', this.isNear === true);
			return result;
		}
		if (isSharedPointerType(this.type)) {
			/*
			The slot stores a portable stable id. Read the two cells first,
			then resolve the id against this processor's local table.
			*/
			const target = glob.tmp(this.type, 'pointer');
			const id = glob.tmp(glob.semantic.getTypeInfo('int'));
			const instructions = [
				this.instructions,
				referenceRead(glob, this, target, width),
				InstructionBuilder.set(id.name ?? id, `${target}_block`),
				stableIdToBuilding(glob, id.name ?? id, `${target}_block`)
			];
			return new RefPointerRet(glob, instructions, target, this.type, true,
				null, true);
		}
		const target = glob.tmp(this.type, width >= 2 ? 'pointer' : null);
		const instructions = [this.instructions, referenceRead(glob, this, target, width)];
		return valueClassOf(glob, this.type).create(glob, instructions, target, this.type, true);
	}

	/**
	 * Write into memory.
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	set(other) {
		const glob = this.glob;
		const value = other.get();
		/*
		A struct/union target reached through a pointer needs a content copy,
		not a single-word `referenceWrite` (and definitely not a conversion).
		*/
		if (this.type && ['struct', 'union'].includes(this.type.kind)
			&& value?.type && ['struct', 'union'].includes(value.type.kind)) {
			const gen = glob.generator;
			if (!gen) {
				throw new InfrastructureNotImplementedExpection(
					'struct copy without generator');
			}
			const shared = this.slotIsShared === true || isSharedStorageType(this.type);
			const copy = gen.copyStructToPointer(this.name, value, this.type, value.type,
				shared, this.blockIsBuilding === true);
			return new StructRefRet(glob,
				[this.instructions, value.instructions, copy],
				this.name, this.type, true);
		}
		const converted = value.convertTo(this.type ?? other.type);
		/*
		A shared pointer slot stores the program-level stable id, never this
		processor's local link index. `convertTo` may hand back the original
		non-shared pointer unchanged (same width), so decide from the TARGET
		type and serialize its building explicitly.
		*/
		let valueBlock = null;
		const conversionInstructions = [];
		if (isSharedPointerType(this.type)) {
			if (!(converted instanceof PointerRet) || !converted.blockIsBuilding) {
				throw new InfrastructureNotImplementedExpection(
					'a shared pointer needs a building-backed value to serialize');
			}
			if (converted.buildingAlias && !isSharedMemoryBlock(glob, converted.buildingAlias)) {
				throw new InfrastructureNotImplementedExpection(
					`a shared pointer cannot refer to the private memory block `
					+ `'${converted.buildingAlias}'`);
			}
			if (converted.buildingAlias) {
				const id = stableIdOfBlock(glob, converted.buildingAlias);
				if (id > 0) valueBlock = String(id);
			}
			if (!valueBlock) {
				const idTarget = glob.tmp(glob.semantic.getTypeInfo('int'));
				const idName = idTarget.name ?? idTarget;
				conversionInstructions.push(buildingToStableId(glob,
					converted.buildingAlias ?? `${converted.name}_block`, idName));
				valueBlock = idName;
			}
		} else if (converted instanceof PointerRet && converted.blockIsBuilding) {
			valueBlock = converted.storageBlockName();
		}
		const instructions = [this.instructions, converted.instructions,
			...conversionInstructions,
			referenceWrite(glob, this, converted.name, converted.width, valueBlock)];
		// The value of an assignment expression is the value that has been stored --
		// NOT our own name, which is the *address* of that value.
		return valueClassOf(glob, this.type).create(glob, instructions, converted.name, this.type, true);
	}

	/**
	 * The address of the value: exactly the pointer we hold.
	 * @returns {RefPointerRet}
	 */
	address() {
		if (this.fixedLocation) {
			// A compile-time constant address has to be materialized first.
			const target = this.glob.tmp(this.type, 'pointer');
			/*
			A shared scalar's address is a shared pointer. Carry the fixed block
			as a building, exactly like a fixed array or aggregate does;
			without this `&sharedInt` looked like a run-time address and could
			not be stored in a shared pointer.
			*/
			const sharedAddress = isSharedStorageType(this.type);
			const alias = sharedAddress
				? fixedStorageBuildingAlias(this.glob, this.symbol) : null;
			const result = new RefPointerRet(this.glob,
				[this.instructions, this.fixedLocation.getAssignmentInstruction(target)],
				target, this.type ? this.type.pointerTo : null, true,
				alias, !!alias);
			result.sharedAddress = sharedAddress || this.slotIsShared === true;
			return result;
		}
		const kind = this.symbol?.myType?.()?.kind ?? null;
		const alias = (kind === 'struct' || kind === 'union')
			? fixedStorageBuildingAlias(this.glob, this.symbol)
			: (this.buildingAlias ?? null);
		const result = new RefPointerRet(this.glob, this.instructions, this.name,
			this.type ? this.type.pointerTo : null, false, alias,
			this.blockIsBuilding || !!alias);
		result.sharedAddress = this.slotIsShared === true;
		return result;
	}

	/** Fetch the address as an integer. */
	addressValue() {
		const glob = this.glob;
		const target = glob.tmp(glob.semantic.getTypeInfo('int'));
		if (this.fixedLocation) {
			const ptr = glob.tmp(this.type, 'pointer');
			return new IntRet(glob, [this.instructions,
				this.fixedLocation.getAssignmentInstruction(ptr),
				pointerToValue(glob, ptr, target)], target, glob.semantic.getTypeInfo('int'), true);
		}
		return new IntRet(glob, [this.instructions, pointerToValue(glob, this.name, target,
			this.blockIsBuilding === true)],
			target, glob.semantic.getTypeInfo('int'), true);
	}
}

/* ------------------------------------------------------------------ *
 * Structs / unions
 * ------------------------------------------------------------------ */

/**
 * A struct or union. Depending on the type it is either a set of registers
 * (registry struct, one name per member) or a block of memory (pointer impl).
 * Both are handled by delegating copy to the generator, which already knows
 * how to memcpy / copy member-wise.
 */
export class StructRefRet extends VariableRet {

	constructor(glob, instructions, name, type, temporary = false, symbol = null) {
		super(glob, instructions, name, type, temporary);
		this.symbol = symbol;
		this.setAttribute('isStructRet', true);
		if (type && type.isTypeInfo) {
			this.setAttribute('isRegStruct', type.isRegStruct());
			this.setAttribute('isPointer', type.isPointerImpl());
			this.setAttribute('isPointerAccess', type.isPointerImpl());
		}
		if (symbol) {
			this.setAttribute('relevantSymbol', symbol);
			this.setAttribute('isSymbolic', true);
			this.setAttribute('isNearPointer', symbol.isNearPointer);
		}
	}

	/** @returns {StructRefRet} */
	static create(glob, instructions, returner, type, temporary = false, symbol = null) {
		return new this(glob, instructions, returner, type, temporary, symbol);
	}

	get() {
		return this;
	}

	/**
	 * Struct assignment: delegate to the generator's copy routine.
	 * @param {VariableRet} other
	 * @returns {StructRefRet}
	 */
	set(other) {
		const gen = this.glob.generator;
		if (!gen) throw new InfrastructureNotImplementedExpection('struct copy without generator');
		const source = other.get();
		/*
		A memory-backed struct value is an address pair. Its static type may
		still be a plain struct, so `copyStruct` cannot infer this from the type
		alone; pass the representation explicitly.
		*/
		const sourceByPointer = source instanceof PointerRet
			|| source.getAttribute?.('isPointerAccess') === true
			|| source.getAttribute?.('isPointer') === true;
		const copy = gen.copyStruct(this.instructionReturn, source.instructionReturn,
			this.type, source.type, sourceByPointer);
		return new StructRefRet(this.glob, [this.instructions, source.instructions, copy],
			this.instructionReturn, this.type, this.temporary, this.symbol);
	}

	address() {
		// The address of a struct is a pointer TO that struct, not the struct itself
		/*
		A fixed allocation has a statically known building when the whole object
		fits in one block. Carry it on the pointer value: the shared-pointer ABI
		needs the building, and a member step can then stay inside that block.
		*/
		const kind = this.type?.kind ?? null;
		const alias = (kind === 'struct' || kind === 'union')
			? fixedStorageBuildingAlias(this.glob, this.symbol) : null;
		const result = new RefPointerRet(this.glob, this.instructions, this.name,
			pointerTypeOf(this.glob, this.type), false, alias, !!alias);
		result.sharedAddress = isSharedStorageType(this.type)
			|| this.symbol?.isSharedStorage === true;
		/*
		Record that this is an OBJECT address. Its live pair is the object's
		own block/offset; a fixed building is used when the object fits, and
		the caller falls back to the run-time block id when it straddles.
		*/
		if (this.symbol && (kind === 'struct' || kind === 'union')) {
			result.setAttribute('aggregateAddress', this.symbol);
		}
		return result;
	}
}

/* ------------------------------------------------------------------ *
 * Registry structs -- one register per member
 * ------------------------------------------------------------------ */

/**
 * A struct (or union) whose members are **not** laid out in memory but kept in
 * ordinary registers, one variable per member (`X.member`).
 *
 * This is the "registry struct" (`SymbolEntry.isRegistryStruct()` /
 * `TypeInfo.isRegStruct()`) representation:
 *  - `get()` is a no-op: the struct is already a value, and passing it around
 *    means passing every member;
 *  - `set()` copies member by member (there is nothing to memcpy);
 *  - `member(name)` gives the member as an ordinary value, so `a.b = 1` and
 *    `x = a.b` compile to a single `set`.
 *
 * Such a struct can never be turned into a pointer -- there is no address.
 */
export class RegistryStructRet extends StructRefRet {

	constructor(glob, instructions, name, type, temporary = false, symbol = null) {
		super(glob, instructions, name, type, temporary, symbol);
		this.setAttribute('isRegStruct', true);
		this.setAttribute('isPointer', false);
		this.setAttribute('isPointerAccess', false);
	}

	/**
	 * Look up a member of this registry struct.
	 * @param {string} memberName
	 * @param {TypeInfo?} memberType
	 * @returns {VariableRet}
	 */
	member(memberName, memberType = null) {
		const glob = this.glob;
		const type = memberType ?? memberTypeOf(glob, this.type, memberName);
		const name = `${this.instructionReturn}.${memberName}`;
		/*
		A `byname` member is one register that holds a target NAME. A generic
		pointer value would try to read a block/pos pair that does not exist.
		*/
		let member;
		if (isHandleArrayType(type)) {
			/*
			A handle MEMBER is one register holding the packed handle, exactly
			like a declared handle variable. The register is `X.member`, so the
			view's get / set helpers come from the packed value and element
			access goes through `element(i)`.
			*/
			member = new ArrayHandleRet(glob, name, type, 0, this.instructions, false);
		} else if (isNamePointerType(type)) {
			member = new NamePointerRet(glob, this.instructions, name, type, false);
		} else {
			member = valueClassOf(glob, type).create(glob, this.instructions, name, type, false);
		}
		/*
		A `shared` pointer member keeps the BUILDING in `name_block`, not a
		link id. Marking that here is what makes `*s.p` read through the
		building directly instead of running the building through `getlink`.
		*/
		if (isSharedPointerType(type) && member instanceof PointerRet) {
			member.blockIsBuilding = true;
		}
		member.setAttribute('isFromRegStruct', true);
		member.setAttribute('isSymbolic', true);
		/*
		A member of a registry struct IS a register, so `&s.m` is simply its name
		-- which is exactly what a name pointer stores.
		*/
		if (glob.generator?.namePointerAllowed?.()) member.setAttribute('namePointersOnly', true);
		if (type && type.isTypeInfo) member.set_returns_type(type);
		return member;
	}

	/** The struct is a value already: reading it changes nothing. */
	get() {
		return this;
	}

	/**
	 * @param {VariableRet} other
	 * @returns {RegistryStructRet}
	 */
	set(other) {
		const gen = this.glob.generator;
		if (!gen) throw new InfrastructureNotImplementedExpection('struct copy without generator');
		const source = other.get();
		const sourceByPointer = source instanceof PointerRet
			|| source.getAttribute?.('isPointerAccess') === true
			|| source.getAttribute?.('isPointer') === true;
		const copy = gen.copyStruct(this.instructionReturn, source.instructionReturn, this.type, source.type,
			sourceByPointer);
		return new RegistryStructRet(this.glob, [this.instructions, source.instructions, copy],
			this.instructionReturn, this.type, this.temporary, this.symbol);
	}

	address() {
		/*
		A registry struct is a group of registers, not a piece of memory, so it
		has no address in the usual sense. But a name-based pointer does not
		need one: it can carry the NAME of every member, which is exactly what
		`read @this <name>` consumes. So `&st` is allowed whenever that
		representation is permitted for this struct.
		*/
		const gen = this.glob.generator;
		if (gen?.structNamePointerAllowed?.(this.type, this.symbol?.forcedNamePointer === true)) {
			const ret = new NameStructPointerRet(this.glob, this.instructions,
				`${this.instructionReturn}__ptr`, this.type, true);
			ret.sourceBase = this.instructionReturn;
			/*
			The value IS the set of names, all known at compile time: there is
			nothing to copy and nothing to produce. Saying so keeps `materialize`
			from trying to copy the packet as if it were an address pair (it has
			no `<name>_block` / `<name>_pos`).
			*/
			ret.setAttribute('isSymbolic', true);
			return ret;
		}
		throw new InfrastructureNotImplementedExpection(
			`cannot take the address of '${this.instructionReturn}': a struct held in registers has no address (declare it 'volatile' or 'register', or take the address of a member instead)`);
	}
}

/**
 * A bitfield member. The storage is one ordinary cell (register or memory);
 * reads mask/shift, writes clear the field and OR the new value back.
 */
export class BitfieldRet extends BasicRet {
	constructor(glob, storage, type, bitOffset, bitWidth, signed = false) {
		super(glob, storage.instructions, storage.instructionReturn, type, true);
		this.storage = storage;
		this.bitOffset = bitOffset;
		this.bitWidth = bitWidth;
		this.signed = signed === true;
		this.setAttribute('isBitfield', true);
	}

	get() {
		const glob = this.glob;
		const intType = glob.semantic.getTypeInfo('int');
		const target = glob.tmp(this.type ?? intType);
		const mask = Math.pow(2, this.bitWidth) - 1;
		const storage = this.storage.get();
		const result = new Instruction([
			storage.instructions,
			InstructionBuilder.op('shr', target, storage.instructionReturn, this.bitOffset),
			InstructionBuilder.op('and', target, target, mask)
		]);
		if (this.signed && this.bitWidth > 0) {
			const signBit = Math.pow(2, this.bitWidth - 1);
			const full = Math.pow(2, this.bitWidth);
			const negative = glob.tmp(intType);
			result.concat(InstructionBuilder.op('sub', negative, target, full));
			result.concat(InstructionBuilder.select(target, 'greaterThanEq',
				target, signBit, negative, target));
		}
		return new IntRet(glob, result, target, this.type ?? intType, true);
	}

	set(other) {
		const glob = this.glob;
		const intType = glob.semantic.getTypeInfo('int');
		const value = other.materialize();
		const storage = this.storage.get();
		const clear = glob.tmp(intType);
		const shifted = glob.tmp(intType);
		const packed = glob.tmp(intType);
		const mask = Math.pow(2, this.bitWidth) - 1;
		// All bits live in a 52-bit storage cell (see the layout code).
		const allBits = Math.pow(2, 52) - 1;
		const inField = mask * Math.pow(2, this.bitOffset);
		const clearMask = allBits - inField;
		/*
		A `bool` bitfield is one bit wide, so `and value 1` is NOT the C
		conversion: `2` would become 0, while `_Bool` conversion gives 1.
		`notEqual value 0` is exactly the normalisation, and it replaces the
		mask step, so it costs nothing extra.
		*/
		const fieldValue = this.type?.name === 'bool' && this.bitWidth === 1
			? InstructionBuilder.op('notEqual', shifted, value.instructionReturn, 0)
			: InstructionBuilder.op('and', shifted, value.instructionReturn, mask);
		return this.storage.set(new IntRet(glob, [
			storage.instructions,
			value.instructions,
			InstructionBuilder.op('and', clear, storage.instructionReturn, clearMask),
			fieldValue,
			InstructionBuilder.op('shl', shifted, shifted, this.bitOffset),
			InstructionBuilder.op('or', packed, clear, shifted)
		], packed, intType, true));
	}

	address() {
		throw new InfrastructureNotImplementedExpection(
			`cannot take the address of bitfield '${this.instructionReturn}'`);
	}
}

/**
 * The declared type of a struct member.
 * @param {Globals} glob
 * @param {TypeInfo?} structType
 * @param {string} memberName
 * @returns {TypeInfo?}
 */
export function memberTypeOf(glob, structType, memberName) {
	if (!structType || !structType.isTypeInfo) return null;
	const members = structType.members ?? [];
	for (const member of members) {
		if (member.name === memberName) {
			const inner = member.type ?? member.typeInfo ?? null;
			if (inner && inner.isTypeInfo) return inner;
			if (typeof inner === 'string') return glob.semantic.getTypeInfo(inner);
		}
	}
	return null;
}

/* ================================================================== *
 * Alternative representations
 *
 * Under `#pragma optimize(pointer)` (and version >= 150) a pointer does
 * not have to be a `X_block` / `X_pos` pair at all: it may store the
 * **name** of the register it points at, and reach it with
 *
 *      read  target @this <name>
 *      write value  @this <name>
 *
 * (`@this` is the processor itself, and `read` / `write` on it address
 * its own registers by name.)
 *
 * Arrays may be laid out in three further ways (see `selectArray
 * Implementation`), all of which avoid occupying memory:
 *   embedded.divided -- one register per element, picked with `select`;
 *   embedded.lookup  -- one register per element, named after a content
 *                       constant and found with `lookup` + `sensor @name`;
 *   encoded          -- a compile time constant table held in a string.
 * ================================================================== */

/* ------------------------------------------------------------------ *
 * Name pointers -- one register holding the target's NAME
 * ------------------------------------------------------------------ */

/**
 * A pointer that stores the *name* of the register it points at.
 *
 * Supported: taking the address of a register variable (`&x`), copying
 * another name pointer, dereferencing (`*p`, `*p = v`).
 *
 * NOT supported: pointer arithmetic (`p + 2`, `p[2]`) -- adding to a
 * name is meaningless -- and pointing at anything that is not a single
 * register (an array element, for instance).
 */
export class NamePointerRet extends PointerRet {

	constructor(glob, instructions, name, type, temporary = false, targetName = null) {
		super(glob, instructions, name, type, temporary);
		this.targetName = targetName;	// known at compile time, if at all
		this.setAttribute('isNamePointer', true);
	}

	/** The name itself is one word. */
	get width() {
		return 1;
	}

	/** The value is the address: nothing to read. */
	get() {
		return this;
	}

	address() {
		if (!this.getAttribute('isSymbolic')) return this;
		/*
		`&p` where p is itself a name pointer: the only thing one can do with
		that address is store it in another name pointer, and what it stores is
		the NAME of p.
		*/
		const glob = this.glob;
		const pointer = pointerTypeOf(glob, this.type);
		const target = glob.tmp(pointer, 'pointer');
		return new NamePointerRet(glob,
			[NamePointerRet.pointAt(glob, target, this.name)],
			target, pointer, true, this.name);
	}

	/** The type this pointer points at. */
	get pointee() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
	}

	/** The LValue reached through this pointer. */
	slot() {
		return new NameSlotRet(this.glob, this, this.pointee);
	}

	/**
	 * Materialize `&x`: store the name of `x` as a string.
	 * @param {Globals} glob
	 * @param {string} target Register receiving the name
	 * @param {string} assemblyName Name of the register being pointed at
	 * @returns {Instruction}
	 */
	static pointAt(glob, target, assemblyName) {
		return InstructionBuilder.set(target, `"${assemblyName}"`);
	}

	/**
	 * Read the pointed-to register.
	 * @param {string|SymbolEntry} target
	 * @returns {VariableRet}
	 */
	fetch(target) {
		const glob = this.glob;
		const inner = this.pointee;
		/*
		Only a single register can be named. A pointer counts as one here: when
		name pointers are in use, what `*pp` reads out of `p` is another NAME,
		so the result is a name pointer again (that is what makes `**pp` work).
		*/
		if (inner && widthOfType(inner) !== 1 && inner.kind !== 'pointer') {
			throw new InfrastructureNotImplementedExpection(
				'a name pointer cannot point at a value that is not a single register');
		}
		const name = nameOf(target);
		const source = this.targetName ? `"${this.targetName}"` : this.name;
		const instructions = [this.instructions, InstructionBuilder.read(name, '@this', source)];
		if (inner && inner.kind === 'pointer') {
			return new NamePointerRet(glob, instructions, name, inner, this.temporary, null);
		}
		/*
		A pointer to a HANDLE array (`int (*p)[]`) points at the one cell that
		holds the packed handle. What `*p` reads IS that packed handle, so it
		has to travel as an ArrayHandleRet: returning a plain reference made
		`(*p)[i]` step `p_block`/`p_pos` (never written) and `print(*p)` print
		the raw word. The cell name just read is the handle's base name.
		*/
		if (isHandleArrayType(inner)) {
			return new ArrayHandleRet(glob, name, inner, 0, instructions,
				this.handleSliceOffsetFlag());
		}
		return valueClassOf(glob, inner).create(glob, instructions, name, inner, this.temporary);
	}

	/**
	 * Whether the handle cell this pointer names carries a slice offset.
	 * The flag lives on the pointer variable (`int h[] = slice(...); int (*p)[] = &h;`)
	 * or, for a pointer value, on the ret itself when `&h` built it.
	 * @returns {boolean}
	 */
	handleSliceOffsetFlag() {
		if (this.getAttribute?.('handleHasSliceOffset') === true) return true;
		const symbol = this.getAttribute?.('relevantSymbol') ?? this.symbol ?? null;
		return symbol?.hasSliceOffset === true || symbol?.handleHasSliceOffset === true;
	}

	/**
	 * Write the pointed-to register.
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	pointedSet(other) {
		const glob = this.glob;
		const inner = this.pointee;
		if (inner && widthOfType(inner) !== 1 && inner.kind !== 'pointer') {
			throw new InfrastructureNotImplementedExpection(
				'a name pointer cannot point at a value that is not a single register');
		}
		const source = this.targetName ? `"${this.targetName}"` : this.name;
		/*
		`*p = src` for a pointer to a HANDLE cell rebinds the handle: the RHS
		must already be a packed handle (`ArrayHandleRet`), and the store is
		one `write` of its word into the named cell.
		*/
		if (isHandleArrayType(inner)) {
			if (!(other instanceof ArrayHandleRet)) {
				throw new InfrastructureNotImplementedExpection(
					'a handle pointer can only be bound to a packed handle');
			}
			return new ArrayHandleRet(glob, other.name, inner, other.length ?? 0,
				[this.instructions, other.instructions,
					InstructionBuilder.write(other.name, '@this', source)],
				other.hasOffset === true);
		}
		const value = other.get().convertTo(inner ?? other.type);
		return valueClassOf(glob, inner).create(glob,
			[this.instructions, value.instructions,
				InstructionBuilder.write(value.name, '@this', source)],
			value.name, inner, false);
	}

	deref() {
		const inner = (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
		return this.fetch(this.glob.tmp(inner));
	}

	/**
	 * @param {VariableRet} other
	 * @returns {NamePointerRet}
	 */
	set(other) {
		const glob = this.glob;
		/*
		Only a NAME can be stored here. A traditional pointer is a block and an
		offset -- `X.__pointer` is the address of a block, not a register name --
		and a value living in memory has to be read out before it is anything at
		all. Copying either into a name pointer compiled fine and produced a
		program that wrote to a register nothing had ever written, so refuse:
		the two representations have to be decided together, upstream.
		*/
		if ((other instanceof MemoryRefRet) || (other instanceof MemPointerRet)
			|| (other instanceof RefPointerRet) || (other instanceof VolatilePointerRet)) {
			throw new InfrastructureNotImplementedExpection(
				'a name pointer cannot be given the memory address ' + other.name
				+ ': the variable it names has to stay in a register for its name to exist'
				+ ' (use a pointer that keeps a real address, or ask for the name representation)');
		}
		const value = other.get();
		if (value instanceof MemoryRefRet) {
			throw new InfrastructureNotImplementedExpection(
				'a name pointer cannot be given the memory address ' + value.name
				+ ': the variable it names has to stay in a register for its name to exist'
				+ ' (use a pointer that keeps a real address, or ask for the name representation)');
		}
		if (value instanceof NamePointerRet) {
			return new NamePointerRet(glob, [this.instructions, value.instructions,
				InstructionBuilder.set(this.name, value.name)],
				this.name, this.type, this.temporary, value.targetName);
		}
		if (value instanceof ImmediateRet) {
			// `p = &x` written out as the plain name string
			return new NamePointerRet(glob, [this.instructions,
				InstructionBuilder.set(this.name, value.name)],
				this.name, this.type, this.temporary, null);
		}
		if (widthOfType(value.type) <= 1) {
			// Any other single register: it holds a name, so copy it
			return new NamePointerRet(glob, [this.instructions, value.instructions,
				InstructionBuilder.set(this.name, value.name)],
				this.name, this.type, this.temporary, null);
		}
		throw new InvalidCastException(other, this);
	}

	/** Not supported: adding to a name is meaningless. */
	offset(step, backward = false) {
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a name pointer (point it at an array instead)');
	}
}

/**
 * A `*byname` MEMBER of a struct that lives in memory: the name is read out of
 * the cell first (so the value is a working name pointer, exactly as a byname
 * member of a registry struct is), but STORING into the member must write the
 * name back into that very cell. A plain temp-backed name pointer would drop
 * the store -- the cell would never update, and the next read would fetch a
 * stale value.
 */
export class MemoryNamePointerRet extends NamePointerRet {
	/**
	 * @param {Globals} glob
	 * @param {MemoryRefRet} cell Reference to the member's memory cell
	 * @param {TypeInfo?} type
	 * @param {boolean} [temporary=false]
	 */
	constructor(glob, cell, type, temporary = false) {
		const read = cell.get();
		super(glob, read.instructions, read.instructionReturn, type, temporary, null);
		this.cell = cell;
	}

	/**
	 * @inheritdoc
	 */
	set(other) {
		const base = super.set(other);
		const glob = this.glob;
		// The temp now holds the new name: write it back into the member's cell.
		const write = this.cell.fixedLocation
			? glob.memory.outputStorageOf(this.cell.fixedLocation, base.name)
			: writeThrough(glob, this.cell.name, base.name, 1, this.cell.isNear,
				this.cell.blockAlias ?? null);
		return new NamePointerRet(glob, [base.instructions, write], base.name,
			this.type, this.temporary, null);
	}
}

/**
 * A pointer only ever carries a name when the optimisation has been
 * asked for, the target version supports `read @this`, and static
 * analysis decided that this particular pointer is eligible (see
 * `analyzeNamePointers` in mindcOptimizer.js).
 *
 * @param {any} symbol The pointer's SymbolEntry
 * @param {{targetVersion: number, pointerOptimize: boolean}} options
 * @returns {boolean}
 */
export function usesNamePointer(symbol, options = {}) {
	if (!symbol) return false;
	// `read @this <name>` is what makes it possible at all
	if ((options.targetVersion ?? 0) < 150) return false;
	/*
	`byname(&c)` asks for it explicitly, so it does not need the pragma --
	only the version. Automatic name pointers still need both.
	*/
	if (symbol.forcedNamePointer === true) return true;
	if (options.pointerOptimize !== true) return false;
	return symbol.usesNamePointer === true;
}

/**
 * The slot a name pointer points at: reading emits `read @this <name>`,
 * writing emits `write @this <name>`.
 */
export class NameSlotRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {NamePointerRet} pointer
	 * @param {TypeInfo?} type
	 */
	constructor(glob, pointer, type = null) {
		super(glob, pointer.instructions, pointer.name, type ?? pointer.pointee, pointer.temporary);
		this.pointer = pointer;
		this.setAttribute('isNameSlot', true);
	}

	get width() {
		return 1;
	}

	address() {
		return this.pointer;
	}

	get() {
		const read = this.pointer.fetch(this.glob.tmp(this.type));
		/*
		The cell of a `*byname` member holds a NAME. Reading it must stay a
		name pointer; letting the read become an integer makes `*member`
		treat the name as a block/offset pair and fetch garbage.
		*/
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(this.glob, read.instructions, read.name,
				this.type, true, null);
		}
		return read;
	}

	/**
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	set(other) {
		/*
		A member whose own type is a BYNAME pointer stores a NAME, not a
		block/offset pair. Converting the source to an integer address would
		write the number into the member and destroy the name representation.
		*/
		if (isNamePointerType(this.type)) {
			const glob = this.glob;
			const value = other.get();
			/*
			A compile-time name (`byname(&v)`) has to be written as the
			literal string `"g:.v"`. A name already held in a register is
			copied as that register's value.
			*/
			const operand = value instanceof NamePointerRet
				? (value.targetName ? `"${value.targetName}"` : value.name)
				: value.name;
			const source = this.pointer.targetName
				? `"${this.pointer.targetName}"` : this.pointer.name;
			return new NamePointerRet(glob, [
				this.pointer.instructions, value.instructions,
				InstructionBuilder.write(operand, '@this', source)
			], value.name, this.type, this.temporary);
		}
		if (isHandleArrayType(this.type)) {
			const glob = this.glob;
			/*
			Binding through a name (`p->data = arr`) packs the handle into a
			temporary and then writes that one word through the named cell.
			`pointedSet` wants the packed-word view; wrap a bare one-word value
			so both direct handles and the binder's temporary work.
			*/
			const value = other instanceof ArrayHandleRet
				? other
				: new ArrayHandleRet(glob, other.name, this.type, 0,
					other.instructions ?? [], false);
			return this.pointer.pointedSet(value);
		}
		return this.pointer.pointedSet(other);
	}
}

/**
 * Which representation a pointer symbol should get.
 *
 * @param {any} symbol
 * @param {{targetVersion: number, pointerOptimize: boolean}} options
 * @returns {'name' | 'memory'}
 */
export function pointerStyleOf(symbol, options = {}) {
	return usesNamePointer(symbol, options) ? 'name' : 'memory';
}

/* ------------------------------------------------------------------ *
 * Arrays -- subscript access, several possible layouts
 * ------------------------------------------------------------------ */

/**
 * Turn an index (a `VariableRet`, a number or a name) into an operand.
 *
 * @param {Globals} glob
 * @param {VariableRet | number | string} index
 * @returns {{instructions: any[], name: string, constant: boolean, value: number?}}
 */
function operandOf(glob, index) {
	if (index instanceof ImmediateRet) {
		const text = String(index.name ?? index.instructionReturn ?? '');
		const numeric = /^-?\d+$/.test(text) ? Number(text) : null;
		return { instructions: [], name: text, constant: numeric !== null, value: numeric };
	}
	if (index instanceof VariableRet) {
		const value = index.get();
		return { instructions: [value.instructions], name: value.name, constant: false, value: null };
	}
	const text = String(index);
	const numeric = /^-?\d+$/.test(text) ? Number(text) : null;
	return { instructions: [], name: text, constant: numeric !== null, value: numeric };
}

/**
 * Base class of the array representations.
 *
 * Every representation supports `element(i)`, which returns an LValue
 * (`get()` / `set()`); only the traditional layout can be converted
 * into a pointer, since the others have no address.
 */
export class ArrayRet extends VariableRet {

	constructor(glob, instructions, name, type, temporary = false, length = 0) {
		super(glob, instructions, name, type, temporary);
		this.length = length;
		this.setAttribute('isArrayRet', true);
	}

	get elementTypeInfo() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
	}

	get elementSize() {
		const element = this.elementTypeInfo;
		if (!element) return 1;
		/*
		A memory element's size is its cell count. `widthOfType` answers how
		many REGISTERS a VALUE takes (a memory struct is one pointer, a
		register struct may be one word), which is not the stride of an array.
		*/
		if (['struct', 'union', 'array'].includes(element.kind)) {
			return Number(element.size) || 1;
		}
		return widthOfType(element);
	}

	/**
	 * The LValue of `a[index]`.
	 * @param {VariableRet | number | string} index
	 * @returns {VariableRet}
	 */
	element(index) {
		throw new InfrastructureNotImplementedExpection(`subscript of ${this.constructor.name}`);
	}

	/** Arrays are never read as a whole. */
	get() {
		return this;
	}

	/** Whether this layout can be turned into a pointer. */
	get convertibleToPointer() {
		return false;
	}

	address() {
		throw new InfrastructureNotImplementedExpection(
			`${this.constructor.name} cannot be converted into a pointer`);
	}
}

/**
 * The ordinary layout: a contiguous block of memory reached through a
 * `X_block` / `X_pos` pointer. The only convertible one.
 */
export class TraditionalArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {PointerRet} pointer Address of the first element
	 * @param {TypeInfo?} type
	 * @param {number?} length
	 */
	constructor(glob, pointer, type = null, length = 0) {
		super(glob, pointer.instructions, pointer.name, type ?? pointer.type, pointer.temporary, length);
		this.pointer = pointer;
	}

	get convertibleToPointer() {
		return true;
	}

	address() {
		return this.pointer;
	}

	/** `a[i]` is the memory slot at `base + i * size`. */
	element(index) {
		const glob = this.glob;
		const operand = operandOf(glob, index);
		const size = this.elementSize;
		const base = this.pointer.get();
		let step = operand.name, extra = [];
		if (size > 1) {
			if (operand.constant) {
				step = operand.value * size;
			} else {
				const scaled = glob.tmp(null);
				extra = [InstructionBuilder.op('mul', scaled, operand.name, size)];
				step = scaled;
			}
		}
		const address = (step === 0) ? base : base.offset(step);
		const slot = new MemoryRefRet(glob, [operand.instructions, extra, address.instructions],
			address.name, this.elementTypeInfo, true);
		// Keep where the block half comes from, so the read needs no copy
		return slot;
	}
}

/** One element of a `DividedArrayRet`. */
class DividedSlotRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {DividedArrayRet} array
	 * @param {{instructions: any[], name: string, constant: boolean, value: number?}} operand
	 */
	constructor(glob, array, operand) {
		super(glob, operand.instructions, array.name, array.elementTypeInfo, false);
		this.array = array;
		this.operand = operand;
	}

	/**
	 * A constant index names one register outright: no code at all.
	 * Otherwise every element is tried in turn with `select`.
	 */
	get() {
		const glob = this.glob;
		const layout = registerElementLayoutOf(this.type);
		if (layout?.kind === 'struct') {
			if (!this.operand.constant) {
				if (this.array.useFlatStructHelper === true) {
					const handle = ensureArrayHandle(glob, this.array);
					if (handle) {
						return new ArrayHandleStructRef(glob, this.array,
							this.operand, this.type, [], this.type,
							flatStructLeafLayoutOf(this.type),
							{ get: handle.get, set: handle.set });
					}
				}
				return new DynamicStructRef(glob, this.instructions, this.array,
					this.operand, this.type);
			}
			const index = this.operand.value;
			if (index < 0 || index >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			return new RegistryStructRet(glob, this.instructions,
				this.array.elementName(index), this.type, false);
		}
		if (this.operand.constant) {
			const index = this.operand.value;
			if (index < 0 || index >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			if (isNamePointerType(this.type)) {
				return new NamePointerRet(glob, this.instructions,
					this.array.elementName(index), this.type, false);
			}
			return valueClassOf(glob, this.type).create(glob, this.instructions,
				this.array.elementName(index), this.type, false);
		}
		const helper = this.array.useAccessHelper
			? ensureArrayAccessHelper(glob, this.array, 'get') : null;
		if (helper) {
			const call = glob.funcReg.getFunctionCall(helper,
				new Map([['__arridx', this.operand.name]]), null);
			/*
			Copy out of `__arrret` into a real temporary. Handing `__arrret`
			itself to the caller loses the write: a shared result register is
			not something a value can own, and the assignment then emits
			nothing at all.
			*/
			const target = glob.tmp(this.type);
			const instructions = [
				this.instructions, call, InstructionBuilder.set(target, '__arrret')
			];
			if (isNamePointerType(this.type)) {
				return new NamePointerRet(glob, instructions, nameOf(target), this.type, true);
			}
			return valueClassOf(glob, this.type).create(glob,
				instructions, target, this.type, true);
		}
		const target = glob.tmp(this.type);
		const parts = [this.instructions,
			InstructionBuilder.set(target, this.array.elementName(0))];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(target, `equal ${this.operand.name} ${i}`,
				this.array.elementName(i), target));
		}
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, parts, nameOf(target), this.type, true);
		}
		return valueClassOf(glob, this.type).create(glob, parts, target, this.type, true);
	}

	/**
	 * Writing cannot be done with `select` (it picks a *value*, not a
	 * target), so the *name* of the element is selected and then used
	 * through `write @this <name>` -- exactly like a name pointer.
	 */
	set(other) {
		const glob = this.glob;
		const layout = registerElementLayoutOf(this.type);
		if (layout?.kind === 'struct') {
			if (!this.operand.constant) {
				if (this.array.useFlatStructHelper === true) {
					const handle = ensureArrayHandle(glob, this.array);
					if (handle) {
						const target = new ArrayHandleStructRef(glob, this.array,
							this.operand, this.type, [], this.type,
							flatStructLeafLayoutOf(this.type),
							{ get: handle.get, set: handle.set });
						return target.set(other);
					}
				}
				const target = new DynamicStructRef(glob, this.instructions, this.array,
					this.operand, this.type);
				return target.set(other);
			}
			const index = this.operand.value;
			if (index < 0 || index >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			const target = new RegistryStructRet(glob, this.instructions,
				this.array.elementName(index), this.type, false);
			return target.set(other);
		}
		const rawValue = other.get();
		const value = isNamePointerType(this.type)
			? rawValue : rawValue.convertTo(this.type ?? other.type);
		if (this.operand.constant) {
			const index = this.operand.value;
			if (index < 0 || index >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			const targetName = this.array.elementName(index);
			const instructions = [this.instructions, value.instructions,
				InstructionBuilder.set(targetName, value.name)];
			if (isNamePointerType(this.type)) {
				return new NamePointerRet(glob, instructions, value.name, this.type, false);
			}
			return valueClassOf(glob, this.type).create(glob,
				instructions, value.name, this.type, false);
		}
		const helper = this.array.useAccessHelper
			? ensureArrayAccessHelper(glob, this.array, 'set') : null;
		if (helper) {
			const call = glob.funcReg.getFunctionCall(helper,
				new Map([['__arridx', this.operand.name], ['__arrval', value.name]]), null);
			const instructions = [this.instructions, value.instructions, call];
			if (isNamePointerType(this.type)) {
				return new NamePointerRet(glob, instructions, value.name, this.type, false);
			}
			return valueClassOf(glob, this.type).create(glob,
				instructions, value.name, this.type, false);
		}
		const chosen = glob.tmp(null);
		const parts = [this.instructions, value.instructions,
			InstructionBuilder.set(chosen, `"${this.array.elementName(0)}"`)];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(chosen, `equal ${this.operand.name} ${i}`,
				`"${this.array.elementName(i)}"`, chosen));
		}
		parts.push(InstructionBuilder.write(value.name, '@this', chosen));
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, parts, value.name, this.type, false);
		}
		return valueClassOf(glob, this.type).create(glob, parts, value.name, this.type, false);
	}
}

/**
 * One member of a dynamically indexed registry-struct array element.
 *
 * A struct uses several member registers, so a dynamic subscript cannot be
 * represented by selecting one register. For reads we select the value for
 * each leaf member; for writes we select the NAME of each leaf register and
 * use `write @this`.
 */
class SelectedRegisterRet extends VariableRet {
	constructor(glob, instructions, array, operand, path, type) {
		super(glob, instructions, array.name, type, false);
		this.array = array;
		this.operand = operand;
		this.path = path;
	}

	elementName(index) {
		return `${this.array.elementName(index)}${this.path.map(part => `.${part}`).join('')}`;
	}

	get() {
		const glob = this.glob;
		const namePointer = isNamePointerType(this.type);
		if (this.operand.constant) {
			const name = this.elementName(this.operand.value);
			if (namePointer) {
				return new NamePointerRet(glob, this.instructions, name, this.type, false);
			}
			return valueClassOf(glob, this.type).create(glob, this.instructions,
				name, this.type, false);
		}
		const target = glob.tmp(this.type);
		const parts = [InstructionBuilder.set(target, this.elementName(0))];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(target,
				`equal ${this.operand.name} ${i}`, this.elementName(i), target));
		}
		if (namePointer) {
			return new NamePointerRet(glob, [this.instructions, parts],
				nameOf(target), this.type, true);
		}
		return valueClassOf(glob, this.type).create(glob,
			[this.instructions, parts], target, this.type, true);
	}

	set(other) {
		const glob = this.glob;
		const rawValue = other.get();
		const namePointer = isNamePointerType(this.type);
		// A name is not an address: converting it would ask for `_block`/`_pos`.
		const value = namePointer ? rawValue : rawValue.convertTo(this.type ?? other.type);
		if (this.operand.constant) {
			const instructions = [this.instructions, value.instructions,
				InstructionBuilder.set(this.elementName(this.operand.value), value.name)];
			if (namePointer) {
				return new NamePointerRet(glob, instructions, value.name, this.type, false);
			}
			return valueClassOf(glob, this.type).create(glob,
				instructions, value.name, this.type, false);
		}
		const chosen = glob.tmp(null);
		const parts = [this.instructions, value.instructions,
			InstructionBuilder.set(chosen, `"${this.elementName(0)}"`)];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(chosen,
				`equal ${this.operand.name} ${i}`, `"${this.elementName(i)}"`, chosen));
		}
		parts.push(InstructionBuilder.write(value.name, '@this', chosen));
		if (namePointer) {
			return new NamePointerRet(glob, parts, value.name, this.type, false);
		}
		return valueClassOf(glob, this.type).create(glob, parts, value.name, this.type, false);
	}
}

/**
 * A dynamically selected registry-struct array element. Reading it
 * materializes a temporary struct; writing it copies member by member into
 * the selected element's registers.
 */
class DynamicStructRef extends RegistryStructRet {
	constructor(glob, instructions, array, operand, type, path = []) {
		/*
		The value does NOT live in `array.name` yet: reading this element means
		materializing it first (`get()`), which is what builds the `select` chain
		and owns the resulting temporary. Claiming `temporary` here let a
		consumer "rename" the array's base name, which emits nothing -- or worse,
		renames the index computation.
		*/
		super(glob, instructions, array.name, type, false, null);
		this.array = array;
		this.operand = operand;
		this.path = path;
		this.setAttribute('isDynamicStruct', true);
	}

	member(memberName, memberType = null) {
		const type = memberType ?? memberTypeOf(this.glob, this.type, memberName);
		const path = [...this.path, memberName];
		if (type?.kind === 'struct') {
			return new DynamicStructRef(this.glob, this.instructions, this.array,
				this.operand, type, path);
		}
		return new SelectedRegisterRet(this.glob, this.instructions, this.array,
			this.operand, path, type);
	}

	get() {
		const glob = this.glob;
		const temp = glob.generator?.getTempSymbol?.(this.type) ?? glob.tmp(this.type);
		const base = temp.getAssemblySymbol();
		const result = new Instruction(this.instructions);
		const fill = (dynamic, targetBase) => {
			for (const member of (dynamic.type.members ?? [])
				// Visible bitfields live inside `__bitsN`; copying the storage
				// cell is both cheaper and the only representation that exists.
				.filter(m => m.isBitfield !== true)) {
				const child = dynamic.member(member.name, member.type);
				if (member.type?.kind === 'struct') {
					fill(child, `${targetBase}.${member.name}`);
					continue;
				}
				const value = child.get();
				result.concat(value);
				result.concat(InstructionBuilder.set(
					`${targetBase}.${member.name}`, value.instructionReturn ?? '0'));
			}
		};
		fill(this, base);
		return new RegistryStructRet(glob, result.instructions, base, this.type, true, temp);
	}

	set(other) {
		const glob = this.glob;
		const value = other.get();
		const result = new Instruction(this.instructions);
		const walk = (dynamic, source) => {
			for (const member of (dynamic.type.members ?? [])
				// Visible bitfields share `__bitsN`; copy the storage leaf once.
				.filter(m => m.isBitfield !== true)) {
				const target = dynamic.member(member.name, member.type);
				const sourceMember = source.member(member.name, member.type);
				if (member.type?.kind === 'struct') {
					walk(target, sourceMember);
					continue;
				}
				result.concat(target.set(sourceMember));
			}
		};
		walk(this, value);
		return new RegistryStructRet(glob, result.instructions, value.name,
			this.type, false);
	}
}

/**
 * `embedded.divided`: every element is a register of its own, and the
 * subscript picks which one.
 *
 * A constant subscript costs nothing at all; a variable one costs
 * `length - 1` `select` instructions -- which is why this is only chosen
 * for short arrays, or when no memory is left.
 */
export class DividedArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {string} baseName Elements are named `baseName_0`, ...
	 * @param {TypeInfo?} type
	 * @param {number} length
	 */
	constructor(glob, baseName, type, length) {
		super(glob, [], baseName, type, false, length);
	}

	elementName(index) {
		return `${this.name}_${index}`;
	}

	element(index) {
		return new DividedSlotRet(this.glob, this, operandOf(this.glob, index));
	}
}

/**
 * `embedded.lookup`: every element is a register named after a content
 * constant (`copper`, `water`, `@alpha`'s name, ...).
 *
 * The subscript is turned into the constant with `lookup`, its name is
 * read with `sensor @name`, and the register is then reached exactly
 * like a name pointer:
 *
 *      lookup item  T  i
 *      sensor       N  T @name
 *      read   target @this N
 *
 * This costs the same three instructions whatever the array is long,
 * but it only works for at most `list.length` elements.
 *
 * @see mindcBase.js -- objectList / liquidList / unitList / buildingList
 */
export class LookupArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {string} category item | liquid | unit | building
	 * @param {string[]} names The register names, one per element
	 * @param {TypeInfo?} type
	 */
	constructor(glob, category, names, type, deviceReg = null) {
		super(glob, [], `__lookup_${category}`, type, false, names.length);
		this.category = category;
		this.names = names;
		/*
		`deviceReg === null` means THIS processor (`read @this <name>`), which
		is the ordinary case. A remote array passes the other processor here:
		everything up to the name is the same on both sides, since the lookup
		table (item / liquid / unit / building) is a property of the game itself.
		*/
		this.deviceReg = deviceReg;
	}

	/** How many elements this category can address. */
	get capacity() {
		return this.names.length;
	}

	/**
	 * @param {VariableRet | number | string} index
	 * @returns {VariableRet}
	 */
	element(index) {
		const glob = this.glob;
		const operand = operandOf(glob, index);
		if (operand.constant) {
			const at = this.names[operand.value];
			if (at === undefined) throw new InfrastructureNotImplementedExpection('subscript out of range');
			/*
			A struct with exactly one storage leaf is packed into this register.
			The content name addresses the whole packed value; member access
			then applies bitfields to that register.
			*/
			if (packedStructLookupCompatible(this.elementTypeInfo)) {
				const intType = glob.semantic.getTypeInfo('int');
				const cell = this.deviceReg
					? new RemoteSlotRet(glob, this.deviceReg, `"${at}"`, intType)
					: new BasicRet(glob, [], at, intType, false);
				return new PackedStructRet(glob, [], cell, this.elementTypeInfo);
			}
			/*
			The name is known, so nothing has to be computed -- but if the
			element belongs to ANOTHER processor the name alone is not enough:
			it has to be read from there. Returning the bare name would read
			this processor's own register of the same name.
			*/
			if (this.deviceReg) {
				/*
				It has to be a SLOT, not the value read out of it: `ru[2] = 7`
				has to WRITE over there. Returning a read result here made the
				write land in a temporary and vanish.
				*/
				return new RemoteSlotRet(glob, this.deviceReg, `"${at}"`,
					this.elementTypeInfo);
			}
			return valueClassOf(glob, this.elementTypeInfo).create(glob, [],
				at, this.elementTypeInfo, false);
		}
		return new LookupSlotRet(glob, this, operand, this.elementTypeInfo, this.deviceReg);
	}
}

/** One element of a `LookupArrayRet`, addressed at run time. */
class LookupSlotRet extends VariableRet {

	constructor(glob, array, operand, type, deviceReg = null) {
		super(glob, operand.instructions, array.name, type, false);
		this.array = array;
		this.operand = operand;
		this.deviceReg = deviceReg ?? null;
		this.packed = packedStructLookupCompatible(type);
		if (this.packed) this.setAttribute('isPackedStructSlot', true);
	}

	/** The packing cell used by member/whole-struct operations. */
	packedRef() {
		const intType = this.glob.semantic.getTypeInfo('int');
		return new PackedStructRet(this.glob, [],
			new PackedCellRet(this.glob, [], this, intType), this.type);
	}

	/** Read the raw packed cell, without converting it to the struct type. */
	rawGet(type = null) {
		const glob = this.glob;
		const content = glob.tmp(glob.semantic.getTypeInfo('content_t'));
		const nameHolder = glob.tmp(null);
		const target = glob.tmp(type ?? glob.semantic.getTypeInfo('int'));
		return new BasicRet(glob, [
			this.instructions, this.resolve(glob, content, nameHolder),
			InstructionBuilder.read(nameOf(target), this.device, nameHolder)
		], nameOf(target), type ?? glob.semantic.getTypeInfo('int'), true);
	}

	/** Write the raw packed cell. */
	rawSet(value, type = null) {
		const glob = this.glob;
		const content = glob.tmp(glob.semantic.getTypeInfo('content_t'));
		const nameHolder = glob.tmp(null);
		return new BasicRet(glob, [
			this.instructions, value.instructions,
			this.resolve(glob, content, nameHolder),
			InstructionBuilder.write(value.name, this.device, nameHolder)
		], value.name, type ?? glob.semantic.getTypeInfo('int'), false);
	}

	/** Which processor holds the element: `@this`, or another one. */
	get device() {
		return this.deviceReg ?? '@this';
	}

	/**
	 * The register name of the element, in `target`.
	 * @param {Globals} glob
	 * @param {string} content Register receiving the looked-up constant
	 * @param {string} target Register receiving the name
	 * @returns {Instruction}
	 */
	resolve(glob, content, target) {
		return new Instruction([
			InstructionBuilder.lookup(this.array.category, content, this.operand.name),
			InstructionBuilder.sensor(target, content, '@name')
		]);
	}

	get() {
		const glob = this.glob;
		if (this.packed) return this.packedRef();
		const content = glob.tmp(glob.semantic.getTypeInfo('content_t'));
		const nameHolder = glob.tmp(null);
		const target = glob.tmp(this.type);
		return valueClassOf(glob, this.type).create(glob, [
			this.instructions, this.resolve(glob, content, nameHolder),
			InstructionBuilder.read(target, this.device, nameHolder)
		], target, this.type, true);
	}

	set(other) {
		const glob = this.glob;
		if (this.packed) return this.packedRef().set(other);
		const content = glob.tmp(glob.semantic.getTypeInfo('content_t'));
		const nameHolder = glob.tmp(null);
		const value = other.get().convertTo(this.type ?? other.type);
		return valueClassOf(glob, this.type).create(glob, [
			this.instructions, value.instructions, this.resolve(glob, content, nameHolder),
			InstructionBuilder.write(value.name, this.device, nameHolder)
		], value.name, this.type, false);
	}
}

/* ------------------------------------------------------------------ *
 * `encoded` -- a compile time constant table held in a string
 * ------------------------------------------------------------------ */

/**
 * The character codes that may appear in an encoded table.
 *
 * Everything from `\` (92) onwards is excluded -- and so is `"` (34) --
 * because those would need escaping inside a string literal.
 */
export const ENCODED_CODES = (() => {
	const codes = [];
	for (let code = 35; code <= 91; code++) codes.push(code);
	return codes;
})();

/**
 * `read target "<table>" i` yields the ASCII **code** of the i-th
 * character, so every digit comes back shifted by this amount.
 */
export const ENCODED_OFFSET = ENCODED_CODES[0];

/** How many distinct values one character can carry. */
export const ENCODED_RADIX = ENCODED_CODES.length;

/**
 * Turn digit values into the string that stores them.
 * @param {number[]} digits Every digit must be in `[0, ENCODED_RADIX)`.
 * @returns {string}
 */
export function encodeDigits(digits) {
	return digits.map(d => String.fromCharCode(ENCODED_CODES[d])).join('');
}

/**
 * Build the mapping `index -> value` of a constant array.
 *
 * A string is a read-only ROM: `read target "<table>" i` yields the
 * ASCII code of the i-th character, which is one instruction for the
 * whole lookup. Values that do not fit in a single character are split
 * into base-`ENCODED_RADIX` digits, one table per digit, and put back
 * together with Horner's rule (3 instructions per extra digit).
 *
 * The alternative -- a chain of `select` -- costs `n - 1` instructions,
 * so the cheaper of the two is returned.
 *
 * @param {number[]} values The constant contents, index by index
 * @returns {{tables: string[], radix: number, shift: number, digits: number,
 *            cost: number, kind: 'single' | 'digits' | 'chain'}}
 */
export function buildEncodedMapping(values, options = {}) {
	const radix = ENCODED_RADIX;
	/*
	When the program asked for `array("encoded", ...)` by name the string table
	is the whole point, so the `select` chain fallback is not allowed: the
	values must come out of a table even if a chain would be shorter.
	*/
	const forceTable = options.forceTable === true;
	const numbers = values.map(v => Number(v));
	if (numbers.some(v => !Number.isFinite(v))) {
		throw new InfrastructureNotImplementedExpection('encoded arrays must hold numbers');
	}
	const lowest = Math.min(...numbers);
	const shifts = (lowest < 0) ? [0, -lowest] : [0];
	let best = null;
	for (const shift of shifts) {
		const shifted = numbers.map(v => v + shift);
		if (shifted.some(v => v < 0)) continue;
		const highest = Math.max(...shifted);
		let digits = 1, span = radix;
		while (highest >= span) { digits++; span *= radix; }
		const tables = [];
		for (let k = 0; k < digits; k++) {
			const power = Math.pow(radix, k);
			tables.push(encodeDigits(shifted.map(v => Math.floor(v / power) % radix)));
		}
		/*
		Every character read comes back as `digit + ENCODED_OFFSET`, so all of
		them together add `OFFSET * (1 + R + ... + R^(K-1))` to the Horner sum.
		That whole quantity is a constant, so one `sub` at the end undoes it
		(together with the shift that made the values non-negative).
		*/
		let spanSum = 0;
		for (let k = 0; k < digits; k++) spanSum += Math.pow(radix, k);
		const correction = ENCODED_OFFSET * spanSum + shift;
		const cost = (digits === 1 ? 2 : 3 * digits - 1) - (correction !== 0 ? 0 : 1);
		if (!best || cost < best.cost) {
			best = { tables, radix, shift, digits, cost, correction, kind: digits === 1 ? 'single' : 'digits' };
		}
	}
	// The fallback: a plain chain of comparisons
	const chainCost = forceTable ? Infinity : Math.max(1, numbers.length - 1);
	if (!best || chainCost < best.cost) {
		best = { tables: [], radix, shift: 0, digits: 0, cost: chainCost, correction: 0, kind: 'chain' };
	}
	return best;
}

/**
 * A constant array held as one or more strings.
 *
 * Only reading makes sense -- the array is `const`, so `set()` refuses.
 */
export class EncodedArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {number[]} values
	 * @param {TypeInfo?} type
	 * @param {{tables: string[], radix: number, shift: number, digits: number,
	 *          cost: number, kind: string}?} mapping From `buildEncodedMapping`
	 */
	constructor(glob, values, type, mapping = null, forceTable = false) {
		super(glob, [], '__encoded', type, false, values.length);
		this.values = values;
		this.mapping = mapping ?? buildEncodedMapping(values, { forceTable });
	}

	/** @param {VariableRet | number | string} index */
	element(index) {
		const glob = this.glob;
		const operand = operandOf(glob, index);
		// A constant index is known at compile time: emit the value itself
		if (operand.constant) {
			const value = this.values[operand.value];
			if (value === undefined) throw new InfrastructureNotImplementedExpection('subscript out of range');
			return new ImmediateRet(glob, String(value), this.elementTypeInfo);
		}
		return new EncodedSlotRet(glob, this, operand, this.elementTypeInfo);
	}
}

/** One element of an `EncodedArrayRet`, addressed at run time. */
class EncodedSlotRet extends VariableRet {

	constructor(glob, array, operand, type) {
		super(glob, operand.instructions, array.name, type, false);
		this.array = array;
		this.operand = operand;
	}

	get() {
		const glob = this.glob;
		const mapping = this.array.mapping;
		const target = glob.tmp(this.type);
		const parts = [this.instructions];
		if (mapping.kind === 'chain') {
			const valueAt = i => {
				const v = this.array.values[i];
				return (v === undefined || v === null || !Number.isFinite(Number(v))) ? 0 : Number(v);
			};
			parts.push(InstructionBuilder.set(target, String(valueAt(0))));
			for (let i = 1; i < this.array.values.length; i++) {
				parts.push(InstructionBuilder.selectx(target,
					`equal ${this.operand.name} ${i}`, String(valueAt(i)), target));
			}
			return valueClassOf(glob, this.type).create(glob, parts, target, this.type, true);
		}
		// Horner: start with the highest digit, then shift and add
		parts.push(InstructionBuilder.read(target, `"${mapping.tables[mapping.digits - 1]}"`,
			this.operand.name));
		for (let k = mapping.digits - 2; k >= 0; k--) {
			const digit = glob.tmp(null);
			parts.push(InstructionBuilder.read(digit, `"${mapping.tables[k]}"`, this.operand.name));
			parts.push(InstructionBuilder.op('mul', target, target, mapping.radix));
			parts.push(InstructionBuilder.op('add', target, target, digit));
		}
		if (mapping.correction !== 0) {
			parts.push(InstructionBuilder.op('sub', target, target, mapping.correction));
		}
		return valueClassOf(glob, this.type).create(glob, parts, target, this.type, true);
	}

	set(other) {
		throw new InfrastructureNotImplementedExpection(
			'an encoded array is constant and cannot be written to');
	}
}

/**
 * Detect an integer constant array generated by a degree-0/1/2 polynomial.
 *
 * The three shapes are:
 *   - constant            `c`
 *   - arithmetic          `base + i * step`
 *   - quadratic           `base + i * linear + q * i * i`
 *
 * The second difference must be even so `q = second / 2` is exact. (For an
 * odd second difference the closed form needs a division by two; that is left
 * to the packed/encoded layouts rather than emitting an inexact float divide.)
 *
 * @param {number[]} values
 * @returns {{kind: 'linear', base: number, step: number, cost: number}
 *          | {kind: 'quadratic', base: number, linear: number, quadratic: number, cost: number}
 *          | null}
 */
export function polynomialArrayFormula(values) {
	if (!Array.isArray(values) || values.length === 0) return null;
	const numbers = values.map(Number);
	if (numbers.some(value => !Number.isInteger(value))) return null;
	const base = numbers[0];
	if (numbers.length === 1) {
		return { kind: 'linear', base, step: 0, cost: 1 };
	}
	const first = numbers[1] - base;
	if (!Number.isInteger(first)) return null;
	if (numbers.length === 2) {
		const cost = first === 0 ? 1 : (base === 0 || first === 1 ? 1 : 2);
		return { kind: 'linear', base, step: first, cost };
	}
	const second = (numbers[2] - numbers[1]) - first;
	if (!Number.isInteger(second) || (second % 2) !== 0) return null;
	if (second === 0) {
		for (let i = 0; i < numbers.length; i++) {
			if (numbers[i] !== base + i * first) return null;
		}
		const cost = first === 0 ? 1 : (base === 0 || first === 1 ? 1 : 2);
		return { kind: 'linear', base, step: first, cost };
	}
	const q = second / 2;
	const linear = first - q;
	for (let i = 0; i < numbers.length; i++) {
		if (numbers[i] !== base + i * linear + q * i * i) return null;
	}
	let cost = 1;							// `op mul t i i`
	if (q !== 1) cost++;					// multiply by q
	if (linear !== 0) cost += (Math.abs(linear) === 1 ? 1 : 2);
	if (base !== 0) cost++;
	return { kind: 'quadratic', base, linear, quadratic: q, cost };
}

/**
 * Backwards-compatible name for the linear subset.
 * @param {number[]} values
 * @returns {{base: number, step: number}?}
 */
export function linearArrayFormula(values) {
	const formula = polynomialArrayFormula(values);
	return formula?.kind === 'linear' ? { base: formula.base, step: formula.step } : null;
}

/**
 * Pack an integer constant array into one safe-integer mask.
 *
 * Every value is stored as `value - min` in `bits` bits; `n * bits <= 53`
 * keeps the packed number exact in a double. The read is a shift, an AND and
 * (when the minimum is not zero) one add.
 *
 * @param {number[]} values
 * @returns {{packed: number, bits: number, mask: number, min: number, cost: number}?}
 */
export function packedArrayConstant(values) {
	if (!Array.isArray(values) || values.length === 0) return null;
	const numbers = values.map(Number);
	if (numbers.some(value => !Number.isInteger(value))) return null;
	const min = Math.min(...numbers);
	const max = Math.max(...numbers);
	const span = max - min + 1;
	if (span <= 1) return null;
	const bits = Math.ceil(Math.log2(span));
	if (!Number.isInteger(bits) || bits <= 0 || numbers.length * bits > 53) return null;
	let packed = 0;
	for (let i = 0; i < numbers.length; i++) {
		packed += (numbers[i] - min) * Math.pow(2, i * bits);
	}
	if (!Number.isSafeInteger(packed)) return null;
	const mask = Math.pow(2, bits) - 1;
	const cost = (bits === 1 ? 2 : 3) + (min !== 0 ? 1 : 0);
	return { packed, bits, mask, min, cost };
}

/**
 * The cheapest non-table representation for a compiler-chosen constant array.
 * An explicit `array("encoded", ...)` never reaches this function.
 *
 * @param {number[]} values
 * @returns {{kind: 'formula', cost: number, formula: any}
 *          | {kind: 'packed', cost: number, packed: any}
 *          | null}
 */
export function compactConstantArrayPlan(values) {
	const formula = polynomialArrayFormula(values);
	const packed = packedArrayConstant(values);
	let encodedCost = Infinity;
	try {
		encodedCost = buildEncodedMapping(values).cost;
	} catch {
		// Not a numeric array: leave it to the normal encoded error path.
	}
	if (formula && formula.cost <= encodedCost) {
		return { kind: 'formula', cost: formula.cost, formula };
	}
	if (packed && packed.cost < encodedCost) {
		return { kind: 'packed', cost: packed.cost, packed };
	}
	return null;
}

/**
 * A constant array held as a degree-0/1/2 formula.
 */
export class FormulaArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {number[]} values
	 * @param {TypeInfo?} type
	 * @param {{kind: string, base: number, step?: number, linear?: number, quadratic?: number}} formula
	 */
	constructor(glob, values, type, formula) {
		super(glob, [], '__formula', type, false, values.length);
		this.values = values;
		this.formula = formula;
	}

	/** @param {VariableRet | number | string} index */
	element(index) {
		const glob = this.glob;
		const operand = operandOf(glob, index);
		if (operand.constant) {
			const value = this.values[operand.value];
			if (value === undefined) throw new InfrastructureNotImplementedExpection('subscript out of range');
			return new ImmediateRet(glob, String(value), this.elementTypeInfo);
		}
		return new FormulaSlotRet(glob, this, operand, this.elementTypeInfo);
	}
}

/** One element of a `FormulaArrayRet`, computed from the index. */
class FormulaSlotRet extends VariableRet {

	constructor(glob, array, operand, type) {
		super(glob, operand.instructions, array.name, type, false);
		this.array = array;
		this.operand = operand;
	}

	get() {
		const glob = this.glob;
		const formula = this.array.formula;
		const target = glob.tmp(this.type);
		const parts = [this.instructions];
		if (formula.kind === 'quadratic') {
			const q = formula.quadratic;
			const linear = formula.linear;
			if (q === 1) {
				parts.push(InstructionBuilder.op('mul', target, this.operand.name, this.operand.name));
			} else {
				parts.push(InstructionBuilder.op('mul', target, this.operand.name, this.operand.name));
				parts.push(InstructionBuilder.op('mul', target, target, String(q)));
			}
			if (linear === 1) {
				parts.push(InstructionBuilder.op('add', target, target, this.operand.name));
			} else if (linear === -1) {
				parts.push(InstructionBuilder.op('sub', target, target, this.operand.name));
			} else if (linear !== 0) {
				const scaled = glob.tmp(null);
				parts.push(InstructionBuilder.op('mul', scaled, this.operand.name, String(linear)));
				parts.push(InstructionBuilder.op('add', target, target, scaled));
			}
			if (formula.base !== 0) {
				parts.push(InstructionBuilder.op('add', target, target, String(formula.base)));
			}
		} else {
			const { base, step } = formula;
			if (step === 0) {
				parts.push(InstructionBuilder.set(target, String(base)));
			} else if (step === 1) {
				parts.push(InstructionBuilder.op('add', target, this.operand.name, String(base)));
			} else if (base === 0) {
				parts.push(InstructionBuilder.op('mul', target, this.operand.name, String(step)));
			} else {
				const scaled = glob.tmp(null);
				parts.push(InstructionBuilder.op('mul', scaled, this.operand.name, String(step)));
				parts.push(InstructionBuilder.op('add', target, scaled, String(base)));
			}
		}
		return valueClassOf(glob, this.type).create(glob, parts, target, this.type, true);
	}

	set(other) {
		throw new InfrastructureNotImplementedExpection(
			'a formula array is constant and cannot be written to');
	}
}

/**
 * A constant integer array packed into one 53-bit number.
 */
export class PackedArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {number[]} values
	 * @param {TypeInfo?} type
	 * @param {{packed: number, bits: number, mask: number, min: number}} packed
	 */
	constructor(glob, values, type, packed) {
		super(glob, [], '__packed', type, false, values.length);
		this.values = values;
		this.packed = packed;
	}

	/** @param {VariableRet | number | string} index */
	element(index) {
		const glob = this.glob;
		const operand = operandOf(glob, index);
		if (operand.constant) {
			const value = this.values[operand.value];
			if (value === undefined) throw new InfrastructureNotImplementedExpection('subscript out of range');
			return new ImmediateRet(glob, String(value), this.elementTypeInfo);
		}
		return new PackedSlotRet(glob, this, operand, this.elementTypeInfo);
	}
}

/** One element of a `PackedArrayRet`, extracted from the bit mask. */
class PackedSlotRet extends VariableRet {

	constructor(glob, array, operand, type) {
		super(glob, operand.instructions, array.name, type, false);
		this.array = array;
		this.operand = operand;
	}

	get() {
		const glob = this.glob;
		const { packed, bits, mask, min } = this.array.packed;
		const target = glob.tmp(this.type);
		const parts = [this.instructions];
		let shift = this.operand.name;
		if (bits !== 1) {
			const amount = glob.tmp(null);
			parts.push(InstructionBuilder.op('mul', amount, this.operand.name, String(bits)));
			shift = amount;
		}
		parts.push(InstructionBuilder.op('shr', target, String(packed), shift));
		parts.push(InstructionBuilder.op('and', target, target, String(mask)));
		if (min !== 0) {
			parts.push(InstructionBuilder.op('add', target, target, String(min)));
		}
		return valueClassOf(glob, this.type).create(glob, parts, target, this.type, true);
	}

	set(other) {
		throw new InfrastructureNotImplementedExpection(
			'a packed constant array cannot be written to');
	}
}

/* ------------------------------------------------------------------ *
 * Choosing a representation
 * ------------------------------------------------------------------ */

/**
 * Rough instruction cost of one subscript access for each layout.
 *
 * The numbers are per-access estimates used only to *compare* layouts;
 * the traditional layout additionally needs `length * size` memory
 * cells. `encoded` and `lookup` need v150 (they read their elements out of
 * a string / content table); a divided register layout works on any target.
 */
export function accessCostOf(kind, length, digits = 1) {
	switch (kind) {
		/*
		The traditional layout is not one instruction: a dynamic subscript
		copies the block/offset pair, calls the pointer walker and then reads
		or writes through memory. Seven is the measured steady-state cost of
		one such access, after the fixed block/offset setup is paid.
		*/
		case 'traditional': return 7;
		// `set` plus one `select` per remaining element
		case 'embedded.divided': return Math.max(2, length + 2);
		case 'embedded.lookup': return 3;			// lookup + sensor + read/write
		case 'encoded': return digits <= 1 ? 2 : 3 * digits - 1;
		default: return 4;
	}
}

/**
 * Cost of an access whose subscript is a compile-time constant.
 *
 * A constant subscript does not need the pointer walker, but the traditional
 * layout still has to form an address and read/write a memory cell. The
 * register layouts address the element directly, so they are much cheaper --
 * which is why a program that writes every element of a small array at boot
 * is better off with `embedded_divided`.
 *
 * @param {string} kind
 * @returns {number}
 */
export function constantAccessCostOf(kind) {
	switch (kind) {
		case 'traditional': return 6;
		case 'embedded.divided': return 2;
		case 'embedded.lookup': return 2;
		case 'encoded': return 2;
		default: return 2;
	}
}

/**
 * Fixed cost of making one array usable in a layout.
 *
 * `traditional` pays for its block/offset pair and for every element written
 * to memory. `embedded.divided` pays one `set` per initialized element.
 * `lookup` and `encoded` are selected by the subscript itself, so they have
 * no per-array setup of their own.
 *
 * @param {string} kind
 * @param {number} initialized How many elements the initializer writes
 * @returns {number}
 */
export function setupCostOf(kind, initialized = 0) {
	const writes = Math.max(0, Number(initialized) || 0);
	switch (kind) {
		case 'traditional': return 1 + writes;
		case 'embedded.divided': return writes;
		default: return 0;
	}
}

/**
 * Pick the layout of an array.
 *
 * The rules, in order:
 *  1. an explicitly requested layout (`array("...")`) always wins;
 *  2. otherwise memory is used while there is enough of it -- that is
 *     the layout with the cheapest access;
 *  3. when memory runs out, the layouts that need none are considered,
 *     and the one with the fewest instructions is taken. If even that
 *     does not fit the remaining instruction budget, the traditional
 *     layout is used anyway: running out of instructions is worse than
 *     running out of memory.
 *
 * @param {object} info
 * @param {number} info.length Number of elements
 * @param {number} [info.size] Words per element
 * @param {boolean} [info.isConst]
 * @param {number[]} [info.values] Contents, for constant arrays
 * @param {number} [info.availableMemory] Free memory cells
 * @param {number} [info.instructionBudget] Instructions still available
 * @param {number} [info.targetVersion]
 * @param {string?} [info.requested] Layout asked for by `array(...)`
 * @param {string[]?} [info.lookupNames] Names for the `lookup` layout
 * @returns {{type: string, implement: string?, reason: string}}
 */
/**
 * Build (once) a helper function that reads or writes one element of an
 * "embedded" array, and return the name to call it by.
 *
 * Why: `embedded.divided` picks an element with a `select` per element, and
 * that chain was emitted AT EVERY ACCESS. With `n` elements and `m` accesses
 * that is `m * n` instructions, so the array is effectively duplicated into
 * every call site -- which is the opposite of what "embedded" means (embedded
 * in the PROCESSOR, not in every use).
 *
 * With a helper each access costs a fixed handful of instructions and the
 * chain exists once:
 *
 *     set __arridx <i>
 *     op add __stackpos @counter 1
 *     set @counter _arrget_NAME
 *     set __stackpos __internal_stackpos
 *
 * @param {Globals} glob
 * @param {ArrayRet} array
 * @param {'get'|'set'} kind
 * @returns {string?} the function name, or null when there is no register to
 *          put it in
 */
export function ensureArrayAccessHelper(glob, array, kind) {
	const reg = glob?.funcReg;
	if (!reg) return null;
	const key = `__arr${kind}_${String(array.name).replace(/[^A-Za-z0-9_]/g, '_')}`;
	if (reg.functionCollection.has(key)) return key;
	const length = array.length;
	const names = [];
	for (let i = 0; i < length; i++) names.push(array.elementName(i));
	const objective = glob.generator?.compiler?.extraConfig
		?.getAttribute?.('optimizeOption')?.arrayHelperMode ?? 'balanced';
	const plan = chooseCellHelperPlan({
		kind, length, width: 1, dynamic: false, objective,
		instructionBudget: glob.generator?.instructionBudget?.() ?? null
	});
	const body = buildCellHelperBody({
		kind, names, width: 1,
		variant: plan.variant, dispatch: plan.dispatch
	});
	reg.addFunction(key, body, null, [], true, false, true, true);
	return key;
}

/**
 * Build (once) a helper that turns a BUILDING into the NUMBER a pointer needs.
 *
 * A pointer is `X_block` / `X_pos`, and `_block` has to be a number: pointers
 * are stored in memory (that is how the block chain works) and memory only
 * holds numbers. `memsp_near` however is handed a building, so the link index
 * has to be looked up at run time -- by walking the links and comparing with
 * `strictEqual`, which is the only comparison that also looks at the type and
 * therefore tells `null` apart from `0`.
 *
 *     set __memsp_dev <building>
 *     op add __stackpos @counter 1
 *     set @counter ___memsp
 *
 * @param {Globals} glob
 * @returns {string} the function name
 */
export function ensureMemspHelper(glob) {
	const reg = glob?.funcReg;
	if (!reg) return null;
	const key = '__memsp';
	if (reg.functionCollection.has(key)) return key;
	const body = new Instruction();
	const loop = InstructionBuilder.jump('{loop}', 'lessThan', '__memsp_i', '@links');
	const found = InstructionBuilder.jump('{found}', 'notEqual', '__memsp_hit', 'false');
	body.concat(InstructionBuilder.set('__memsp_i', 0));
	body.concat(new InstructionReferrer(loop, 'loop'));
	body.concat(InstructionBuilder.getlink('__memsp_cur', '__memsp_i'));
	body.concat(InstructionBuilder.op('strictEqual', '__memsp_hit', '__memsp_cur', '__memsp_dev'));
	body.concat(found);
	body.concat(InstructionBuilder.op('add', '__memsp_i', '__memsp_i', 1));
	body.concat(loop);
	body.concat(new InstructionReferrer(found, 'found'));
	/*
	Whatever happens we land here: when the building was found `__memsp_i` is
	its index, and when it was not `__memsp_i` has run past the last link, so
	`__memsp_ret` is out of range -- the same thing `getlink` returns for a
	missing building.
	*/
	body.concat(InstructionBuilder.set('__memsp_ret', '__memsp_i'));
	reg.addFunction(key, body, null, [], true, false, true);
	return key;
}

/**
 * Build (once) the walk that turns `memsp(bank, addr)` into a real
 * `(block, offset)` pair.
 *
 * It is `__pointerForward` with a target of its own (`__mp`), so it can carry
 * a message about `memsp` rather than about the stack. The chain is the same
 * one the memory manager builds: slot 1 is the next block, slot 2 its
 * capacity, and the usable area starts at `reservedSize`.
 *
 * @param {Globals} glob
 * @returns {string?} the function name
 */
export function ensureMemspForward(glob) {
	const reg = glob?.funcReg;
	if (!reg) return null;
	const key = '__memspForward';
	if (reg.functionCollection.has(key)) return key;
	glob.memory.outputPointerForwardFunction(reg, key, '__mp', true,
		{ message: 'memsp address out of range' });
	return key;
}

/* ------------------------------------------------------------------ *
 * Remote access -- variables that live in ANOTHER processor
 * ------------------------------------------------------------------ */

/**
 * The two registers a remote binding needs: which processor, and which
 * variable in it.
 *
 * @param {string} assembly The symbol's assembly name
 * @returns {string}
 */
export function remoteDeviceRegOf(assembly) {
	return `${assembly}__rdev`;
}

/**
 * @param {string} assembly The symbol's assembly name
 * @returns {string}
 */
export function remoteNameRegOf(assembly) {
	return `${assembly}__rnm`;
}

/**
 * One variable of another processor.
 *
 * Everything is done with the ordinary `read` / `write`, only the building
 * operand is the other processor instead of `@this`:
 *
 *      read  tmp <devReg> <nameReg>
 *      write val <devReg> <nameReg>
 *
 * So `remote int rs` and `*p` for a `remote int *p` behave the same way.
 */
export class RemoteSlotRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {string} deviceReg Register holding the other processor
	 * @param {string} nameReg Register holding the variable's name
	 * @param {TypeInfo?} type
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, deviceReg, nameReg, type = null, instructions = []) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.nameReg = nameReg;
		this.setAttribute('isRemoteSlot', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** The value read out of it is what the type says. */
	get width() {
		return widthOfType(this.type);
	}

	/** `&rs` -- the binding itself, so that it can be copied around. */
	address() {
		const ret = new RemotePointerRet(this.glob, this.deviceReg, this.nameReg,
			pointerTypeOf(this.glob, this.type), this.instructions);
		/*
		It is TWO registers (processor + name). `replace_variable` would
		rename the one it is told about and leave the other behind, so it has
		to be handed over as a value instead.
		*/
		ret.setAttribute('disallowReplacement', true);
		return ret;
	}

	get() {
		const inner = this.type;
		if (inner && widthOfType(inner) !== 1 && inner.kind !== 'pointer') {
			throw new InfrastructureNotImplementedExpection(
				'a remote variable cannot hold a value of more than one register');
		}
		const target = this.glob.tmp(inner);
		const read = [this.instructions,
			InstructionBuilder.read(nameOf(target), this.deviceReg, this.nameReg)];
		if (inner && inner.kind === 'pointer') {
			return new RemotePointerRet(this.glob, this.deviceReg, this.nameReg, inner, read);
		}
		return valueClassOf(this.glob, inner).create(this.glob, read, nameOf(target), inner, true);
	}

	/**
	 * @param {VariableRet} other
	 * @returns {VariableRet}
	 */
	set(other) {
		const value = other.get().convertTo(this.type ?? other.type);
		return valueClassOf(this.glob, this.type).create(this.glob,
			[this.instructions, value.instructions,
				InstructionBuilder.write(value.name, this.deviceReg, this.nameReg)],
			value.name, this.type, false);
	}
}

/**
 * A pointer to a variable of another processor: TWO registers (device, name).
 *
 * This is deliberately always two registers, even when the processor is known
 * at compile time -- one representation, so that a remote pointer can be
 * copied, passed around and stored without a second code path.
 */
export class RemotePointerRet extends PointerRet {

	/**
	 * @param {Globals} glob
	 * @param {string} deviceReg
	 * @param {string} nameReg
	 * @param {TypeInfo?} type
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, deviceReg, nameReg, type = null, instructions = []) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.nameReg = nameReg;
		this.setAttribute('isRemotePointer', true);
		this.setAttribute('isPointer', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** Device + name. */
	get width() {
		return 2;
	}

	get() {
		return this;
	}

	get pointee() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
	}

	/** The LValue reached through this pointer. */
	slot() {
		return new RemoteSlotRet(this.glob, this.deviceReg, this.nameReg, this.pointee, this.instructions);
	}

	/**
	 * Copy the binding (device, name) into another remote pointer.
	 * @param {VariableRet} other
	 * @returns {RemotePointerRet}
	 */
	set(other) {
		const value = other.get();
		if (value instanceof RemotePointerRet) {
			return new RemotePointerRet(this.glob, this.deviceReg, this.nameReg, this.type,
				[this.instructions, value.instructions,
					InstructionBuilder.set(this.deviceReg, value.deviceReg),
					InstructionBuilder.set(this.nameReg, value.nameReg)]);
		}
		if (value instanceof NamePointerRet) {
			/*
			`remote int *pself = ss;` -- a local name pointer becomes a remote
			one pointing at THIS processor.
			*/
			return new RemotePointerRet(this.glob, this.deviceReg, this.nameReg, this.type,
				[this.instructions, value.instructions,
					InstructionBuilder.set(this.deviceReg, '@this'),
					InstructionBuilder.set(this.nameReg, value.targetName
						? `"${value.targetName}"` : value.name)]);
		}
		throw new InvalidCastException(other, this);
	}

	/** Not supported: the name is a string, not an address. */
	offset(step, backward = false) {
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a remote pointer');
	}

	deref() {
		return this.slot().get();
	}
}


/* ------------------------------------------------------------------ *
 * Remote aggregates -- arrays and stored pointers held by a processor
 * ------------------------------------------------------------------ */

/**
 * An array living in ANOTHER processor: every element is a register of that
 * processor, named `<array>_<index>`, exactly as an `embedded_divided` array
 * would be here.
 */
/**
 * One element of a `NameArrayRet`, reached through the name its register
 * holds.
 */
class NameArraySlotRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {NameArrayRet} array
	 * @param {{instructions: any[], name: string, constant: boolean, value: number?}} operand
	 */
	constructor(glob, array, operand) {
		super(glob, operand.instructions, array.name, array.elementTypeInfo, false);
		this.array = array;
		this.operand = operand;
	}

	/**
	 * A constant subscript names the register that holds the element's NAME
	 * outright, so the access is a single `read <device> <that register>`.
	 */
	get() {
		const glob = this.glob;
		const target = glob.tmp(this.type);
		const tn = nameOf(target);
		if (this.operand.constant) {
			const i = this.operand.value;
			if (i < 0 || i >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			return valueClassOf(glob, this.type).create(glob,
				[this.instructions,
					InstructionBuilder.read(tn, this.array.device, this.array.elementName(i))],
				tn, this.type, true);
		}
		const chosen = glob.tmp(null, 'nmarr');
		const cn = nameOf(chosen);
		const parts = [this.instructions,
			InstructionBuilder.set(cn, this.array.elementName(0))];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(cn, `equal ${this.operand.name} ${i}`,
				this.array.elementName(i), cn));
		}
		parts.push(InstructionBuilder.read(tn, this.array.device, cn));
		return valueClassOf(glob, this.type).create(glob, parts, tn, this.type, true);
	}

	/**
	 * Writing goes THROUGH the name: `write <value> <device> <name register>`.
	 * That is what makes the write land in the caller's array instead of in a
	 * copy -- a non-memory array is passed by reference, like every array in C.
	 */
	set(other) {
		const glob = this.glob;
		const value = other.get().convertTo(this.type ?? other.type);
		if (this.operand.constant) {
			const i = this.operand.value;
			if (i < 0 || i >= this.array.length) {
				throw new InfrastructureNotImplementedExpection('subscript out of range');
			}
			return valueClassOf(glob, this.type).create(glob,
				[this.instructions, value.instructions,
					InstructionBuilder.write(value.name, this.array.device, this.array.elementName(i))],
				value.name, this.type, false);
		}
		const chosen = glob.tmp(null, 'nmarr');
		const cn = nameOf(chosen);
		const parts = [this.instructions, value.instructions,
			InstructionBuilder.set(cn, this.array.elementName(0))];
		for (let i = 1; i < this.array.length; i++) {
			parts.push(InstructionBuilder.selectx(cn, `equal ${this.operand.name} ${i}`,
				this.array.elementName(i), cn));
		}
		parts.push(InstructionBuilder.write(value.name, this.array.device, cn));
		return valueClassOf(glob, this.type).create(glob, parts, value.name, this.type, false);
	}
}

/**
 * An array reached through the NAMES of its elements.
 *
 * This is how an array is handed to a FUNCTION. A non-memory array has no
 * address, so a pointer cannot be handed over -- but its elements do have
 * names, and a name is an ordinary value that fits in a register. So the
 * parameter becomes one register per element, each holding the NAME of the
 * caller's element:
 *
 *     set g:.f:test.s_0 "g:.r_0"      <- at the call site
 *     write 1 @this g:.f:test.s_0     <- inside the function
 *
 * Going through the name is what makes this pass BY REFERENCE: the write
 * really does change the caller's array. Copying the values in instead would
 * make `s[1] = 1` write into the parameter's own registers and lose it.
 *
 * `deviceReg` is null for a local array (accessed with `read/write @this`) and
 * the processor register for a `remote` array, whose elements live in another
 * processor.
 */
export class NameArrayRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {string} baseName Element `i`'s name lives in `baseName_i`
	 * @param {TypeInfo?} type
	 * @param {number} length
	 * @param {string?} [deviceReg] Register holding the other processor
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, baseName, type, length, deviceReg = null, instructions = []) {
		super(glob, instructions, baseName, type, false, length);
		this.deviceReg = deviceReg;
		this.setAttribute('isNameArray', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** Where element `i`'s NAME is stored. */
	elementName(index) {
		return `${this.name}_${index}`;
	}

	/** `@this`, or the register holding the other processor. */
	get device() {
		return this.deviceReg ?? '@this';
	}

	element(index) {
		return new NameArraySlotRet(this.glob, this, operandOf(this.glob, index));
	}
}

export class RemoteArrayRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {string} deviceReg Register holding the other processor
	 * @param {string} targetAssembly Assembly name of the array over there
	 * @param {TypeInfo} type The array type
	 * @param {number} length
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, deviceReg, targetAssembly, type, length, instructions = []) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.targetAssembly = targetAssembly;
		this.length = length;
		this.setAttribute('isRemoteArray', true);
		this.setAttribute('disallowReplacement', true);
	}

	get width() {
		return 1;
	}

	/**
	 * `ru[i]` -- the element is one register over there, so all that changes
	 * with the subscript is WHICH NAME is read. A constant subscript is just a
	 * string; a variable one picks the name with a chain of `select`.
	 *
	 * @param {number | VariableRet} index
	 * @returns {RemoteSlotRet}
	 */
	subscript(index) {
		const glob = this.glob;
		/*
		The declaration may still carry a shaped array type even though the
		remote side names its elements by a flat index; walk down to the
		innermost element type.
		*/
		let inner = (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
		while (inner && inner.kind === 'array') inner = inner.pointerTo ?? null;
		/*
		A struct element is not one register: every storage leaf has its own
		remote name. The remote struct reference computes those names, and
		selects the complete leaf name (never a base name plus a suffix) for a
		dynamic subscript.
		*/
		if (registerElementLayoutOf(inner)?.kind === 'struct') {
			if (typeof index === 'number') {
				return new RemoteStructRet(glob, [...this.instructions], this.deviceReg,
					inner, this, [], `${this.targetAssembly}_${index}`, null);
			}
			const idx = index.get ? index.get() : index;
			const instructions = [...this.instructions];
			if (idx?.instructions) instructions.push(idx.instructions);
			return new RemoteStructRet(glob, instructions, this.deviceReg,
				inner, this, [], null, idx);
		}
		const holder = glob.tmp(null, 'rname');
		const nm = nameOf(holder);
		const instructions = [...this.instructions];
		if (typeof index === 'number') {
			instructions.push(InstructionBuilder.set(nm, `"${this.targetAssembly}_${index}"`));
		} else {
			const idx = index.get ? index.get() : index;
			if (idx && idx.instructions) instructions.push(idx.instructions);
			instructions.push(InstructionBuilder.set(nm, `"${this.targetAssembly}_0"`));
			for (let i = 1; i < this.length; i++) {
				instructions.push(InstructionBuilder.select(nm, 'equal',
					idx.name ?? idx, String(i), `"${this.targetAssembly}_${i}"`, nm));
			}
		}
		return new RemoteSlotRet(glob, this.deviceReg, nm, inner, instructions);
	}

	/** `element(i)` is the same access as `subscript(i)`; both are `ru[i]`. */
	element(index) {
		return this.subscript(index);
	}

	/*
	The local binding of a remote array is ONE register -- the one holding
	the other processor. (The element names are compile-time constants, so
	nothing else has to travel.) Its address is therefore the NAME of that
	register: a one-word name pointer. This is what makes `&x` for a
	`remote int x[4]` differ from `&y` for a memory array, which is a
	block/offset pair.
	*/
	address() {
		const glob = this.glob;
		const pointer = new TypeInfo('', 'pointer', 2);
		pointer.pointerTo = this.type;
		pointer.qualifiers = ['byname'];
		const target = glob.tmp(pointer, 'pointer');
		return new NamePointerRet(glob,
			[NamePointerRet.pointAt(glob, target, this.name)],
			target, pointer, true, this.name);
	}
}

/**
 * `int *remote q`: the POINTER itself lives in another processor.
 *
 * A pointer over there is two registers (`q_block` / `q_pos`), so it is read
 * with two `read`s and then used here like any other memory pointer.
 */
/**
 * `remote struct pt *p`: a pointer whose target lives in another processor.
 *
 * A struct cannot be reached by one name, so the pointer carries the NAME of
 * every member plus the device register -- the remote counterpart of
 * `NameStructPointerRet`. Reading `p->x` is then one
 * `read out <device> p.x`, exactly like any other remote scalar.
 */
export class RemoteStructPointerRet extends PointerRet {

	/**
	 * @param {Globals} glob
	 * @param {string} deviceReg Register holding the other processor
	 * @param {string} name Base name; member `m` lives in `<name>.<m>`
	 * @param {TypeInfo?} type
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, deviceReg, name, type = null, instructions = []) {
		super(glob, instructions, name, type, false);
		this.deviceReg = deviceReg;
		this.structType = (type && type.pointerTo) ? type.pointerTo : null;
		this.setAttribute('isRemoteStructPointer', true);
		this.setAttribute('isPointer', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** The device, plus one register per member. */
	get width() {
		return 1 + componentCountOf(this.type);
	}

	get pointee() {
		return this.structType;
	}

	get() {
		return this;
	}

	/**
	 * `p->m` / `(*p).m`: the register `<name>.m` holds the name of the member
	 * over there, so it is a plain remote slot.
	 * @param {string} memberName
	 * @param {TypeInfo?} memberType
	 * @returns {VariableRet}
	 */
	member(memberName, memberType = null) {
		const glob = this.glob;
		const type = memberType ?? memberTypeOf(glob, this.structType, memberName);
		return new RemoteSlotRet(glob, this.deviceReg, `${this.name}.${memberName}`,
			type, this.instructions);
	}

	/** The whole struct is the members; nothing to read up front. */
	deref() {
		return this;
	}

	slot() {
		return this;
	}

	/**
	 * Store the packet: the member names, and the device they belong to.
	 * @param {VariableRet} other
	 * @returns {RemoteStructPointerRet}
	 */
	set(other) {
		const value = other.get();
		const members = (this.structType?.members ?? []).map(m => m.name ?? m.memberName);
		const instructions = [this.instructions, value.instructions];
		const fromAddress = value.sourceBase ?? null;
		if (fromAddress) {
			/*
			`&st` of a LOCAL struct: the names are constants, and the device is
			this very processor.
			*/
			instructions.push(InstructionBuilder.set(this.deviceReg, '@this'));
			instructions.push(...members.map(m =>
				InstructionBuilder.set(`${this.name}.${m}`, `"${fromAddress}.${m}"`)));
		} else if (value instanceof RemoteStructPointerRet || value instanceof NameStructPointerRet) {
			/*
			From another packet: copy the NAMES across (never the text
			"p.x" -- `q.a` has to hold what `p.a` holds).
			*/
			instructions.push(InstructionBuilder.set(this.deviceReg, value.deviceReg));
			instructions.push(...members.map(m =>
				InstructionBuilder.set(`${this.name}.${m}`, `${value.name}.${m}`)));
		} else {
			const base = value.instructionReturn ?? null;
			if (!base) throw new InvalidCastException(other, this);
			instructions.push(...members.map(m =>
				InstructionBuilder.set(`${this.name}.${m}`, `"${base}.${m}"`)));
		}
		return new RemoteStructPointerRet(this.glob, this.deviceReg, this.name, this.type, instructions);
	}

	offset(step, backward = false) {
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a remote struct pointer');
	}
}

/**
 * A struct value reached remotely by a set of leaf names.
 *
 * An array element names its leaves `<array>_<i>.<path>`; a dynamic subscript
 * selects the COMPLETE leaf name for each member (a suffix cannot be appended
 * to a runtime string). Member access returns RemoteSlotRet for scalars,
 * BitfieldRet for visible bitfields, RemoteNamePointerRet for `byname`
 * members, and another RemoteStructRet for nested structs.
 */
export class RemoteStructRet extends VariableRet {

	constructor(glob, instructions, deviceReg, type, array = null, path = [],
		baseName = null, operand = null) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.structType = type;
		this.array = array;
		this.path = path;
		this.baseName = baseName;
		this.operand = operand;
		this.setAttribute('isRemoteStruct', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** Not a one-register handle. */
	get width() {
		return 1;
	}

	/** The local register holding the remote name of one leaf. */
	leafName(path) {
		const glob = this.glob;
		const suffix = path.map(part => `.${part}`).join('');
		const holder = glob.tmp(null, 'rname');
		const nm = nameOf(holder);
		if (this.baseName !== null && this.baseName !== undefined) {
			return { nameReg: nm, instructions: [
				InstructionBuilder.set(nm, `"${this.baseName}${suffix}"`)
			] };
		}
		const array = this.array;
		const instructions = [
			InstructionBuilder.set(nm, `"${array.targetAssembly}_0${suffix}"`)
		];
		const idx = this.operand?.name ?? this.operand;
		for (let i = 1; i < array.length; i++) {
			instructions.push(InstructionBuilder.select(nm, 'equal',
				idx, String(i), `"${array.targetAssembly}_${i}${suffix}"`, nm));
		}
		return { nameReg: nm, instructions };
	}

	/**
	 * Resolve one member: bitfields go to their storage cell, nested structs
	 * recurse, `byname` members become device-aware name pointers.
	 * @param {string} memberName
	 * @param {any} memberType
	 * @returns {VariableRet}
	 */
	member(memberName, memberType = null) {
		const glob = this.glob;
		const info = (this.structType?.members ?? []).find(m => m.name === memberName) ?? null;
		const type = memberType ?? memberTypeOf(glob, this.structType, memberName);
		if (info?.isBitfield === true) {
			const storage = this.member(info.storageName,
				glob.semantic.getTypeInfo('int'));
			return new BitfieldRet(glob, storage, type,
				info.bitOffset, info.bitWidth, info.isSigned);
		}
		if (type?.kind === 'struct' || type?.kind === 'union') {
			return new RemoteStructRet(glob, this.instructions, this.deviceReg,
				type, this.array, [...this.path, memberName],
				this.baseName, this.operand);
		}
		const leaf = this.leafName([...this.path, memberName]);
		const instructions = [...this.instructions, ...leaf.instructions];
		if (isNamePointerType(type) || info?.namePointer === true) {
			return new RemoteNamePointerRet(glob, this.deviceReg,
				leaf.nameReg, type, instructions);
		}
		return new RemoteSlotRet(glob, this.deviceReg, leaf.nameReg, type, instructions);
	}

	/** The member LValue at a leaf path (`['inner', 'x']`). */
	memberAtPath(path) {
		let current = this;
		for (const part of path) current = current.member(part);
		return current;
	}

	/**
	 * Materialize the remote struct into a local temporary struct. `byname`
	 * leaves are read as raw names; the caller decides whether that value is
	 * meaningful locally.
	 * @returns {RegistryStructRet}
	 */
	get() {
		const glob = this.glob;
		const temp = glob.generator?.getTempSymbol?.(this.structType) ?? glob.tmp(this.structType);
		const base = temp.getAssemblySymbol();
		const result = new Instruction(this.instructions);
		for (const path of structStorageLeafPathsOf(this.structType)) {
			const leaf = this.memberAtPath(path);
			const value = leaf instanceof RemoteNamePointerRet ? leaf.readRaw() : leaf.get();
			result.concat(value);
			result.concat(InstructionBuilder.set(`${base}${path.map(p => `.${p}`).join('')}`,
				value.instructionReturn ?? '0'));
		}
		return new RegistryStructRet(glob, result.instructions, base,
			this.structType, true, temp);
	}

	/**
	 * Copy a struct value into this remote element, leaf by leaf.
	 * @param {VariableRet} other
	 * @returns {RemoteStructRet}
	 */
	set(other) {
		const glob = this.glob;
		const value = other.get();
		const result = new Instruction(this.instructions);
		for (const path of structStorageLeafPathsOf(this.structType)) {
			const target = this.memberAtPath(path);
			const source = typeof value?.member === 'function'
				? (() => { let cur = value; for (const part of path) cur = cur.member(part); return cur; })()
				: null;
			if (!source) continue;
			result.concat(target.set(source));
		}
		return new RemoteStructRet(glob, result.instructions, this.deviceReg,
			this.structType, this.array, this.path, this.baseName, this.operand);
	}
}

/**
 * A `byname` member of a remote struct.
 *
 * `memberNameReg` is a local register holding the remote member's name
 * (`arr_0.p`). The register's VALUE, read from the owner processor, is the
 * name of the variable the pointer points at.
 */
export class RemoteNamePointerRet extends VariableRet {

	constructor(glob, deviceReg, memberNameReg, type, instructions = []) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.memberNameReg = memberNameReg;
		this.pointee = (type && type.pointerTo) ? type.pointerTo : null;
		this.setAttribute('isRemoteNamePointer', true);
		this.setAttribute('disallowReplacement', true);
	}

	get width() {
		return 1;
	}

	/** Read the stored name itself, without dereferencing it. */
	readRaw() {
		const glob = this.glob;
		const target = glob.tmp(this.pointee ?? this.type, 'rnameval');
		const name = nameOf(target);
		return new BasicRet(glob,
			[this.instructions,
				InstructionBuilder.read(name, this.deviceReg, this.memberNameReg)],
			name, this.type, true);
	}

	get() {
		const raw = this.readRaw();
		return new RemotePointerRet(this.glob, this.deviceReg, raw.instructionReturn,
			this.type, raw.instructions);
	}

	slot() {
		const raw = this.readRaw();
		return new RemoteSlotRet(this.glob, this.deviceReg, raw.instructionReturn,
			this.pointee, raw.instructions);
	}

	deref() {
		return this.slot().get();
	}

	set(other) {
		const glob = this.glob;
		const raw = other;
		const value = other.get();
		let name = null;
		let sourceDevice = null;
		if (value instanceof NamePointerRet) {
			name = value.name;
			sourceDevice = (raw instanceof RemoteNamePointerRet
				|| raw instanceof RemotePointerRet
				|| raw instanceof RemoteStoredPointerRet) ? raw.deviceReg : '@this';
		} else if (raw instanceof RemoteNamePointerRet
			|| raw instanceof RemotePointerRet
			|| raw instanceof RemoteStoredPointerRet) {
			name = (value instanceof RemotePointerRet) ? value.nameReg : value.name;
			sourceDevice = raw.deviceReg;
		} else if (value instanceof RemotePointerRet) {
			name = value.nameReg;
			sourceDevice = value.deviceReg;
		} else {
			name = value.name ?? value.instructionReturn ?? null;
		}
		if (!name) throw new InvalidCastException(other, this);
		const check = glob.generator?.remoteDeviceCheck?.(sourceDevice, this.deviceReg)
			?? new Instruction();
		return new RemoteNamePointerRet(glob, this.deviceReg, this.memberNameReg,
			this.type, [this.instructions, value.instructions, check,
				InstructionBuilder.write(name, this.deviceReg, this.memberNameReg)]);
	}
}

/**
 * A single packed register viewed as a scalar storage cell.
 *
 * Lookup can only name one register per element, so a struct with exactly one
 * storage leaf is packed into that register. This wrapper gives bitfield and
 * whole-struct operations a raw `get`/`set` over the underlying slot.
 */
class PackedCellRet extends VariableRet {

	constructor(glob, instructions, slot, type) {
		super(glob, instructions, slot.name, type, false);
		this.slot = slot;
		this.setAttribute('isPackedCell', true);
	}

	get width() {
		return 1;
	}

	get() {
		const glob = this.glob;
		if (this.slot instanceof BasicRet) {
			return new BasicRet(glob, [...(this.slot.instructions ?? [])],
				this.slot.name, this.type, true);
		}
		if (typeof this.slot.rawGet === 'function') {
			return this.slot.rawGet(this.type);
		}
		const read = this.slot.get();
		return new BasicRet(glob, read.instructions,
			read.instructionReturn ?? read.name, this.type, true);
	}

	set(other) {
		const glob = this.glob;
		const raw = other.get();
		if (this.slot instanceof BasicRet) {
			return new BasicRet(glob,
				[this.slot.instructions ?? [], raw.instructions,
					InstructionBuilder.set(this.slot.name, raw.name)],
				raw.name, this.type, false);
		}
		if (typeof this.slot.rawSet === 'function') {
			return this.slot.rawSet(raw, this.type);
		}
		return this.slot.set(raw);
	}
}

/** One scalar leaf of a packed struct. */
class PackedMemberRet extends VariableRet {

	constructor(glob, instructions, cell, type) {
		super(glob, instructions, cell.name, type, false);
		this.cell = cell;
	}

	get() {
		const glob = this.glob;
		const raw = this.cell.get();
		return valueClassOf(glob, this.type).create(glob,
			raw.instructions, raw.instructionReturn ?? raw.name, this.type, true);
	}

	set(other) {
		const raw = other.get();
		const value = this.type ? raw.convertTo(this.type) : raw;
		return this.cell.set(value);
	}
}

/**
 * A struct whose whole value is one packed register: a lookup or handle
 * element with `registerElementLayoutOf(type).components === 1`.
 *
 * Visible bitfields read/write the shared cell, nested structs recurse over the
 * same cell, and scalar leaves read/write it directly. `byname` leaves are
 * excluded because they need owner/device semantics.
 */
export class PackedStructRet extends VariableRet {

	constructor(glob, instructions, cell, type, path = []) {
		super(glob, instructions, cell.name, type, false);
		this.cell = cell;
		this.structType = type;
		this.path = path;
		this.setAttribute('isPackedStruct', true);
		this.setAttribute('disallowReplacement', true);
	}

	get width() {
		return 1;
	}

	member(memberName, memberType = null) {
		const glob = this.glob;
		const info = (this.structType?.members ?? []).find(m => m.name === memberName) ?? null;
		const type = memberType ?? memberTypeOf(glob, this.structType, memberName);
		if (info?.isBitfield === true) {
			return new BitfieldRet(glob, this.cell, type,
				info.bitOffset, info.bitWidth, info.isSigned);
		}
		if (type?.kind === 'struct' || type?.kind === 'union') {
			return new PackedStructRet(glob, [], this.cell,
				type, [...this.path, memberName]);
		}
		if (isNamePointerType(type)) {
			throw new InfrastructureNotImplementedExpection(
				'a packed lookup struct cannot contain a byname pointer');
		}
		return new PackedMemberRet(glob, this.instructions, this.cell, type);
	}

	memberAtPath(path) {
		let current = this;
		for (const part of path) current = current.member(part);
		return current;
	}

	get() {
		const glob = this.glob;
		const temp = glob.generator?.getTempSymbol?.(this.structType) ?? glob.tmp(this.structType);
		const base = temp.getAssemblySymbol();
		const result = new Instruction(this.instructions);
		for (const path of structStorageLeafPathsOf(this.structType)) {
			const value = this.memberAtPath(path).get();
			result.concat(value);
			result.concat(InstructionBuilder.set(
				`${base}${path.map(part => `.${part}`).join('')}`,
				value.instructionReturn ?? '0'));
		}
		return new RegistryStructRet(glob, result.instructions, base,
			this.structType, true, temp);
	}

	set(other) {
		const glob = this.glob;
		const value = other.get();
		const result = new Instruction(this.instructions);
		for (const path of structStorageLeafPathsOf(this.structType)) {
			const target = this.memberAtPath(path);
			let source = value;
			for (const part of path) {
				if (typeof source?.member !== 'function') {
					source = null;
					break;
				}
				source = source.member(part);
			}
			if (!source) continue;
			result.concat(target.set(source));
		}
		return new PackedStructRet(glob, result.instructions, this.cell,
			this.structType, this.path);
	}
}

export class RemoteStoredPointerRet extends PointerRet {

	/**
	 * @param {Globals} glob
	 * @param {string} deviceReg
	 * @param {string} remoteAssembly Assembly name of the pointer over there
	 * @param {TypeInfo?} type
	 * @param {any} [instructions=[]]
	 */
	constructor(glob, deviceReg, remoteAssembly, type = null, instructions = [], byName = false) {
		super(glob, instructions, deviceReg, type, false);
		this.deviceReg = deviceReg;
		this.remoteAssembly = remoteAssembly;
		/*
		`int *byname remote q`: over there the pointer is stored as a single
		NAME register instead of the `q_block` / `q_pos` pair.
		*/
		this.byName = byName === true;
		this.setAttribute('isRemoteStoredPointer', true);
		this.setAttribute('isPointer', true);
		this.setAttribute('disallowReplacement', true);
	}

	get width() {
		return this.byName ? 1 : 2;
	}

	get pointee() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
	}

	/**
	 * Read the pointer out of the other processor: the pair `q_block`/`q_pos`,
	 * or the single name register when it is stored by name.
	 */
	get() {
		const glob = this.glob;
		const base = glob.tmp(this.type, 'rptr');
		const bn = nameOf(base);
		if (this.byName) {
			/*
			One register holding a NAME: that is exactly what a name pointer
			carries, so the result is used through `read @this <name>`.
			*/
			return new NamePointerRet(glob,
				[this.instructions,
					InstructionBuilder.read(bn, this.deviceReg, `"${this.remoteAssembly}"`)],
				bn, this.type, true);
		}
		return new RefPointerRet(glob,
			[this.instructions,
				InstructionBuilder.read(`${bn}_block`, this.deviceReg, `"${this.remoteAssembly}_block"`),
				InstructionBuilder.read(`${bn}_pos`, this.deviceReg, `"${this.remoteAssembly}_pos"`)],
			bn, this.type, true);
	}

	/** Write the pointer into the other processor. */
	set(other) {
		const value = other.get();
		if (this.byName) {
			/*
			What travels is a NAME. A `byname(&c)` pointer already holds one in
			its own register; anything else has to be turned into the name of
			the variable it points at.
			*/
			const carried = (value instanceof NamePointerRet)
				? value.name
				: (value.targetName ? null : null);
			const source = carried ?? (value instanceof NamePointerRet ? value.name : value.name);
			return new RemoteStoredPointerRet(this.glob, this.deviceReg, this.remoteAssembly,
				this.type,
				[this.instructions, value.instructions,
					InstructionBuilder.write(source, this.deviceReg, `"${this.remoteAssembly}"`)],
				true);
		}
		return new RemoteStoredPointerRet(this.glob, this.deviceReg, this.remoteAssembly,
			this.type,
			[this.instructions, value.instructions,
				InstructionBuilder.write(`${value.name}_block`, this.deviceReg, `"${this.remoteAssembly}_block"`),
				InstructionBuilder.write(`${value.name}_pos`, this.deviceReg, `"${this.remoteAssembly}_pos"`)]);
	}

	/**
	 * The variable this pointer reaches.
	 *
	 * For the by-name form the name that was read from the other processor
	 * names a variable OVER THERE, so access goes through the same device
	 * register -- not through `@this`.
	 */
	slot() {
		if (this.byName) {
			const bn = nameOf(this.glob.tmp(this.type, 'rptrn'));
			return new RemoteSlotRet(this.glob, this.deviceReg, bn, this.pointee,
				[this.instructions,
					InstructionBuilder.read(bn, this.deviceReg, `"${this.remoteAssembly}"`)]);
		}
		return this.get().slot();
	}

	deref() {
		return this.slot().get();
	}

	offset(step, backward = false) {
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a remote stored pointer');
	}
}

/**
 * How many elements an array type holds in total (all dimensions multiplied).
 * @param {TypeInfo?} type
 * @returns {number}
 */
export function arrayLengthOfType(type) {
	if (!type || type.kind !== 'array') return 0;
	let total = 1;
	let current = type;
	let sawDimension = false;
	while (current && current.isTypeInfo && current.kind === 'array') {
		let sizes = current.arraySize ?? [];
		if (!Array.isArray(sizes)) sizes = [sizes];
		for (const dim of sizes) {
			const value = (typeof dim === 'number') ? dim
				: (dim && typeof dim === 'object' && typeof dim.value === 'number') ? dim.value : NaN;
			if (!Number.isFinite(value) || value <= 0) {
				return 0;
			}
			total *= value;
			sawDimension = true;
		}
		current = current.pointerTo ?? null;
	}
	return sawDimension ? total : 0;
}

export const CATEGORY_ALIASES = {
	item: 'item',
	liquid: 'liquid',
	unit: 'unit',
	block: 'building',
	building: 'building'
};


/**
 * How many registers a value of this type occupies when every part of it is
 * named separately -- the "component count".
 *
 * This is deliberately NOT `widthOfType`: that one answers 1 for a struct
 * (it is one value) and 2 for a pointer, whereas here we want to know how
 * many registers a name-based pointer has to hold.
 *
 * @param {any} type
 * @param {number} depth guards against recursive types
 * @returns {number}
 */
/**
 * Whether a struct is FLAT: every member is a single register, so a name
 * based pointer can carry one name per member. A member that is itself a
 * struct has no single name to carry, so such structs are excluded.
 *
 * @param {any} type
 * @returns {boolean}
 */
export function isFlatComponentType(type) {
	if (!type || !type.isTypeInfo) return true;
	/*
	A handle member is ONE register holding the packed handle (helper entry
	points, length, slice offset). It is a single flat component just like a
	scalar: naming its register is enough, and element access goes through the
	handle's own get/set helpers rather than naming each element.
	*/
	if (isHandleArrayType(type)) return true;
	return type.kind !== 'struct' && type.kind !== 'union';
}

/**
 * Whether a register struct can be represented by one name per scalar leaf.
 * Nested register structs are allowed; arrays, unions and memory aggregates
 * are not.
 *
 * @param {any} type
 * @param {number} [depth=0]
 * @returns {boolean}
 */
export function isNameableRegisterStruct(type, depth = 0) {
	if (!type || !type.isTypeInfo || type.kind !== 'struct' || depth > 8) return false;
	/*
	A struct whose type was switched to the in-memory variant has no register
	names to carry, even when its members are all scalars: taking its address
	elsewhere forced it into memory.
	*/
	if (type.forceMemoryImpl === true || type.isPointerImpl?.() === true) return false;
	const members = type.members ?? [];
	if (members.length === 0) return false;
	for (const member of members) {
		const memberType = member.type ?? member.memberType;
		if (!memberType || !memberType.isTypeInfo) return false;
		/*
		A handle member is ONE register: the packed handle. Its register name is
		exactly what a name packet stores for it; indexing that handle uses the
		get/set helpers inside the packed word, not a name per element.
		*/
		if (isHandleArrayType(memberType)) continue;
		if (memberType.kind === 'pointer') continue;
		if (memberType.kind === 'struct') {
			if (!isNameableRegisterStruct(memberType, depth + 1)) return false;
			continue;
		}
		if (!['basic', 'device', 'null', 'null_t'].includes(memberType.kind)) return false;
		if (widthOfType(memberType) !== 1) return false;
	}
	return true;
}

export function componentCountOf(type, depth = 0) {
	if (!type || !type.isTypeInfo) return 1;
	if (depth > 8) return 1;
	switch (type.kind) {
		case 'pointer':
			return 2;
		case 'array':
			// A handle carries one packed register, an inline array two words.
			return isHandleArrayType(type) ? 1 : 2;
		case 'union': {
			// Every member overlaps: only the widest one is needed
			const members = type.members ?? [];
			let widest = 1;
			for (const m of members) {
				widest = Math.max(widest, componentCountOf(m.type ?? m.memberType, depth + 1));
			}
			return widest;
		}
		case 'struct': {
			/*
			Only a struct that is really kept in registers can be named
			member by member; one living in memory is reached by a plain
			two-word pointer.
			*/
			if (type.isPointerImpl?.()) return 2;
			const members = type.members ?? [];
			let total = 0;
			for (const m of members) {
				total += componentCountOf(m.type ?? m.memberType, depth + 1);
			}
			return Math.max(total, 1);
		}
		default:
			return 1;
	}
}

/**
 * A pointer to a struct that is held in REGISTERS.
 *
 * Instead of an address it carries, one per member, the NAME of that member:
 * `p` occupies `p.a`, `p.b`, ... and each of those holds a string such as
 * `"g:.st.a"`. `p->a` is then simply `read out @this p.a` -- one instruction,
 * no memory, and no dependence on how buildings are linked.
 */

/**
 * A pointer member stored inside a name packet: its block and pos are named
 * separately, and reading/writing them reconstructs a normal two-word pointer.
 */
export class NamePointerPairRet extends PointerRet {
	constructor(glob, instructions, blockName, posName, type, temporary = false) {
		super(glob, instructions, blockName, type, temporary);
		this.blockName = blockName;
		this.posName = posName;
		this.setAttribute('isNamePointerPair', true);
	}

	get width() {
		return 2;
	}

	get() {
		const glob = this.glob;
		const target = glob.tmp(this.type, 'pointer');
		return new RefPointerRet(glob, [
			this.instructions,
			InstructionBuilder.read(`${target}_block`, '@this', this.blockName),
			InstructionBuilder.read(`${target}_pos`, '@this', this.posName)
		], target, this.type, true, null, isSharedPointerType(this.type));
	}

	fetch(target) {
		return this.get().fetch(target);
	}

	deref() {
		return this.get().deref();
	}

	pointedSet(other) {
		return this.get().pointedSet(other);
	}

	set(other) {
		const glob = this.glob;
		const value = other.get();
		const shared = isSharedPointerType(this.type);
		let block;
		if (shared) {
			/*
			A shared pointer stores its BUILDING in the packet. Using the
			ordinary storage block here would write a local link id, which
			means nothing even to another member on this processor.
			*/
			if (!(value instanceof PointerRet) || !value.blockIsBuilding) {
				throw new InfrastructureNotImplementedExpection(
					'a shared pointer member needs a building-backed value');
			}
			block = value.buildingAlias ?? `${value.name}_block`;
		} else {
			block = value instanceof PointerRet && value.blockIsBuilding
				? value.storageBlockName() : `${value.name}_block`;
		}
		return new RefPointerRet(glob, [
			this.instructions,
			value.instructions,
			InstructionBuilder.write(block, '@this', this.blockName),
			InstructionBuilder.write(`${value.name}_pos`, '@this', this.posName)
		], this.name, this.type, this.temporary, null, shared);
	}

	address() {
		return this;
	}

	offset() {
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a pointer member of a name packet');
	}
}

export class NameStructPointerRet extends PointerRet {

	/**
	 * @param {Globals} glob
	 * @param {any} instructions
	 * @param {string} name Register base name of the pointer itself
	 * @param {TypeInfo} type The struct type pointed at
	 * @param {boolean} temporary
	 */
	constructor(glob, instructions, name, type, temporary = false) {
		super(glob, instructions, name, type, temporary);
		this.setAttribute('isNameStructPointer', true);
		this.setAttribute('disallowReplacement', true);
		/*
		When this value came from `&st`, `sourceBase` is the base name of `st`
		itself: that is what the member names have to be built from.
		*/
		this.sourceBase = null;
		/* `this.type` is the POINTER type; the struct it points at is the one
		   whose members give the packet its shape. */
		this.structType = (type && type.pointerTo) ? type.pointerTo : null;
	}

	/** One register per member. */
	get width() {
		return componentCountOf(this.type);
	}

	get pointee() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : null;
	}

	/** The value IS the set of names: nothing to read. */
	get() {
		return this;
	}

	/**
	 * `p->m`: the register `p.m` holds the name of the member, so reading it
	 * the usual dynamic-name way gives the member itself.
	 * @param {string} memberName
	 * @param {TypeInfo?} memberType
	 * @returns {VariableRet}
	 */
	member(memberName, memberType = null, wantCell = false, memberInfo = null) {
		const glob = this.glob;
		const type = memberType ?? memberTypeOf(glob, this.structType ?? this.type, memberName);
		if (isHandleArrayType(type)) {
			/*
			`p.data` holds the NAME of the target's packed-handle register.
			Reading it is one `read @this p.data` and the result is an
			ArrayHandleRet; for a binding target (`wantCell`) the name slot is
			returned so the packed word can be written back through it.
			*/
			const holder = new NamePointerRet(glob, [],
				`${this.name}.${memberName}`, pointerTypeOf(glob, type), false);
			if (memberInfo?.handleHasSliceOffset === true) {
				holder.setAttribute('handleHasSliceOffset', true);
			}
			if (wantCell) return new NameSlotRet(glob, holder, type);
			const value = holder.fetch(glob.tmp(type));
			if (memberInfo?.handleHasSliceOffset === true && value instanceof ArrayHandleRet) {
				value.hasOffset = true;
			}
			return value;
		}
		if (type?.kind === 'struct' && isNameableRegisterStruct(type)) {
			return new NameStructPointerRet(glob, [], `${this.name}.${memberName}`,
				pointerTypeOf(glob, type), false);
		}
		if (type?.kind === 'pointer' && !isNamePointerType(type)) {
			return new NamePointerPairRet(glob, [],
				`${this.name}.${memberName}_block`, `${this.name}.${memberName}_pos`,
				type, false);
		}
		const holder = new NamePointerRet(glob, [], `${this.name}.${memberName}`, type, false);
		return new NameSlotRet(glob, holder, type);
	}

	/**
	 * `p = &st`: store every member name.
	 * @param {VariableRet} other
	 * @returns {NameStructPointerRet}
	 */
	set(other) {
		const glob = this.glob;
		const value = other.get();
		const members = this.structType?.members ?? this.type?.members ?? [];
		const instructions = [this.instructions, value.instructions];
		const isPair = member => {
			const type = member.type ?? member.memberType;
			return type?.kind === 'pointer' && !isNamePointerType(type);
		};
		const emitMember = (member, targetBase, sourceBase, literal) => {
			const name = member.name ?? member.memberName;
			const type = member.type ?? member.memberType;
			const target = `${targetBase}.${name}`;
			const source = `${sourceBase}.${name}`;
			if (type?.kind === 'struct') {
				for (const inner of type.members ?? []) {
					emitMember(inner, target, source, literal);
				}
				return;
			}
			if (isPair(member)) {
				instructions.push(InstructionBuilder.set(`${target}_block`,
					literal ? `"${source}_block"` : `${source}_block`));
				instructions.push(InstructionBuilder.set(`${target}_pos`,
					literal ? `"${source}_pos"` : `${source}_pos`));
			} else {
				instructions.push(InstructionBuilder.set(target,
					literal ? `"${source}"` : source));
			}
		};
		/*
		`&st` first: it arrives as a packet too, but a freshly built one whose
		`sourceBase` says which struct the names come from. Those names are
		constants and can be written out directly.
		*/
		const fromAddress = value.sourceBase ?? null;
		if (fromAddress) {
			for (const m of members) emitMember(m, this.name, fromAddress, true);
			return new NameStructPointerRet(glob, instructions, this.name, this.type, this.temporary);
		}
		if (value instanceof NameStructPointerRet) {
			/*
			From another packet: copy each name ACROSS. It must not be rebuilt
			as a literal -- `q.a` has to hold what `p.a` holds, not the text
			"p.a".
			*/
			for (const m of members) emitMember(m, this.name, value.name, false);
			return new NameStructPointerRet(glob, instructions, this.name, this.type, this.temporary);
		}
		/*
		Fallback: the value still names the struct whose members are to be
		pointed at.
		*/
		const base = value.instructionReturn ?? null;
		if (!base) throw new InvalidCastException(other, this);
		for (const m of members) emitMember(m, this.name, base, true);
		return new NameStructPointerRet(glob, instructions, this.name, this.type, this.temporary);
	}

	/**
	 * The whole struct: `*p`.
	 *
	 * The members are not called `p.x` -- `p.x` HOLDS the name of the member,
	 * so the struct is the group of registers those names point at.
	 */
	deref() {
		return new NameStructDerefRet(this.glob, this.instructions, this.name, this.type, true);
	}

	slot() {
		return this.deref();
	}

	address() {
		return this;
	}

	offset(step, backward = false) {
		/*
		A step of 0 is what `(*p).member` costs: nothing moves, so there is
		nothing to recompute. Any real stepping is meaningless here -- the
		value carried is a set of names, not an address.
		*/
		if (!step || Number(step) === 0) return this;
		throw new InfrastructureNotImplementedExpection(
			'pointer arithmetic on a name-based struct pointer');
	}
}

/**
 * `*p` where `p` is a name based struct pointer.
 *
 * The struct is not a group of registers with a fixed name -- it is the group
 * NAMED by `p.x`, `p.y`, ... and those names are chosen at run time. So every
 * member is reached through its own dynamic name, exactly like `p->m`.
 *
 * This is what makes the WHOLE dereference usable (`(*p).x`, `*p = other`);
 * without it a whole dereference stepped the packet as if it were an address,
 * which read through a null block.
 */
export class NameStructDerefRet extends StructRefRet {

	constructor(glob, instructions, name, type, temporary = false) {
		super(glob, instructions, name, type, temporary);
		this.setAttribute('isNameStructDeref', true);
		this.setAttribute('isRegStruct', true);
		this.setAttribute('disallowReplacement', true);
	}

	/** `this.type` is the POINTER type; the struct is what it points at. */
	get structType() {
		return (this.type && this.type.pointerTo) ? this.type.pointerTo : this.type;
	}

	get width() {
		return componentCountOf(this.structType ?? this.type);
	}

	/**
	 * @param {string} memberName
	 * @param {TypeInfo?} memberType
	 * @returns {VariableRet}
	 */
	member(memberName, memberType = null, wantCell = false, memberInfo = null) {
		const glob = this.glob;
		const type = memberType ?? memberTypeOf(glob, this.structType, memberName);
		if (isHandleArrayType(type)) {
			const holder = new NamePointerRet(glob, [],
				`${this.name}.${memberName}`, pointerTypeOf(glob, type), false);
			if (memberInfo?.handleHasSliceOffset === true) {
				holder.setAttribute('handleHasSliceOffset', true);
			}
			if (wantCell) {
				const slot = new NameSlotRet(glob, holder, type);
				slot.setAttribute('isSymbolic', true);
				return slot;
			}
			const value = holder.fetch(glob.tmp(type));
			if (memberInfo?.handleHasSliceOffset === true && value instanceof ArrayHandleRet) {
				value.hasOffset = true;
			}
			return value;
		}
		if (type?.kind === 'struct' && isNameableRegisterStruct(type)) {
			return new NameStructDerefRet(glob, [], `${this.name}.${memberName}`,
				pointerTypeOf(glob, type), false);
		}
		if (type?.kind === 'pointer' && !isNamePointerType(type)) {
			return new NamePointerPairRet(glob, [],
				`${this.name}.${memberName}_block`, `${this.name}.${memberName}_pos`,
				type, false);
		}
		const holder = new NamePointerRet(glob, [], `${this.name}.${memberName}`, type, false);
		const member = new NameSlotRet(glob, holder, type);
		member.setAttribute('isSymbolic', true);
		return member;
	}

	/** The members are the value; there is nothing to read up front. */
	get() {
		return this;
	}

	/**
	 * `*p = other`: copy member by member, because the two sides are reached
	 * through names that are only known at run time.
	 * @param {VariableRet} other
	 * @returns {NameStructDerefRet}
	 */
	set(other) {
		const glob = this.glob;
		const source = other.get();
		const instructions = [this.instructions, source.instructions];
		const members = (this.structType?.members ?? []);
		for (const m of members) {
			const name = m.name ?? m.memberName;
			const type = m.type ?? m.memberType;
			if (isHandleArrayType(type)) {
				/*
				A handle member is one packed word: copy that word from the
				source cell into the destination cell through their names.
				*/
				const dst = this.member(name, type, true, m);
				const src = (typeof source.member === 'function')
					? source.member(name, type, false, m) : source;
				const value = src instanceof ArrayHandleRet
					? src : src.get();
				instructions.push(dst.set(value));
				continue;
			}
			const dst = this.member(name, type);
			const src = (typeof source.member === 'function') ? source.member(name, type) : source;
			instructions.push(dst.set(src.get()));
		}
		return new NameStructDerefRet(glob, instructions, this.name, this.type, this.temporary);
	}
}

/* ------------------------------------------------------------------ *
 * Array handles -- how an array travels as a VALUE
 * ------------------------------------------------------------------ */

/**
 * The register that holds the entry point of a helper.
 *
 * `FunctionRegisterer` emits `op add _<name> @counter 1` at the head of every
 * function, so the address of `<name>` lives in `_<name>`.
 *
 * @param {string} key
 * @returns {string}
 */
function helperAddressOf(key) {
	return `_${key}`;
}

/**
 * Whether one element of an array is too big to travel in ONE cell.
 *
 * A handle helper returns a single register. A scalar fits; a struct that is
 * packed into one word also fits (`packedStructLookupCompatible`); everything
 * else -- a struct or union with several cells, an inner array row, or a
 * block/position pointer -- does not, and has to be reached by ADDRESS.
 *
 * @param {any} type
 * @returns {boolean}
 */
function elementNeedsAddress(type) {
	if (!type || type.isTypeInfo !== true) return false;
	if (type.kind === 'pointer') return widthOfType(type) > 1;
	if (type.kind === 'array') return true;
	if (type.kind === 'struct' || type.kind === 'union') {
		return !packedStructLookupCompatible(type);
	}
	return false;
}

/**
 * How one element of an array is reached, in the shape a helper needs.
 *
 * @param {ArrayRet} array
 * @returns {{length: number, device: string, names: string[], dynamic: boolean}?}
 *          null when this array has no such description (so no handle exists)
 */
function handleShapeOf(array) {
	if (!array) return null;
	const rawFlatStruct = flatStructLeafLayoutOf(array.elementTypeInfo);
	/*
	Only layouts that actually expose flattened leaf cells may use the flat
	struct path: divided registers, traditional memory, and a width-1 packed
	lookup element. Remote and other name-list layouts keep the old single-cell
	shape (and reject multi-cell aggregates below).
	*/
	const flatStruct = rawFlatStruct && (
		array instanceof DividedArrayRet
		|| array instanceof TraditionalArrayRet
		|| (array instanceof LookupArrayRet && rawFlatStruct.width === 1)
	) ? rawFlatStruct : null;
	/*
	The helper's result cell can carry an element only when that element is
	one cell, or when a flat register struct is expanded into its leaf cells
	(slot = element * width + leaf). A memory array can also hand the element's
	ADDRESS back for non-flat aggregates (see `ensureArrayHandle`).
	*/
	const addressElement = elementNeedsAddress(array.elementTypeInfo);
	if (addressElement && !(array instanceof TraditionalArrayRet) && !flatStruct) return null;
	const device = array.deviceReg ?? '@this';
	/*
	A divided array of a flat struct: every leaf is its own register named
	`<array>_<element>.<leaf>`. Flattening them element-major gives the handle
	helper the same `slot = element * width + leaf` order as the lookup/struct
	slot contract.
	*/
	if (array instanceof DividedArrayRet && flatStruct) {
		const names = [];
		for (let i = 0; i < array.length; i++) {
			for (const leaf of flatStruct.leaves) {
				names.push(`${array.elementName(i)}.${leaf.path.join('.')}`);
			}
		}
		return {
			length: array.length,
			width: flatStruct.width,
			slotCount: names.length,
			device: '@this',
			names,
			dynamic: false
		};
	}
	// A remote array: its elements are registers of the other processor
	if (array instanceof RemoteArrayRet) {
		const names = [];
		for (let i = 0; i < array.length; i++) names.push(`${array.targetAssembly}_${i}`);
		return { length: array.length, width: 1, device, names, dynamic: false };
	}
	if (array instanceof LookupArrayRet) {
		/*
		lookup elements are named by a CONTENT table, not by a fixed register
		list. The handle helper must use `lookup` + `sensor`; selecting a
		precomputed name list would execute one select per element on every
		access (and would need one helper per length/device combination).
		*/
		return { kind: 'lookup', category: array.category ?? 'item',
			length: array.length, width: flatStruct?.width ?? 1,
			device, dynamic: false };
	}
	if (array instanceof NameArrayRet) {
		/*
		`s_i` does not hold the element -- it holds the NAME of the element, so
		every access is one more level of indirection.
		*/
		const names = [];
		for (let i = 0; i < array.length; i++) names.push(array.elementName(i));
		return { length: array.length, width: 1, device, names, dynamic: true };
	}
	if (typeof array.elementName === 'function') {
		const names = [];
		for (let i = 0; i < array.length; i++) names.push(array.elementName(i));
		return { length: array.length, width: 1, device: '@this', names, dynamic: false };
	}
	/*
	A CONSTANT table -- `array("encoded")`, `array("packed")`, or a formula
	array. The values are known at compile time, so a handle can read an
	element by selecting the literal. There is nowhere to write: these layouts
	have no cells, which is why the shape is marked read-only and no set helper
	is built.
	*/
	if (Array.isArray(array.values)) {
		return {
			length: array.length,
			width: 1,
			device: '@this',
			names: array.values.map(value => String(value)),
			dynamic: false,
			readonly: true
		};
	}
	/*
	A MEMORY array has no element NAMES, but it does have an address -- and an
	address is enough: the helper computes `base + i * size`, turns the block
	number into the building and reads through it. No `select` chain is needed,
	which is what makes this cheap even for a long array.

	This is the one layout that can also travel as a plain pointer, so it keeps
	that ability; the handle is an additional representation, not a replacement.
	*/
	if (array instanceof TraditionalArrayRet) {
		const pointer = array.pointer ?? null;
		if (!pointer) return null;
		/*
		`getlink` and `__pointerForward` both want the NUMERIC block id. A
		fixed array may keep the building itself in `_block`, which is useful
		for direct read/write but is not a link index.
		*/
		const shared = pointer.sharedAddress === true
			|| isSharedPointerType(pointer.type)
			|| isSharedStorageType(array.type)
			|| isSharedStorageType(pointer.type);
		let block = `${pointer.name}_block`;
		let blockIsBuilding = pointer.blockIsBuilding === true;
		if (shared) {
			/*
			A shared array follows the stable-id chain, not the private link
			chain. The helper needs a BUILDING at the entry: a fixed array's
			`_block` is a local link id, which `getlink` resolves; a value that
			already keeps the building in `_block` is passed as it is.
			*/
			block = pointer.buildingAlias ?? `${pointer.name}_block`;
			blockIsBuilding = !!pointer.buildingAlias
				|| pointer.blockIsBuilding === true;
		} else {
			try {
				block = pointer.storageBlockName?.() ?? block;
			} catch (e) {
				// A shared pointer has no serialisable block here; keep the register.
			}
		}
		/*
		A flat registry struct in memory has a cell for every register leaf,
		in the same order. The helper can read/write a leaf directly at flat
		slot `element * width + leaf`, just like a register layout; only
		non-flat aggregates need the address protocol.
		*/
		const memoryFlatStruct = flatStruct
			&& (array.elementSize ?? 1) === flatStruct.width
			&& flatStruct.leaves.every(leaf => leaf.offset === leaf.index);
		/*
		The element ADDRESS is exposed as a NUMERIC block id plus a position,
		because that is the form `MemoryRefRet` steps with (the chain walker
		takes a link index, not a building). A shared array or one that keeps
		the building itself in `_block` has no such id, so an aggregate element
		has no handle form there.
		*/
		if (addressElement && !memoryFlatStruct && (shared || blockIsBuilding)) return null;
		return {
			length: array.length,
			kind: 'memory',
			block,
			blockIsBuilding,
			shared,
			pos: `${pointer.name}_pos`,
			size: array.elementSize ?? 1,
			width: memoryFlatStruct ? flatStruct.width : 1,
			slotCount: memoryFlatStruct ? array.length * flatStruct.width : array.length,
			flatStruct: memoryFlatStruct === true,
			/*
			A multi-cell element cannot be read or written as one cell; the
			helper exposes its address instead.
			*/
			aggregate: addressElement && !memoryFlatStruct,
			/*
			A near array fits entirely inside one block, so its helper can add
			the offset directly. Any other memory array has to walk the block
			chain, exactly as `arr[i]` does.
			*/
			near: pointer.isNear === true,
			names: [], dynamic: false
		};
	}
	return null;
}

/**
 * Build (once) the get / set helpers of an array and return their entry
 * points.
 *
 * Why this exists: an array that is not laid out in memory has NO ADDRESS, so
 * a pointer cannot be made of it -- and that is exactly what is needed when
 * the array is handed to a function, or to a function pointer (which is passed
 * through fixed `__param_N` slots and therefore cannot know anything about the
 * call site). A handle is two words that DO travel as a value:
 *
 *     set s_get ___arrget_NAME
 *     set s_set ___arrset_NAME
 *
 * After that, `s[i]` inside the function is
 *
 *     set __arridx i
 *     op add __stackpos @counter 1
 *     set @counter s_get          ; result in __arrret
 *     set __stackpos __internal_stackpos
 *
 * The helper is built for the CALLER's array, so the write really lands in the
 * caller's array -- the array stays passed by reference, as in C.
 *
 * @param {Globals} glob
 * @param {ArrayRet} array
 * @returns {{instructions: any[], get: string?, set: string?}?}
 *          null when this array cannot be described by a handle at all
 *
 *          A constant table's ret name is generic (`__encoded`), so each
 *          instance gets an id of its own for the helper key.
 */
const constantArrayHandleIds = new WeakMap();
let constantArrayHandleIdCounter = 0;

export function ensureArrayHandle(glob, array) {
	const shape = handleShapeOf(array);
	if (!shape || shape.length <= 0) return null;
	const reg = glob?.funcReg;
	if (!reg) return null;
	/*
	A constant table's ret has a generic name (`__encoded`), so two different
	tables would share one helper -- and the helper is built from the first
	one's values. Give each instance its own key.
	*/
	if (!constantArrayHandleIds.has(array)) {
		constantArrayHandleIds.set(array, ++constantArrayHandleIdCounter);
	}
	const keyOf = kind => {
		const suffix = shape.kind === 'lookup'
			? `${shape.category}_${String(shape.device).replace(/[^A-Za-z0-9_]/g, '_')}`
			: shape.readonly === true
				? `const${constantArrayHandleIds.get(array)}`
				: String(array.name).replace(/[^A-Za-z0-9_]/g, '_');
		return `__arr${kind}_${suffix}`;
	};
	const build = kind => {
		const key = keyOf(kind);
		if (reg.functionCollection.has(key)) {
			/*
			Taking the address does not count as a call, and a helper nobody
			"calls" would be dropped as dead code -- so count it by hand.
			*/
			reg.functionCollection.get(key).calls++;
			return key;
		}
		const body = new Instruction();
		/*
		A memory array: work out the address of element `__arridx` first, then
		read or write through it. `getlink` has to happen INSIDE the helper
		because only there is the offset known.
		*/
		if (shape.kind === 'memory') {
			/*
			For a flat struct the helper argument is already the flat cell
			slot; otherwise it is the element index and has to be scaled by
			the element size.
			*/
			if (shape.flatStruct === true || shape.size <= 1) {
				body.concat(InstructionBuilder.set('__arrstep', '__arridx'));
			} else {
				body.concat(InstructionBuilder.op('mul', '__arrstep', '__arridx', shape.size));
			}
			let blockRegister = '__arrblk';
			let posRegister = '__arrsel';
			if (shape.shared) {
				/*
				A shared array has to follow the stable-id chain. Using the
				ordinary walker here resolved the stable id with `getlink`
				against this processor's link order, which only worked when the
				ids happened to match it.
				*/
				body.concat(InstructionBuilder.set('__arrsel', shape.pos));
				if (shape.blockIsBuilding) {
					body.concat(InstructionBuilder.set('__arrblk', shape.block));
				} else {
					body.concat(InstructionBuilder.getlink('__arrblk', shape.block));
				}
				body.concat(reg.getFunctionCall('__sharedPointerForward', new Map([
					['__ptrpos', '__arrsel'],
					['__ptrblock', '__arrblk'],
					['__step', '__arrstep']
				]), null));
				blockRegister = '__ptrblock';
				posRegister = '__ptrpos';
			} else if (shape.near === true) {
				body.concat(InstructionBuilder.op('add', '__arrsel', shape.pos, '__arrstep'));
				body.concat(InstructionBuilder.getlink('__arrblk', shape.block));
			} else {
				/*
				A memory array may span blocks. Reuse the same walker ordinary
				pointer arithmetic uses; doing `base + index * size` here read
				past the end of the first block. `__ptrblock` comes back as a
				link id, so it still has to be turned into the building.
				*/
				body.concat(InstructionBuilder.set('__arrsel', shape.pos));
				body.concat(InstructionBuilder.set('__arrblk', shape.block));
				body.concat(reg.getFunctionCall('__pointerForward', new Map([
					['__ptrpos', '__arrsel'],
					['__ptrblock', '__arrblk'],
					['__step', '__arrstep']
				]), null));
				body.concat(InstructionBuilder.getlink('__arrblk', '__ptrblock'));
				posRegister = '__ptrpos';
			}
			if (shape.aggregate === true) {
				/*
				A multi-cell element is reached by ADDRESS, not by one `read`:
				a struct is several cells and a block/position pointer is two.
				Expose the element's block NUMBER and its position in two fixed
				registers, so the caller can build an ordinary memory reference
				(`MemoryRefRet`) and step through the element cell by cell.
				`__ptrblock` is the numeric link id in the far form; the near
				form's numeric id is the base register itself.
				*/
				body.concat(InstructionBuilder.set('__arrid',
					shape.near === true ? shape.block : '__ptrblock'));
				body.concat(InstructionBuilder.set('__arrpos', posRegister));
			} else if (kind === 'get') {
				body.concat(InstructionBuilder.read('__arrret', blockRegister, posRegister));
			} else {
				body.concat(InstructionBuilder.write('__arrval', blockRegister, posRegister));
			}
			reg.addFunction(key, body, null, [], true, false, true);
			reg.functionCollection.get(key).calls++;
			return key;
		}
		if (shape.kind === 'lookup') {
			/*
			Index -> content constant -> its @name -> read/write that register.
			This is the same path a normal lookup element takes, and it is
			independent of the array length and of which content names are in
			the table.
			*/
			const content = nameOf(glob.tmp(glob.semantic.getTypeInfo('content_t')));
			const nameReg = nameOf(glob.tmp(null, 'arrname'));
			body.concat(InstructionBuilder.lookup(shape.category, content, '__arridx'));
			body.concat(InstructionBuilder.sensor(nameReg, content, '@name'));
			if (kind === 'get') {
				body.concat(InstructionBuilder.read('__arrret', shape.device, nameReg));
			} else {
				body.concat(InstructionBuilder.write('__arrval', shape.device, nameReg));
			}
			reg.addFunction(key, body, null, [], true, false, true);
			reg.functionCollection.get(key).calls++;
			return key;
		}
		const objective = glob.generator?.compiler?.extraConfig
			?.getAttribute?.('optimizeOption')?.arrayHelperMode ?? 'balanced';
		const plan = chooseCellHelperPlan({
			kind,
			length: shape.length,
			width: shape.width ?? 1,
			dynamic: shape.dynamic === true,
			objective,
			instructionBudget: glob.generator?.instructionBudget?.() ?? null
		});
		const built = buildCellHelperBody({
			kind,
			names: shape.names,
			width: shape.width ?? 1,
			variant: plan.variant,
			dispatch: plan.dispatch,
			dynamic: shape.dynamic === true,
			device: shape.device ?? '@this'
		});
		/*
		The codegen module emits complete, self-returning helper bodies and
		marks them `mlogProtected`; FunctionRegisterer must therefore not
		append another return line.
		*/
		reg.addFunction(key, built, null, [], true, false, true, true);
		reg.functionCollection.get(key).calls++;
		return key;
	};
	return {
		instructions: array.instructions ?? [],
		get: helperAddressOf(build('get')),
		/*
		A constant table has no cells, so there is no set helper to pack. The
		semantic pass refuses every write to a read-only handle; `packHandle`
		leaves the set field at 0.
		*/
		set: shape.readonly === true ? null : helperAddressOf(build('set')),
		length: shape.length ?? 0,
		size: shape.size ?? 1
	};
}

/**
 * The bit layout of a packed handle.
 *
 * Four fields share the 52 bits a machine cell can hold without losing
 * integer precision:
 *
 *     bits  0..11  get helper line number   (12 bits)
 *     bits 12..23  set helper line number   (12 bits)
 *     bits 24..39  length, element count    (16 bits)
 *     bits 40..51  slice offset             (12 bits)
 *
 * The length field used to be 12 bits, which capped every handle at 4095
 * elements -- exactly the limit a flattened multidimensional array can hit.
 * @see ArrayHandleRet
 */
export const HANDLE_FIELD_BITS = 12;
export const HANDLE_MASK = (1 << HANDLE_FIELD_BITS) - 1;	// 4095
export const HANDLE_LENGTH_BITS = 16;
export const HANDLE_LENGTH_MASK = (1 << HANDLE_LENGTH_BITS) - 1;	// 65535
export const HANDLE_LENGTH_SHIFT = HANDLE_FIELD_BITS * 2;	// 24
/*
The fourth field used to be the element size. Nothing ever read it: the get
and set helpers bake the stride of their array into their own body, and
`sizeof` of a handle is 1 whatever it points at. It now carries the SLICE
OFFSET -- the flat element index the handle starts at -- which is the one
thing a handle cannot ask its helper to remember, because the helper is
shared by every handle of the same array.
*/
export const HANDLE_OFFSET_BITS = 12;
export const HANDLE_OFFSET_MASK = (1 << HANDLE_OFFSET_BITS) - 1;	// 4095
export const HANDLE_OFFSET_SHIFT = HANDLE_LENGTH_SHIFT + HANDLE_LENGTH_BITS;	// 40

/** The constant `len << 24 | offset << 40`, folded at compile time. */
export function handleTailOf(length = 0, offset = 0) {
	const elementCount = Math.trunc(Number(length) || 0);
	const elementOffset = Math.trunc(Number(offset) || 0);
	if (elementCount < 0 || elementCount > HANDLE_LENGTH_MASK) {
		throw new Error(
			`array handle length ${elementCount} exceeds the ${HANDLE_LENGTH_MASK}-element field`);
	}
	if (elementOffset < 0 || elementOffset > HANDLE_OFFSET_MASK) {
		throw new Error(
			`array handle slice offset ${elementOffset} exceeds the `
			+ `${HANDLE_OFFSET_MASK}-element field`);
	}
	/*
	NOT `<<`: JavaScript's shift truncates to 32 bits, so `1 << 40` came out
	as ... -- the offset field silently landed on top of other fields. BigInt
	keeps the full width, which is what the machine's own 64-bit numbers do.
	*/
	return Number((BigInt(elementCount) << BigInt(HANDLE_LENGTH_SHIFT))
		| (BigInt(elementOffset) << BigInt(HANDLE_OFFSET_SHIFT)));
}

/**
 * Instructions that build the packed handle in `target`.
 *
 * `length` and `offset` are either compile-time numbers or register names.
 * The constant parts are folded into one literal; a runtime part costs a
 * shift and an OR. A handle built from a slice (`g[i]`) needs the runtime
 * form; everything else stays three instructions.
 *
 * @param {Globals} glob
 * @param {string} target the register to hold the handle
 * @param {{get: string, set: string?, length: number|string, offset?: number|string}} handle
 * @returns {any[]}
 */
export function packHandle(glob, target, handle) {
	const out = [];
	const isConstant = value => value === null || value === undefined
		|| typeof value === 'number' || (typeof value === 'string' && Number.isFinite(Number(value)));
	const constantLength = isConstant(handle.length) ? Number(handle.length) || 0 : null;
	const constantOffset = isConstant(handle.offset ?? 0) ? Number(handle.offset ?? 0) || 0 : null;
	const tail = handleTailOf(constantLength ?? 0, constantOffset ?? 0);
	/*
	The get helper is already in the low bits, so it is copied straight in; the
	set helper is shifted up. The two constant fields are OR'd in as one
	literal -- which is what keeps this to three instructions instead of five.
	*/
	out.push(InstructionBuilder.set(target, handle.get));
	if (handle.set) {
		const shifted = glob?.tmp?.(null, 'handle') ?? `${target}__shl`;
		const name = typeof shifted === 'string' ? shifted : nameOf(shifted);
		out.push(InstructionBuilder.op('shl', name, handle.set, String(HANDLE_FIELD_BITS)));
		out.push(InstructionBuilder.op('or', target, target, name));
	}
	if (tail) out.push(InstructionBuilder.op('or', target, target, String(tail)));
	if (constantLength === null) {
		const shifted = glob?.tmp?.(null, 'handle') ?? `${target}__len`;
		const name = typeof shifted === 'string' ? shifted : nameOf(shifted);
		out.push(InstructionBuilder.op('shl', name, String(handle.length),
			String(HANDLE_LENGTH_SHIFT)));
		out.push(InstructionBuilder.op('or', target, target, name));
	}
	if (constantOffset === null) {
		const shifted = glob?.tmp?.(null, 'handle') ?? `${target}__off`;
		const name = typeof shifted === 'string' ? shifted : nameOf(shifted);
		out.push(InstructionBuilder.op('shl', name, String(handle.offset),
			String(HANDLE_OFFSET_SHIFT)));
		out.push(InstructionBuilder.op('or', target, target, name));
	}
	return out;
}

/**
 * Instructions that build, in `target`, a handle that is a sub-range of the
 * handle already packed in `source`.
 *
 * A slice of a slice cannot go back to the ROOT: the packed value is all there
 * is, and its helper may belong to an array this program only knows through a
 * parameter. The two fields the new view needs are therefore read out of the
 * packed value and written back:
 *
 *     offset' = offset(source) + start
 *     length' = (end ?? length(source)) - start
 *
 * The get / set entry points (the low 24 bits) travel unchanged. `start` and
 * `end` are numbers or register names; `end === null` means "to the end".
 *
 * @param {Globals} glob
 * @param {string} target
 * @param {string} source register holding the packed handle
 * @param {number|string} start
 * @param {number|string|null} [end=null]
 * @returns {any[]}
 */
export function resliceHandle(glob, target, source, start, end = null) {
	const out = [];
	const scratch = suffix => {
		const tmp = glob?.tmp?.(null, 'handle');
		return tmp ? nameOf(tmp) : `${target}__${suffix}`;
	};
	const base = scratch('base');
	const offset = scratch('off');
	const length = scratch('len');
	const asOperand = value => typeof value === 'string' ? value : String(value);
	out.push(InstructionBuilder.op('and', base, source,
		String((1 << HANDLE_LENGTH_SHIFT) - 1)));
	out.push(InstructionBuilder.op('shr', offset, source, String(HANDLE_OFFSET_SHIFT)));
	out.push(InstructionBuilder.op('and', offset, offset, String(HANDLE_OFFSET_MASK)));
	out.push(InstructionBuilder.op('add', offset, offset, asOperand(start)));
	if (end !== null) {
		out.push(InstructionBuilder.op('sub', length, asOperand(end), asOperand(start)));
	} else {
		out.push(InstructionBuilder.op('shr', length, source, String(HANDLE_LENGTH_SHIFT)));
		out.push(InstructionBuilder.op('and', length, length, String(HANDLE_LENGTH_MASK)));
		out.push(InstructionBuilder.op('sub', length, length, asOperand(start)));
	}
	/*
	A run-time start can be past the end. The compiler does not check that (it
	is a program error, like an out-of-range subscript), but a negative length
	would corrupt every field shifted next to it, so clamp it.
	*/
	out.push(InstructionBuilder.op('max', length, length, '0'));
	out.push(InstructionBuilder.op('shl', length, length, String(HANDLE_LENGTH_SHIFT)));
	out.push(InstructionBuilder.op('or', base, base, length));
	out.push(InstructionBuilder.op('shl', offset, offset, String(HANDLE_OFFSET_SHIFT)));
	out.push(InstructionBuilder.op('or', target, base, offset));
	return out;
}

/**
 * An array reached through a HANDLE: two registers holding the entry points of
 * its get / set helpers.
 *
 * @see ensureArrayHandle
 */
export class ArrayHandleRet extends ArrayRet {

	/**
	 * @param {Globals} glob
	 * @param {string} baseName Element access uses `<baseName>_get` / `_set`
	 * @param {TypeInfo?} type
	 * @param {number} length
	 * @param {any} [instructions=[]]
	 * @param {boolean} [hasOffset=false] Whether the packed value carries a
	 *        slice offset the element access must add to the index.
	 */
	constructor(glob, baseName, type, length, instructions = [], hasOffset = false) {
		super(glob, instructions, baseName, type, false, length);
		this.setAttribute('isArrayHandle', true);
		this.setAttribute('disallowReplacement', true);
		this.hasOffset = hasOffset === true;
	}

	/*
	ONE register. Four fields are packed into it (see `packHandle`):

	    bits  0..11  the get helper's line number
	    bits 12..23  the set helper's line number
	    bits 24..39  lenof, i.e. the element count
	    bits 40..51  the slice offset, i.e. the flat element index it starts at

	Two registers would be simpler, but a function pointer carries its
	arguments in fixed `__param_N` slots and cannot know anything about the
	call site -- so what travels has to be a single value.
	*/
	get width() {
		return 1;
	}

	/** The address of the get helper. */
	get getReg() {
		return `${this.name}_get`;
	}

	/** The address of the set helper. */
	get setReg() {
		return `${this.name}_set`;
	}

	/**
	 * @param {VariableRet|number|string} index
	 * @returns {VariableRet}
	 */
	element(index) {
		const operand = operandOf(this.glob, index);
		/*
		A handle that is a VALUE (`slice(a, 1, 4)`) carries the instructions
		that BUILD the packed cell. They have to run before the element is
		asked for; the cell is a temporary, so every access to the view needs
		them.
		*/
		/*
		`instructions` may be an `Instruction` or the bare list an array
		value carries; a view built by `slice(...)` uses the latter.
		*/
		const build = this.instructions?.isInstructionGroup
			? this.instructions : (this.instructions ?? []);
		if ((build.instructions ?? build).length > 0) {
			const merged = new Instruction();
			merged.concat(build);
			merged.concat(operand.instructions);
			operand.instructions = merged;
		}
		const elementType = this.elementTypeInfo;
		if (registerElementLayoutOf(elementType)?.kind === 'struct') {
			return new ArrayHandleStructRef(this.glob, this, operand, elementType);
		}
		return new ArrayHandleSlotRet(this.glob, this, operand);
	}

	/*
	The handle is ONE register (the cell holding the packed helper entry
	points), so its address is the NAME of that register -- a one-word name
	pointer, not a block/offset pair. `vecalias(&a, b)` stores a handle
	into it with a single `write @this <the name>`.
	*/
	address() {
		const glob = this.glob;
		const pointer = new TypeInfo('', 'pointer', 2);
		pointer.pointerTo = this.type;
		pointer.qualifiers = ['byname'];
		const target = glob.tmp(pointer, 'pointer');
		const made = new NamePointerRet(glob,
			[NamePointerRet.pointAt(glob, target, this.name)],
			target, pointer, true, this.name);
		if (this.hasOffset === true) made.setAttribute('handleHasSliceOffset', true);
		return made;
	}
}

/** One element of an `ArrayHandleRet`: a call to the handle's helper. */
class ArrayHandleSlotRet extends VariableRet {

	/**
	 * @param {Globals} glob
	 * @param {ArrayHandleRet} array
	 * @param {{instructions: any[], name: string, constant: boolean, value: number?}} operand
	 */
	constructor(glob, array, operand) {
		super(glob, operand.instructions, array.name, array.elementTypeInfo, false);
		this.array = array;
		this.operand = operand;
		this.hasOffset = array.hasOffset === true;
		this.packed = packedStructLookupCompatible(array.elementTypeInfo);
		if (this.packed) this.setAttribute('isPackedStructSlot', true);
	}

	/**
	 * The value to pass as `__arridx`.
	 *
	 * A handle built from a slice carries the flat element index it starts at
	 * in its top 12 bits. The helper is shared by every handle of the same
	 * array, so it cannot bake that in: the caller adds it before the call.
	 * Ordinary handles carry 0 and pay nothing.
	 *
	 * @returns {{name: string, instructions: any[]}}
	 */
	indexOperand() {
		if (!this.hasOffset) return { name: this.operand.name, instructions: [] };
		const glob = this.glob;
		const offset = glob.tmp(null, 'handle');
		const offsetName = nameOf(offset);
		const index = glob.tmp(null, 'handle');
		const indexName = nameOf(index);
		return {
			instructions: [
				InstructionBuilder.op('shr', offsetName, this.array.name,
					String(HANDLE_OFFSET_SHIFT)),
				InstructionBuilder.op('and', offsetName, offsetName,
					String(HANDLE_OFFSET_MASK)),
				InstructionBuilder.op('add', indexName, this.operand.name, offsetName)
			],
			name: indexName
		};
	}

	packedRef() {
		const intType = this.glob.semantic.getTypeInfo('int');
		return new PackedStructRet(this.glob, [],
			new PackedCellRet(this.glob, [], this, intType), this.type);
	}

	rawGet(type = null) {
		const glob = this.glob;
		const target = glob.tmp(type ?? glob.semantic.getTypeInfo('int'));
		const tn = nameOf(target);
		const got = this.extractGet();
		const index = this.indexOperand();
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', index.name]]), false, null);
		return new BasicRet(glob, [
			this.instructions, index.instructions, got.instruction, call,
			InstructionBuilder.set(tn, '__arrret')
		], tn, type ?? glob.semantic.getTypeInfo('int'), true);
	}

	rawSet(value, type = null) {
		const glob = this.glob;
		const got = this.extractSet();
		const index = this.indexOperand();
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', index.name], ['__arrval', value.name]]), false, null);
		return new BasicRet(glob, [
			this.instructions, index.instructions, got.instructions, value.instructions, call
		], value.name, type ?? glob.semantic.getTypeInfo('int'), false);
	}

	/** `op and <tmp> <handle> 4095` -- the get helper sits in the low bits. */
	extractGet() {
		const glob = this.glob;
		const tmp = glob.tmp(null, 'handle');
		const tn = nameOf(tmp);
		return { name: tn, instruction: InstructionBuilder.op('and', tn, this.array.name,
			String(HANDLE_MASK)) };
	}

	/** `op shr` + `op and` -- the set helper sits one field up. */
	extractSet() {
		const glob = this.glob;
		const tmp = glob.tmp(null, 'handle');
		const tn = nameOf(tmp);
		return { name: tn, instructions: [
			InstructionBuilder.op('shr', tn, this.array.name, String(HANDLE_FIELD_BITS)),
			InstructionBuilder.op('and', tn, tn, String(HANDLE_MASK))
		] };
	}

	/**
	 * The element's ADDRESS, in the form an ordinary memory array produces.
	 *
	 * A helper hands back ONE cell, so an element that is several cells (a
	 * struct, an inner array row, a block/position pointer) cannot travel as
	 * a value. It travels as its address instead: `ensureArrayHandle` leaves
	 * the element's block NUMBER in `__arrid` and its position in `__arrpos`,
	 * and those two make the same `MemoryRefRet` that `arr[i]` gets for a
	 * memory array -- member access, struct copies and pointer reads then all
	 * work through the code that already exists.
	 *
	 * A numeric block id (not a building) is deliberate: `MemoryRefRet` steps
	 * with the block-chain walker, which takes a link index.
	 *
	 * @returns {MemoryRefRet}
	 */
	addressRef() {
		const glob = this.glob;
		const got = this.extractGet();
		const index = this.indexOperand();
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', index.name]]), false, null);
		const target = glob.tmp(this.type, 'pointer');
		const tn = nameOf(target);
		const reference = new MemoryRefRet(glob, [
			this.instructions, index.instructions, got.instruction, call,
			InstructionBuilder.set(`${tn}_block`, '__arrid'),
			InstructionBuilder.set(`${tn}_pos`, '__arrpos')
		], tn, this.type, true);
		reference.setAttribute('isFromArrayHandle', true);
		return reference;
	}

	get() {
		const glob = this.glob;
		if (this.packed) return this.packedRef();
		if (elementNeedsAddress(this.type)) return this.addressRef().get();
		const target = glob.tmp(this.type);
		const tn = nameOf(target);
		/*
		An INDIRECT call: the target is a register holding a line number, not a
		name known at compile time. That is the whole point of a handle -- the
		function does not know which array it was handed.
		*/
		const got = this.extractGet();
		const index = this.indexOperand();
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', index.name]]), false, null);
		const instructions = [
			this.instructions, index.instructions, got.instruction, call,
			InstructionBuilder.set(tn, '__arrret')
		];
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, instructions, tn, this.type, true);
		}
		return valueClassOf(glob, this.type).create(glob,
			instructions, tn, this.type, true);
	}

	set(other) {
		const glob = this.glob;
		if (this.packed) return this.packedRef().set(other);
		if (elementNeedsAddress(this.type)) return this.addressRef().set(other);
		const rawValue = other.get();
		const value = isNamePointerType(this.type)
			? rawValue : rawValue.convertTo(this.type ?? other.type);
		const got = this.extractSet();
		const index = this.indexOperand();
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', index.name], ['__arrval', value.name]]), false, null);
		const instructions = [
			this.instructions, index.instructions, got.instructions, value.instructions, call
		];
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, instructions, value.name, this.type, false);
		}
		return valueClassOf(glob, this.type).create(glob,
			instructions, value.name, this.type, false);
	}
}

/**
 * Extract the get / set helper entry points from a packed handle register.
 * The low 12 bits hold the get line number and the next 12 hold the set.
 */
function handleGetHelperReg(glob, handleName) {
	const tmp = glob.tmp(null, 'handle');
	const tn = nameOf(tmp);
	return {
		name: tn,
		instruction: InstructionBuilder.op('and', tn, handleName, String(HANDLE_MASK))
	};
}

function handleSetHelperReg(glob, handleName) {
	const tmp = glob.tmp(null, 'handle');
	const tn = nameOf(tmp);
	return {
		name: tn,
		instructions: [
			InstructionBuilder.op('shr', tn, handleName, String(HANDLE_FIELD_BITS)),
			InstructionBuilder.op('and', tn, tn, String(HANDLE_MASK))
		]
	};
}

function pathStartsWith(path, prefix) {
	if (prefix.length > path.length) return false;
	for (let i = 0; i < prefix.length; i++) {
		if (path[i] !== prefix[i]) return false;
	}
	return true;
}

/**
 * One scalar / bitfield-storage / byname leaf of a flat struct reached via a
 * cell helper. `slot = (element + offset) * width + leafIndex` is computed
 * from a shared slot base when the whole element is read or written.
 */
class ArrayHandleStructLeafRet extends VariableRet {
	constructor(glob, structRef, leafIndex, path, type) {
		super(glob, [], structRef.array.name, type, false);
		this.structRef = structRef;
		this.leafIndex = leafIndex;
		this.path = path;
		this.setAttribute('isStructHandleLeaf', true);
	}

	slotFromBase(baseName) {
		if (this.leafIndex === 0) return { instructions: [], name: baseName };
		const glob = this.glob;
		const slot = glob.tmp(null, 'handle');
		const sn = nameOf(slot);
		return {
			instructions: [InstructionBuilder.op('add', sn, baseName, String(this.leafIndex))],
			name: sn
		};
	}

	rawGetUsingBase(baseName, setup = []) {
		const glob = this.glob;
		const slot = this.slotFromBase(baseName);
		const got = this.structRef.helperGet(glob);
		const target = glob.tmp(this.type ?? glob.semantic.getTypeInfo('int'));
		const tn = nameOf(target);
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', slot.name]]), false, null);
		const instructions = new Instruction();
		instructions.concat(setup);
		instructions.concat(slot.instructions);
		instructions.concat(got.instructions);
		instructions.concat(call);
		instructions.concat(InstructionBuilder.set(tn, '__arrret'));
		return { name: tn, instructions };
	}

	getUsingBase(baseName, setup = []) {
		const glob = this.glob;
		const raw = this.rawGetUsingBase(baseName, setup);
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, raw.instructions, raw.name, this.type, true);
		}
		return valueClassOf(glob, this.type).create(glob,
			raw.instructions, raw.name, this.type, true);
	}

	setUsingBase(baseName, other, setup = []) {
		const glob = this.glob;
		const slot = this.slotFromBase(baseName);
		const rawValue = other.get();
		const value = isNamePointerType(this.type)
			? rawValue : rawValue.convertTo(this.type ?? other.type);
		const got = this.structRef.helperSet(glob);
		const call = glob.funcReg.getRawFunctionCall(got.name,
			new Map([['__arridx', slot.name], ['__arrval', value.name]]), false, null);
		const instructions = new Instruction();
		instructions.concat(setup);
		instructions.concat(slot.instructions);
		instructions.concat(got.instructions);
		instructions.concat(value.instructions);
		instructions.concat(call);
		if (isNamePointerType(this.type)) {
			return new NamePointerRet(glob, instructions, value.name, this.type, false);
		}
		return valueClassOf(glob, this.type).create(glob,
			instructions, value.name, this.type, false);
	}

	get() {
		const base = this.structRef.slotBaseOperand();
		return this.getUsingBase(base.name, base.instructions);
	}

	set(other) {
		const base = this.structRef.slotBaseOperand();
		return this.setUsingBase(base.name, other, base.instructions);
	}
}

/**
 * A multi-register flat struct element reached through an array handle.
 *
 * The handle helper addresses one cell by flat slot:
 *     slot = (element + offset) * width + leaf
 * so a member access resolves only the leaf it needs; the whole struct is
 * materialized/copied leaf by leaf only when used as a value.
 */
export class ArrayHandleStructRef extends RegistryStructRet {
	constructor(glob, array, operand, type, path = [], rootType = null, flat = null,
		directHelper = null) {
		super(glob, operand.instructions ?? [], array.name, type, false, null);
		this.array = array;
		this.operand = operand;
		this.path = path;
		this.rootType = rootType ?? type;
		this.flat = flat ?? flatStructLeafLayoutOf(type);
		/*
		A direct access with `useFlatStructHelper` has no packed handle cell:
		the helper entry point registers are known by name. A handle access
		extracts them from the low bits of the packed cell instead.
		*/
		this.directHelper = directHelper;
		this.setAttribute('isDynamicStruct', true);
		this.setAttribute('isStructHandle', true);
		this.setAttribute('disallowReplacement', true);
	}

	helperGet(glob) {
		if (this.directHelper) {
			return { name: this.directHelper.get, instructions: [] };
		}
		const got = handleGetHelperReg(glob, this.array.name);
		return { name: got.name, instructions: [got.instruction] };
	}

	helperSet(glob) {
		if (this.directHelper) {
			return { name: this.directHelper.set, instructions: [] };
		}
		return handleSetHelperReg(glob, this.array.name);
	}

	slotBaseOperand() {
		const glob = this.glob;
		const array = this.array;
		const operand = this.operand;
		const width = this.flat?.width ?? 1;
		const instructions = new Instruction();
		instructions.concat(operand.instructions ?? []);
		let elementName = operand.name;
		const extra = [];
		if (array.hasOffset === true) {
			const offset = glob.tmp(null, 'handle');
			const offsetName = nameOf(offset);
			const index = glob.tmp(null, 'handle');
			const indexName = nameOf(index);
			extra.push(
				InstructionBuilder.op('shr', offsetName, array.name,
					String(HANDLE_OFFSET_SHIFT)),
				InstructionBuilder.op('and', offsetName, offsetName,
					String(HANDLE_OFFSET_MASK)),
				InstructionBuilder.op('add', indexName, operand.name, offsetName)
			);
			elementName = indexName;
		}
		if (width > 1) {
			const base = glob.tmp(null, 'handle');
			const bn = nameOf(base);
			extra.push(InstructionBuilder.op('mul', bn, elementName, String(width)));
			elementName = bn;
		}
		instructions.concat(extra);
		return { instructions, name: elementName };
	}

	leafType(leaf) {
		return leaf.type ?? typeAtStoragePath(this.rootType, leaf.path)
			?? this.glob.semantic.getTypeInfo('int');
	}

	member(memberName, memberType = null) {
		const glob = this.glob;
		const path = [...this.path, memberName];
		const layoutType = typeAtStoragePath(this.rootType, path)
			?? memberType ?? memberTypeOf(glob, this.type, memberName);
		if (layoutType?.kind === 'struct') {
			return new ArrayHandleStructRef(glob, this.array, this.operand,
				layoutType, path, this.rootType, this.flat, this.directHelper);
		}
		const leafIndex = this.flat?.keyToIndex.get(path.join('\u0000'));
		if (leafIndex === undefined) {
			throw new InfrastructureNotImplementedExpection(
				`handle struct member '${memberName}' has no storage leaf`);
		}
		const leaf = this.flat.leaves[leafIndex];
		const leafType = this.leafType(leaf);
		if (isHandleArrayType(leafType)) {
			/*
			A handle MEMBER is one cell holding another packed handle. Read the
			cell first and let the caller index the resulting handle.
			*/
			const base = this.slotBaseOperand();
			const leafRet = new ArrayHandleStructLeafRet(glob, this,
				leafIndex, leaf.path, glob.semantic.getTypeInfo('int'));
			const raw = leafRet.rawGetUsingBase(base.name, base.instructions);
			return new ArrayHandleRet(glob, raw.name, leafType, 0,
				raw.instructions, false);
		}
		return new ArrayHandleStructLeafRet(glob, this, leafIndex, leaf.path, leafType);
	}

	leavesUnderPath() {
		const prefix = this.path;
		const result = [];
		for (const leaf of this.flat?.leaves ?? []) {
			if (pathStartsWith(leaf.path, prefix)) result.push(leaf);
		}
		return result;
	}

	get() {
		const glob = this.glob;
		const temp = glob.generator?.getTempSymbol?.(this.type) ?? glob.tmp(this.type);
		const base = temp.getAssemblySymbol();
		const slotBase = this.slotBaseOperand();
		const result = new Instruction();
		result.concat(slotBase.instructions);
		for (const leaf of this.leavesUnderPath()) {
			const suffix = leaf.path.slice(this.path.length);
			const leafRet = new ArrayHandleStructLeafRet(glob, this,
				leaf.index, leaf.path, this.leafType(leaf));
			const value = leafRet.getUsingBase(slotBase.name);
			result.concat(value);
			result.concat(InstructionBuilder.set(
				`${base}${suffix.map(part => `.${part}`).join('')}`,
				value.instructionReturn ?? '0'));
		}
		return new RegistryStructRet(glob, result.instructions, base,
			this.type, true, temp);
	}

	set(other) {
		const glob = this.glob;
		const value = other.get();
		const slotBase = this.slotBaseOperand();
		const result = new Instruction();
		result.concat(slotBase.instructions);
		result.concat(value.instructions ?? value);
		for (const leaf of this.leavesUnderPath()) {
			const suffix = leaf.path.slice(this.path.length);
			let source = value;
			for (const part of suffix) {
				if (typeof source?.member !== 'function') {
					source = null;
					break;
				}
				source = source.member(part);
			}
			if (!source) continue;
			const target = new ArrayHandleStructLeafRet(glob, this,
				leaf.index, leaf.path, this.leafType(leaf));
			result.concat(target.setUsingBase(slotBase.name, source));
		}
		return new RegistryStructRet(glob, result.instructions, value.name,
			this.type, false);
	}

	address() {
		throw new InfrastructureNotImplementedExpection(
			`cannot take the address of '${this.array.name}': a handle struct element has no address`);
	}
}

export function selectArrayImplementation(info) {
	const length = info.length ?? 0;
	const size = info.size ?? 1;
	const isConst = info.isConst === true;
	const version = info.targetVersion ?? 0;
	const memory = info.availableMemory ?? Infinity;
	const budget = info.instructionBudget ?? 1000;
	const requested = normalizeImplementation(info.requested);
	const lookupNames = info.lookupNames ?? null;
	const lookupCapable = info.lookupCapable !== false;
	const singleCell = info.singleCell !== false;
	const values = Array.isArray(info.values) ? info.values : null;

	if (requested) return requested;

	const cells = length * size;
	/*
	The old, conservative path is kept for programs that did not ask for
	automatic array optimisation. It is also what memory exhaustion used to
	do, and existing programs depend on that choice.
	*/
	if (info.autoSelect !== true) {
		if (cells <= memory) {
			return { type: 'traditional', implement: null, reason: 'memory available' };
		}
		// No (or not enough) memory: consider the layouts that need none
		const candidates = [];
		if (version >= 150 && lookupCapable && lookupNames && lookupNames.length >= length) {
			candidates.push({ type: 'embedded', implement: 'lookup',
				cost: accessCostOf('embedded.lookup', length) });
		}
		/*
		`encoded` reads its elements out of a base-57 string with the v150
		string instructions, so it is not a candidate below v150. The cost
		model must make the same choice: a layout the target cannot run is
		not cheaper, it is wrong.
		*/
		if (version >= 150 && isConst && singleCell) {
			const mapping = buildEncodedMapping(values ?? new Array(length).fill(0));
			candidates.push({ type: 'encoded', implement: null,
				cost: accessCostOf('encoded', length, mapping.digits) });
		}
		candidates.push({ type: 'embedded', implement: 'divided',
			cost: accessCostOf('embedded.divided', length) });
		// Fewest instructions first
		candidates.sort((x, y) => x.cost - y.cost);
		const affordable = candidates.find(c => c.cost <= budget);
		if (affordable) return { ...affordable, reason: 'out of memory' };
		// Nothing fits the budget either: instructions matter more than memory
		return { ...candidates[0], reason: 'budget exhausted, instructions take priority' };
	}

	/*
	`#pragma optimize(array)` asks for the cheapest total, not merely for a
	layout that happens to fit. Setup, every dynamic access and the memory the
	traditional layout occupies are all priced; the access count comes from a
	whole-program scan, so `a[i]` inside a loop counts the same as it always
	did (the loop weight is deliberately left out for now).
	*/
	const accessCount = Math.max(0, Number(info.accessCount) || 0);
	const constantAccessCount = Math.max(0, Number(info.constantAccessCount) || 0);
	const memoryWeight = Number.isFinite(info.memoryWeight)
		? info.memoryWeight : 0.25;
	const initialized = values ? Math.min(values.length, length) : 0;
	const candidates = [];
	const add = (type, implement, kind, extra = {}) => {
		const cost = setupCostOf(kind, initialized)
			+ accessCount * accessCostOf(kind, length, extra.digits)
			+ constantAccessCount * constantAccessCostOf(kind)
			+ ((kind === 'traditional') ? cells * memoryWeight : 0);
		candidates.push({ type, implement, cost, ...extra });
	};

	if (cells <= memory && length > 0) add('traditional', null, 'traditional');
	/*
	Automatic lookup is only safe for a CONSTANT array whose initial values are
	really content ids. A mutable lookup array stores content names, not
	arbitrary numbers, so choosing it automatically would change what the
	program means.
	*/
	const lookupValuesOk = !values || values.every(value => {
		const number = Number(value);
		return Number.isInteger(number) && number >= 0 && number < (lookupNames?.length ?? 0);
	});
	if (isConst && version >= 150 && lookupCapable && lookupNames
		&& lookupNames.length >= length && lookupValuesOk) {
		add('embedded', 'lookup', 'embedded.lookup');
	}
	if (version >= 150 && isConst && singleCell) {
		const mapping = buildEncodedMapping(values ?? new Array(length).fill(0));
		add('encoded', null, 'encoded', { digits: mapping.digits });
	}
	if (length > 0) add('embedded', 'divided', 'embedded.divided');

	if (candidates.length === 0) {
		return { type: 'traditional', implement: null, reason: 'memory available' };
	}
	candidates.sort((x, y) => x.cost - y.cost);
	const chosen = candidates[0];
	return {
		type: chosen.type,
		implement: chosen.implement,
		reason: 'automatic cost model',
		cost: chosen.cost
	};
}

/**
 * Turn the string given to `array(...)` into a style.
 *
 * @param {string?} text
 * @returns {{type: string, implement: string?, reason: string}?}
 */
export function normalizeImplementation(text) {
	if (!text) return null;
	const name = String(text).trim();
	/*
	`embedded_lookup_unit` (and _item / _liquid / _block) name the table
	outright, instead of letting the compiler guess. That matters across two
	processors: both sides have to agree on which table the names come from.
	*/
	if (name.startsWith('embedded_lookup_')) {
		const category = CATEGORY_ALIASES[name.slice('embedded_lookup_'.length)];
		if (category) return { type: 'embedded', implement: 'lookup', reason: 'requested', category };
	}
	switch (name) {
		case 'traditional': return { type: 'traditional', implement: null, reason: 'requested' };
		case 'embedded': return { type: 'embedded', implement: null, reason: 'requested' };
		case 'embedded_divided': return { type: 'embedded', implement: 'divided', reason: 'requested' };
		case 'embedded_lookup': return { type: 'embedded', implement: 'lookup', reason: 'requested' };
		case 'encoded': return { type: 'encoded', implement: null, reason: 'requested' };
		default: return null;
	}
}


/**
 * Build the array representation described by a style.
 *
 * @param {Globals} glob
 * @param {{type: string, implement: string?}} style
 * @param {object} options
 * @param {PointerRet?} [options.pointer] For the traditional layout
 * @param {TypeInfo?} [options.type] The array type
 * @param {number} [options.length]
 * @param {string} [options.baseName] Element register prefix
 * @param {string} [options.category] item | liquid | unit | building
 * @param {string[]} [options.names] Register names for `lookup`
 * @param {number[]} [options.values] Contents for `encoded`
 * @returns {ArrayRet}
 */
export function arrayRetOf(glob, style, options = {}) {
	const type = options.type ?? null;
	const length = options.length ?? 0;
	if (!style || style.type === 'traditional') {
		if (!options.pointer) {
			throw new InfrastructureNotImplementedExpection('traditional array without a pointer');
		}
		return new TraditionalArrayRet(glob, options.pointer, type, length);
	}
	if (style.type === 'encoded') {
		const values = options.values ?? new Array(length).fill(0);
		/*
		When the compiler chose `encoded`, a small polynomial or a packed
		bitmask is better served than a string table. An explicit
		`array("encoded", ...)` keeps its string table: that is what the
		program asked for (see t30).
		*/
		if (options.allowFormula === true) {
			const plan = compactConstantArrayPlan(values);
			if (plan?.kind === 'formula') {
				return new FormulaArrayRet(glob, values, type, plan.formula);
			}
			if (plan?.kind === 'packed') {
				return new PackedArrayRet(glob, values, type, plan.packed);
			}
		}
		// `reason === 'requested'`: the program named this implementation, so the
		// string table may not be replaced by a `select` chain
		return new EncodedArrayRet(glob, values, type,
			null, style.reason === 'requested');
	}
	// style.type === 'embedded'
	if (style.implement === 'lookup') {
		const names = options.names ?? [];
		const category = style.category ?? options.category ?? 'item';
		return new LookupArrayRet(glob, category, names, type, options.deviceReg ?? null);
	}
	// 'divided', or 'embedded' left unspecified
	return new DividedArrayRet(glob, options.baseName ?? '__divided', type, length);
}

/* ------------------------------------------------------------------ *
 * Factories & bridge with the legacy attribute-based Instruction
 * ------------------------------------------------------------------ */

/**
 * Which value class should be used for a given type.
 * @param {Globals} glob
 * @param {TypeInfo?} type
 */
export function valueClassOf(glob, type) {
	if (!type || !type.isTypeInfo) return BasicRet;
	if (type.kind === 'pointer' || type.kind === 'array') {
		return RefPointerRet;
	}
	if (type.kind === 'struct' || type.kind === 'union') {
		// Registry structs live in registers (one variable per member); the others
		// are laid out in memory and referred to through a pointer.
		return type.isRegStruct() ? RegistryStructRet : StructRefRet;
	}
	if (glob.semantic.isLogicalType(type.name)) {
		if (type.name === 'bool') return BoolRet;
		if (['float', 'double'].includes(type.name)) return FloatRet;
		return IntRet;
	}
	switch (type.name) {
		case 'content_t': return ContentRet;
		case 'device': return DeviceRet;
		case 'null_t': return NullRet;
		case 'char': return BasicRet;
		default: return BasicRet;
	}
}

/**
 * Build the reference (LValue) of a symbol: something you can get() and set().
 * This centralizes what used to be `generateSymbolRead` / `generateSymbolWrite`.
 * @param {Globals} glob
 * @param {SymbolEntry} symbol
 * @returns {VariableRet}
 */
/**
 * The building that owns a fixed memory array, when the whole array lies in
 * one block.
 *
 * The normal pointer still carries the block *number*; this is an extra fact
 * that lets a hot scalar access skip the `getlink` on every read/write. It is
 * only safe when the allocation does not cross a block boundary.
 *
 * @param {Globals} glob
 * @param {SymbolEntry} symbol
 * @returns {string?}
 */
export function fixedStorageBuildingAlias(glob, symbol) {
	const location = symbol?.memoryLocation ?? null;
	if (!location) return null;
	const block = glob.memory?.memoryBlocks?.[location.block] ?? null;
	if (!block) return null;
	const type = symbol?.myType?.() ?? null;
	const size = Number(symbol.size ?? type?.size) || 0;
	if (size <= 0 || location.position + size > block.size) return null;
	return block.name;
}

/**
 * A fixed array's block, regardless of element shape. This is the address
 * alias used for `&a[i]` and shared-pointer serialization; the stricter
 * native-block decision below additionally requires scalar elements.
 *
 * @param {Globals} glob
 * @param {SymbolEntry} symbol
 * @returns {string?}
 */
export function fixedArrayStorageAlias(glob, symbol) {
	const type = symbol?.myType?.() ?? null;
	if (!type || type.kind !== 'array') return null;
	return fixedStorageBuildingAlias(glob, symbol);
}

export function fixedBuildingAliasOf(glob, symbol) {
	const type = symbol?.myType?.() ?? null;
	if (!type || type.kind !== 'array') return null;
	if (symbol.isRemote === true || symbol.arrayAliasOf) return null;
	/*
	Only single-cell scalar elements: a pointer element is read as two words
	and must deserialize its block, and an aggregate element may contain one.
	*/
	const element = type.pointerTo ?? null;
	if (!element || !['basic', 'device', 'null', 'null_t'].includes(element.kind)
		|| (typeof element.isPointerImpl === 'function' && element.isPointerImpl())) {
		return null;
	}
	const location = symbol.memoryLocation ?? null;
	if (!location) return null;
	const block = glob.memory?.memoryBlocks?.[location.block] ?? null;
	if (!block) return null;
	const size = Number(symbol.size ?? type.size) || 0;
	if (size <= 0 || location.position + size > block.size) return null;
	return block.name;
}

export function symbolRef(glob, symbol) {
	const assembly = symbol.getAssemblySymbol();
	const type = symbol.myType();

	/*
	A `remote` variable: the value lives in another processor, so the symbol
	itself is only a binding (device + name) and reading it emits a `read`.
	*/
	if (symbol.isRemote) {
		const devReg = remoteDeviceRegOf(assembly);
		const nmReg = remoteNameRegOf(assembly);
		/*
		`int *remote q`: the pointer is stored over there, so what is reached
		by name is the pair `q_block` / `q_pos`.
		*/
		if (symbol.remoteStored === true && (symbol.remoteName ?? symbol.remoteTarget)) {
			const ret = new RemoteStoredPointerRet(glob, devReg,
				symbol.remoteName ?? symbol.remoteTarget.getAssemblySymbol(), type, [],
				symbol.remoteStoredByName === true);
			ret.setAttribute('relevantSymbol', symbol);
			ret.setAttribute('relevantSymbolRead', symbol);
			ret.setAttribute('isSymbolic', true);
			return ret;
		}
		/*
		A remote ARRAY: the elements are registers of the other processor.
		*/
		if (type && type.kind === 'array' && (symbol.remoteName ?? symbol.remoteTarget)) {
			/*
			A remote array whose elements are named after a lookup table: the
			names are the same on both sides (they come from the game), so all
			that changes is the final `read` / `write`.
			*/
			const targetImpl = symbol.requestedArrayImplementation
				?? symbol.remoteTarget?.requestedArrayImplementation ?? null;
			if (targetImpl && targetImpl.startsWith('embedded_lookup_')) {
				const wanted = CATEGORY_ALIASES[targetImpl.slice('embedded_lookup_'.length)] ?? 'item';
				/*
				Only the first `length` names belong to this array: the rest
				would make it look longer than it is. (The elements are named
				after CONTENTS -- `copper`, `lead`, ... -- which are bare names,
				not `g:.` variables, so no declaration of ours has to exist on
				the other side for them.)
				*/
				const all = (glob.semantic?.contentTable?.namesOf?.(
					wanted === 'building' ? 'block' : wanted) ?? []).map(n => n.replace(/^@/, ''));
				const length = arrayLengthOfType(type);
				const names = (length > 0 && length < all.length) ? all.slice(0, length) : all;
				const ret = new LookupArrayRet(glob, wanted, names, type, devReg);
				ret.setAttribute('relevantSymbol', symbol);
				ret.setAttribute('relevantSymbolRead', symbol);
				ret.setAttribute('isSymbolic', true);
				return ret;
			}
			const ret = new RemoteArrayRet(glob, devReg,
				symbol.remoteName ?? symbol.remoteTarget.getAssemblySymbol(), type,
				arrayLengthOfType(type));
			ret.setAttribute('relevantSymbol', symbol);
			ret.setAttribute('relevantSymbolRead', symbol);
			ret.setAttribute('isSymbolic', true);
			return ret;
		}
		/*
		`remote struct pt *p`: the target is a struct, so the pointer carries
		the name of every member (see RemoteStructPointerRet).
		*/
		if (type && type.kind === 'pointer' && (type.pointerTo?.kind === 'struct'
			|| type.pointerTo?.kind === 'union')
			&& glob.generator?.structNamePointerAllowed?.(type.pointerTo)) {
			const ret = new RemoteStructPointerRet(glob, devReg, assembly, type);
			ret.setAttribute('relevantSymbol', symbol);
			ret.setAttribute('relevantSymbolRead', symbol);
			ret.setAttribute('isSymbolic', true);
			ret.setAttribute('disallowReplacement', true);
			return ret;
		}
		const value = (type && type.kind === 'pointer')
			? new RemotePointerRet(glob, devReg, nmReg, type)
			: new RemoteSlotRet(glob, devReg, nmReg, type);
		value.setAttribute('relevantSymbol', symbol);
		value.setAttribute('relevantSymbolRead', symbol);
		value.setAttribute('isSymbolic', true);
		return value;
	}

	if (symbol.isAutoDevice) {
		return new DeviceRet(glob, [], assembly, type, false);
	}

	// Structs and unions
	if (type && type.isTypeInfo && ['struct', 'union'].includes(type.kind)) {
		if (type.isPointerImpl()) {
			/*
			The object's DATA address is the live `X_block` / `X_pos` pair for
			an allocated object (global, static, compound literal). A local
			object in the frame gets that pair through `X.__pointer` instead, so
			only an unallocated one uses the slot. Treating the slot itself as
			the data base made `&s` and `s.m` step the two-word slot rather than
			the cells the object actually occupies.
			*/
			const base = symbol.accessThroughPointer && !symbol.memoryLocation
				? `${assembly}.__pointer` : assembly;
			return new StructRefRet(glob, [], base, type, false, symbol);
		}
		// Registry struct: the members are `X.member` registers
		const reg = new RegistryStructRet(glob, [], assembly, type, false, symbol);
		reg.setAttribute('isSymbolic', true);
		reg.setAttribute('relevantSymbol', symbol);
		reg.setAttribute('relevantSymbolRead', symbol);
		reg.setAttribute('disallowReplacement', true);
		reg.setAttribute('isTemporary', symbol.isVirtualSymbol);
		return reg;
	}

	/*
	Pointers that store the NAME of what they point at. `forcedNamePointer`
	is `byname(&c)`: the same representation, asked for explicitly.
	*/
	/*
	A pointer to a struct may carry the NAME of every member: one register per
	member instead of a block/offset pair.
	*/
	/*
	`remote int *p` -- the POINTEE is remote, so the pointer is the pair
	(processor, name) rather than (block, offset). Reading it as the latter is
	what made `remote int *p2 = &rs;` emit `p2_block`, a register that was never
	assigned.
	*/
	if (!symbol.isRemote && type && type.kind === 'pointer'
		&& (type.pointerTo?.qualifiers ?? []).includes('remote')
		&& !symbol.accessThroughPointer && !symbol.needMemoryAllocation) {
		const ret = new RemotePointerRet(glob, remoteDeviceRegOf(assembly),
			remoteNameRegOf(assembly), type, []);
		ret.setAttribute('relevantSymbol', symbol);
		ret.setAttribute('relevantSymbolRead', symbol);
		ret.setAttribute('isSymbolic', true);
		ret.setAttribute('disallowReplacement', true);
		return ret;
	}

	const explicitStructName = isNamePointerType(type) || symbol.forcedNamePointer === true;
	if (type && type.kind === 'pointer'
		&& glob.generator?.structNamePointerAllowed?.(type.pointerTo, explicitStructName)
		&& (symbol.usesNamePointer === true || symbol.forcedNamePointer === true
			|| symbol.addressedByName === true)) {
		const ret = new NameStructPointerRet(glob, [], assembly, type, symbol.isVirtualSymbol);
		ret.setAttribute('isSymbolic', true);
		ret.setAttribute('relevantSymbol', symbol);
		ret.setAttribute('relevantSymbolRead', symbol);
		ret.setAttribute('disallowReplacement', true);
		ret.setAttribute('isTemporary', symbol.isVirtualSymbol);
		return ret;
	}

	if (symbol.usesNamePointer === true || symbol.forcedNamePointer === true) {
		const ret = new NamePointerRet(glob, [], assembly, type, symbol.isVirtualSymbol, null);
		ret.setAttribute('isSymbolic', true);
		ret.setAttribute('relevantSymbol', symbol);
		ret.setAttribute('relevantSymbolRead', symbol);
		ret.setAttribute('disallowReplacement', true);
		ret.setAttribute('isTemporary', symbol.isVirtualSymbol);
		return ret;
	}

	// Pointer-like values (pointer / array): the value *is* a pointer
	if (symbol.implementAsPointer) {
		/*
		An array is delivered BY REFERENCE: its value IS the address held in
		`X_block` / `X_pos`. Reading it out of `X.__pointer` instead treats the
		array's own data as a pointer, which is what broke `&a[1]`.
		*/
		if (symbol.accessThroughPointer && !(type && type.kind === 'array')) {
			const fixed = symbol.memoryRef();
			return new MemPointerRet(glob, [], `${assembly}.__pointer`, type, false, fixed, symbol);
		}
		const alias = fixedArrayStorageAlias(glob, symbol);
		const nativeAlias = fixedBuildingAliasOf(glob, symbol);
		/*
		If the array never escapes, its `_block` register can hold the
		building itself. Escaping arrays keep the numeric ABI: a pointer
		variable, a call argument or `&a` may be stored or passed where a
		numeric block id is still expected.
		*/
		const nativeBlock = nativeAlias && !symbol.arrayEscapes
			&& !symbol.isExtern && !symbol.nativeBlockUnsafe
			&& glob.generator?.arrayValueEscapes?.(symbol.name) !== true
			? nativeAlias : null;
		const ret = new RefPointerRet(glob, [], assembly, type, symbol.isVirtualSymbol,
			alias, nativeBlock !== null || isSharedPointerType(type));
		ret.setAttribute('isSymbolic', true);
		ret.setAttribute('relevantSymbol', symbol);
		ret.setAttribute('relevantSymbolRead', symbol);
		ret.setAttribute('isNearPointer', symbol.isNearPointer);
		ret.setAttribute('disallowReplacement', true);
		ret.setAttribute('isTemporary', symbol.isVirtualSymbol);
		return ret;
	}

	// Ordinary values stored in memory
	if (symbol.accessThroughPointer) {
		const fixed = symbol.memoryLocation;
		return new MemoryRefRet(glob, [], `${assembly}.__pointer`, type, false, fixed, symbol);
	}

	// Ordinary values in registers
	const ret = valueClassOf(glob, type).create
		? valueClassOf(glob, type).create(glob, [], assembly, type, symbol.isVirtualSymbol, symbol)
		: new (valueClassOf(glob, type))(glob, [], assembly, type, symbol.isVirtualSymbol);
	ret.setAttribute('isSymbolic', true);
	ret.setAttribute('relevantSymbol', symbol);
	ret.setAttribute('relevantSymbolRead', symbol);
	ret.setAttribute('disallowReplacement', true);
	ret.setAttribute('isTemporary', symbol.isVirtualSymbol);
	ret.setAttribute('isNearPointer', symbol.isNearPointer);
	if (symbol.namePointersOnly === true) ret.setAttribute('namePointersOnly', true);
	return ret;
}

/**
 * Wrap a legacy `Instruction` (attribute based) into the object oriented world.
 * Used while the refactoring is in progress, and for every non-refactored visitor.
 * @param {Globals} glob
 * @param {Instruction} inst
 * @param {TypeInfo?} type
 * @returns {VariableRet}
 */
/**
 * Is this mlog operand an immediate constant rather than a name?
 * @param {string?} text
 * @returns {boolean}
 */
export function isImmediateName(text) {
	if (text === null || text === undefined || text === '') return true;
	if (/^-?[0-9]+(\.[0-9]+)?$/.test(text)) return true;	// numeric literal
	if (text[0] === '@') return true;						// @copper & friends
	if (text[0] === '"') return true;						// string literal
	return ['null', 'true', 'false'].includes(text);
}

/**
 * Build the Ret described by a legacy instruction. Shared by `ExportRet` and by the
 * "protected name" path.
 * @param {Globals} glob
 * @param {Instruction} inst
 * @param {TypeInfo?} type
 * @param {number} width
 * @param {boolean} throughPointer
 * @param {boolean} temporary
 * @param {SymbolEntry?} relevant
 * @returns {VariableRet}
 */
function buildRet(glob, inst, type, width, throughPointer, temporary, relevant) {
	const fixed = relevant ? relevant.memoryLocation : null;
	if (throughPointer) {
		if (width >= 2) {
			return new MemPointerRet(glob, inst.instructions, inst.instructionReturn, type,
				temporary, fixed, relevant ?? null);
		}
		return new MemoryRefRet(glob, inst.instructions, inst.instructionReturn, type,
			temporary, fixed, relevant ?? null);
	}
	if (width >= 2) {
		const sourceKind = relevant?.myType?.()?.kind ?? null;
		const alias = (relevant && ['array', 'struct', 'union'].includes(sourceKind))
			? fixedStorageBuildingAlias(glob, relevant) : null;
		const ret = new RefPointerRet(glob, inst.instructions, inst.instructionReturn,
			type, temporary, alias, false);
		/*
		`near` lives on the pointer TYPE here (`memsp_near` returns
		`near* void`), so every value of that type has to keep stepping as an
		offset. The generator's legacy Instruction path does not read the type,
		which used to leave the flag behind and send `p[i]` through the block
		chain.
		*/
		ret.setAttribute('isNearPointer', type?.isNear?.() === true
			|| inst.getAttribute?.('isNearPointer') === true
			|| relevant?.isNearPointer === true);
		/*
		A shared pointer normally keeps its building in `_block`, even when it
		passes through the legacy Instruction path.
		*/
		if (isSharedPointerType(type)) ret.blockIsBuilding = true;
		return ret;
	}
	if (type && type.isTypeInfo && ['struct', 'union'].includes(type.kind)) {
		return new StructRefRet(glob, inst.instructions, inst.instructionReturn, type,
			temporary, relevant ?? null);
	}
	return valueClassOf(glob, type).create(glob, inst.instructions, inst.instructionReturn, type, temporary);
}

export function ExportRet(glob, inst, type = null) {
	if (!inst) return new ImmediateRet(glob, 'null', type);
	if (inst instanceof RemoteStructRet || inst instanceof PackedStructRet) return inst.get();
	if (inst instanceof VariableRet) {
		if (inst.getAttribute?.('isPackedStructSlot') === true) {
			const packed = inst.get();
			return packed instanceof PackedStructRet ? packed.get() : packed;
		}
		return inst;
	}

	const attrs = name => inst.getAttribute(name);
	const relevant = attrs('relevantSymbol') ?? attrs('relevantSymbolRead');
	/*
	`volatile` means "this variable MUST live in memory", so a volatile value is
	always talked about THROUGH a pointer -- but a volatile *scalar* still occupies
	a single word. Legacy attributes:
	  isPointerAccess && width 1 : value in memory, one word   -> MemoryRefRet
	  isPointerAccess && width 2 : pointer value itself in mem -> MemPointerRet
	  isPointer       && width 2 : a pointer value             -> RefPointerRet
	*/
	const width = widthOfType(type);
	/*
	Whether the value is *really* reached through a pointer is decided by the SYMBOL,
	not by the type: a type qualifier (`volatile`) is inherited by intermediate
	results (e.g. `vg * 2` is still `volatile int`), but a temporary symbol holding
	that result is a plain register.
	*/
	const throughPointer = relevant
		? (relevant.accessThroughPointer === true)
		: (attrs('isPointerAccess') === true);
	// `isTemporary` gets lost through Instruction.concat_returns (it is not part of its
	// transfer list), so fall back to the symbol itself.
	const temporary = attrs('isTemporary') === true
		|| (relevant ? relevant.isVirtualSymbol === true : false);

	/*
	`disallowReplacement` in the legacy system only means "my name must not be
	substituted by a template". A constant therefore really is an immediate value,
	but a *variable* carrying that flag is still a perfectly ordinary reference --
	it just may not be renamed.
	*/
	if (attrs('disallowReplacement')) {
		if (isImmediateName(inst.instructionReturn)) {
			return new ImmediateRet(glob, inst.instructionReturn, type ?? inst.type, attrs('builtinConstant') === true);
		}
		const protectedValue = buildRet(glob, inst, type, width, throughPointer, temporary, relevant);
		/*
		`disallowReplacement` is NOT the rename gate: producers write it for
		every storage/view reference ("my name must not be substituted"), while
		directly built values (`&a`, an array handle) are `temporary` and are
		meant to be renamed. The rename gate is this separate flag, and the
		mentions check in `VariableRet.canRename`.
		*/
		protectedValue.setAttribute('disallowRename', true);
		protectedValue.setAttribute('isSymbolic', true);
		return protectedValue;
	}
	return buildRet(glob, inst, type, width, throughPointer, temporary, relevant);
}


