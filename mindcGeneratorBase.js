/*
 * The code-generation back end: the instruction classes (re-exported from
 * `mindcInstruction.js`, which is where they are defined and why) followed by
 * function registration, memory blocks and the memory manager.
 *
 * The split is not cosmetic. This module and `mindcSemantic.js` import each
 * other, so either one can be only part-way through its own body when the
 * other runs; anything declared at module scope that depends on a binding
 * from the other is then reading the temporal dead zone. `VariableRet` in
 * `mindcInfrastructure.js` reads `Instruction` that way, so `Instruction`
 * lives in a module that is in no cycle. See `mindcInstruction.js`.
 *
 * `SymbolEntry` below is the one dependency on `mindcSemantic.js`, and it is
 * a run time one: `FunctionRegisterer` makes the compiler's own stack
 * symbols, and nothing here reads it while the module body runs.
 */

import { SymbolEntry } from "./mindcSemantic.js";
import {
	Instruction, InstructionBuilder, InstructionReferrer, InstructionReferrerException,
	SingleInstruction, EmptyInstruction
} from "./mindcInstruction.js";
import { buildSharedLayout } from "./mindcSharedLayout.js";

/* Kept importable from here, so the two halves stay one thing to import. */
export {
	Instruction, InstructionBuilder, InstructionReferrer, InstructionReferrerException,
	SingleInstruction, EmptyInstruction
};

// Combine logical components
// (TODO)

// Register function and generate corresponding function declaration
// Notice that function positions are recorded by variables
// (for more flexible jumpers)
/**
 * @typedef {{body: Instruction, scope: Scope, preservedStack: SymbolEntry,
 * 			stackSymbols: SymbolEntry[], stackTotal: number, specialBuiltin: boolean, recursive: boolean | undefined, calls: number}} functionInfo
 */
/**
 * How much stack a symbol needs in a recursive function.
 *
 * An ordinary symbol needs room for its value. A POINTER-VALUED one
 * (`implementAsPointer` without `accessThroughPointer`: an array, or a pointer)
 * needs two words *more*: its value is the pair `X_block` / `X_pos`, and that
 * pair lives in registers, so a nested call would overwrite it. The extra two
 * words are the slot `X.__pointer` where the pair is stashed and restored.
 *
 * @param {SymbolEntry} symbol
 * @returns {number}
 */
export function stackFrameSizeOf(symbol) {
	return (symbol.size != null) ? symbol.size : 0;
}
/**
 * Whether the symbol's value has to be written to (and read back from) a save
 * slot when a recursive call happens.
 *
 * A symbol whose value *is* an address into the frame (`implementAsPointer`
 * without `accessThroughPointer`: an array, say) needs nothing: after the frame
 * pointer has been rolled back, walking the frame again yields exactly the same
 * address. Everything else lives in a register that the nested call overwrites,
 * so it has to be saved.
 *
 * @param {SymbolEntry} symbol
 * @returns {boolean}
 */
export function needsSaveSlot(symbol) {
	/*
	Only an ARRAY / STRUCT / UNION is laid out inside the frame: its `X_block` /
	`X_pos` *are* its address, so walking the frame again reproduces them
	exactly. A POINTER symbol is different -- its two words hold a VALUE (the
	thing it points at), which is not recoverable and must be saved.
	*/
	const kind = symbol.myType?.()?.kind ?? null;
	/*
	A local VLA's data lives in a runtime-sized frame region, so its
	`_block` / `_pos` cannot be re-derived by walking the static frame after a
	nested call. Keep the pair in a save slot, like a pointer value.
	(A VLA *parameter* is a pointer too, but it is not a frame allocation and
	the caller's value is not overwritten; it is handled separately.)
	*/
	if (symbol.isVLA === true && symbol.kind !== 'parameter') return true;
	/*
	An array's value IS its address, so walking the frame reproduces it -- even
	when the array is marked "accessed through a pointer" (taking `&a[1]` does
	that), `X.__pointer` is only a slot for that address, not the data itself.
	*/
	if (kind === 'array') return false;
	if (['struct', 'union'].includes(kind) && !symbol.accessThroughPointer) return false;
	return true;
}

/**
 * Read or write the cell that `outputPointerForwardCall(..., doSet = false)`
 * left behind.
 *
 * That call leaves its result in `__ptrblock` / `__ptrpos` -- note there is NO
 * underscore before "block". `outputPointerFetchOf('__ptr', ...)` would look
 * for `__ptr_block` / `__ptr_pos`, which nothing ever writes, so the advanced
 * address has to be used through these helpers instead.
 *
 * @param {string} data
 * @returns {Instruction}
 */
export function readAtAdvancedPointer(data) {
	return InstructionBuilder.reads(data, '__ptrblock', '__ptrpos');
}

/**
 * @param {string} data
 * @returns {Instruction}
 */
export function writeAtAdvancedPointer(data) {
	return InstructionBuilder.writes(data, '__ptrblock', '__ptrpos');
}

/**
 * What to do when the stack cannot grow any further.
 *
 * @param {string|boolean|undefined} stackCheck
 * @returns {Instruction[]}
 */
function overflowHandlerOf(stackCheck) {
	if (typeof stackCheck === 'string' && stackCheck.length > 0) {
		return callHandlerOf(stackCheck);
	}
	if (stackCheck && typeof stackCheck === 'object'
		&& typeof stackCheck.message === 'string') {
		/*
		A caller that is not the stack wants its own message: running off the
		end of the configured memory from `memsp` is not a stack overflow and
		saying so sends the reader looking in the wrong place.
		*/
		return [
			InstructionBuilder.set('__error', `"${stackCheck.message}"`),
			InstructionBuilder.stop()
		];
	}
	if (stackCheck === false) {
		/*
		`#pragma stackcheck()`: the walker does not WATCH for overflow -- no
		message is written to `__error` and no handler is called, running out
		is the program's own contract violation. But it still stops cleanly at
		the end of the chain instead of crossing into `next block = -1` and
		reading through the null link (that trap is what "no check" used to
		produce).
		*/
		return [
			InstructionBuilder.end()
		];
	}
	return [
		// Nothing is printed: whether a message board is connected is unknown
		InstructionBuilder.set('__error', '"stack overflow"'),
		InstructionBuilder.end()
	];
}

/**
 * Call `handler` and then leave the walker, whatever it returned.
 *
 * The frame being allocated is half-consumed when the chain ends (the next
 * block was read and is unusable), so there is nowhere safe to continue it.
 * The handler therefore returns straight into the `end` that follows: the
 * handler reports, and the walker stops. (`@counter` reads as the NEXT
 * instruction here, so `op add __stackpos @counter 1` from instruction N
 * points the handler's return address at N+2 -- the `end`.)
 *
 * @param {string} handler
 * @returns {Instruction[]}
 */
function callHandlerOf(handler) {
	return [
		InstructionBuilder.op('add', '__stackpos', '@counter', 1),
		InstructionBuilder.set('@counter', '_' + handler),
		InstructionBuilder.end()
	];
}

export class FunctionRegisterer {
	/**
	 * 
	 * @param {MemoryManager} memoryObject 
	 */
	constructor(memoryObject, stackCheck = undefined, stackUnderflow = undefined, sharedIdMode = 'auto') {
		this.stackCheck = stackCheck;
		this.stackUnderflow = stackUnderflow;
		this.sharedIdMode = sharedIdMode;
		this.sharedIdHelpersEnabled = false;
		/**
		 * @type {Map<string, functionInfo>}
		 */
		this.functionCollection = new Map();
		this.callerId = 0;
		this.memoryObject = memoryObject;

		if (this.memoryObject.memoryBlocks.length > 0) {
			/*
			All three are registered as removable: a program whose functions keep
			nothing on the stack never calls them, and they are then dropped
			instead of being emitted as dead code.
			*/
			memoryObject.outputPointerForwardFunction(this, '__stackframe_forward', '__stackframe_', true, stackCheck);
			memoryObject.outputPointerBackwardFunction(this, '__stackframe_backward', '__stackframe_', true, stackUnderflow);
			memoryObject.outputNearFitFunction(this, '__nearFit', '__ptr', true, stackCheck);
		}
		/*
		Shared pointers travel through a different chain: the slots hold
		program-level stable ids rather than local link ids. Register the
		walkers up front (they are removable, so an unused one costs nothing)
		before any body can call them.
		*/
		if (memoryObject.memoryBlocks.some(block => block.role === 'shared')) {
			memoryObject.outputSharedPointerForwardFunction(this,
				'__sharedPointerForward', '__ptr', true);
			memoryObject.outputSharedPointerBackwardFunction(this,
				'__sharedPointerBackward', '__ptr', true);
		}
		const blockCount = memoryObject.memoryBlocks.filter(block => block.role === 'shared').length;
		const helperMode = sharedIdMode === 'on'
			|| (sharedIdMode !== 'off' && blockCount >= 4);
		if (helperMode && blockCount > 0) {
			this.outputSharedIdFunctions(memoryObject);
		}
	}
	
	// stackSymbols are symbol entries
	/**
	 * 
	 * @param {string} name 
	 * @param {Instruction} body 
	 * @param {Scope} scope The scope should be function scope
	 * @param {List<SymbolEntry>} stackSymbols 
	 * @param {string[]} [givenStackSymbols=[]] 
	 * @param {boolean} [recursive=false] 
	 * @param {boolean} [specialBuiltin=false] 
	 * @param {boolean} [removable=false] 
	 * @remark These two symbols won't be analyzed, so they're safe
	 */
	/**
	 * Recompute every stack symbol's frame offset after the symbol list
	 * changes (temporaries are appended during body generation).
	 * @param {any} func
	 */
	refreshStackOffsets(func) {
		let offset = 0;
		(func.stackSymbols ?? []).forEach(symbol => {
			symbol.stackOffset = offset;
			offset += stackFrameSizeOf(symbol);
		});
		func.stackTotal = offset;
	}

	/**
	 * Stable-id mapping helpers for larger memory configurations.
	 *
	 * The inline form emits one select per block at every mapping site. Above a
	 * few blocks it is shorter to emit the chain once and call it. The helpers
	 * use fixed registers and need no stack frame.
	 *
	 * @param {MemoryManager} memoryObject
	 */
	outputSharedIdFunctions(memoryObject) {
		const blocks = (memoryObject.memoryBlocks ?? [])
			.filter(block => block.role === 'shared');
		if (blocks.length === 0) return;
		const toBuilding = new Instruction([
			InstructionBuilder.set('__shared_building', 'null')
		]);
		for (const block of blocks) {
			toBuilding.concat(InstructionBuilder.select('__shared_building', 'equal',
				'__shared_id', String(block.stableId ?? 0), block.name,
				'__shared_building'));
		}
		this.addFunction('__sharedIdToBuilding', toBuilding, null, [], true, false, true);

		const toId = new Instruction([
			InstructionBuilder.set('__shared_id_out', '0')
		]);
		for (const block of blocks) {
			toId.concat(InstructionBuilder.select('__shared_id_out', 'equal',
				'__shared_building', block.name, String(block.stableId ?? 0),
				'__shared_id_out'));
		}
		this.addFunction('__sharedBuildingToId', toId, null, [], true, false, true);
		this.sharedIdHelpersEnabled = true;
	}

	addFunction(name, body, scope = null, givenStackSymbols = [], specialBuiltin = false, recursive = false, removable = false, selfReturning = false) {
		if (recursive) {
			specialBuiltin = false;
		}
		let stackSymbols = [ ...givenStackSymbols ];
		if (recursive) {
			stackSymbols.push(new SymbolEntry('__stackpos', '__builtin_int', scope, 'variable', null, 1));
		}
		let preservedStack = null;
		// Meaningless:
		if (scope) {
			preservedStack = new SymbolEntry('__preserved_stackpos', '__builtin_int', scope, 'variable', null, 1);
			scope.addSymbol(preservedStack);
			// Otherwise, you have to manually guarantee that you won't modify stackpos inside!
		}
		const info = {
			body: body,
			scope: scope,
			preservedStack: preservedStack,
			stackSymbols: stackSymbols,
			stackTotal: 0,
			specialBuiltin: specialBuiltin,
			recursive: recursive,
			selfReturning: selfReturning === true,
			calls: removable ? 0 : 1
		};
		this.refreshStackOffsets(info);
		this.functionCollection.set(name, info);
	}

	/**
	 * @param {MemoryManager} memoryObject The manager shall be after heap memory allocation
	 * @remark This adds stack initializer, etc.
	 */
	getSystemInitializer(memoryObject) {
		const memoryState = memoryObject.currentState();
		const header = memoryState.getAssignmentInstruction('__stackframe');
		return header;
	}

	/**
	 * Get stack storage of the function.
	 * WHEN CALLING THIS, IT IS ASSUMED THAT all relevant symbols in the function are "accessThroughPointer".
	 * @param {string} functionName 
	 * @todo
	 */
	getFunctionStackStorage(functionName) {
		const func = this.functionCollection.get(functionName);
		/**
		 * 
		 * @param {SymbolEntry} symbol 
		 * @returns {Instruction[]}
		 */
		const mapper = symbol => {
				if (symbol.name === '__stackpos') return [];
				if (!needsSaveSlot(symbol)) return [];	// Re-derived from the frame
				if (symbol.implementAsPointer) {
					return [
						this.memoryObject.outputPointerStorageOf(`${symbol.getAssemblySymbol()}.__pointer`, `${symbol.getAssemblySymbol()}_block`),
						this.memoryObject.outputPointerForwardCall(1, `${symbol.getAssemblySymbol()}.__pointer`, this, false, false),
						writeAtAdvancedPointer(`${symbol.getAssemblySymbol()}_pos`)
					];
				} else {
					return [this.memoryObject.outputPointerStorageOf(`${symbol.getAssemblySymbol()}.__pointer`, symbol.getAssemblySymbol())];
				}
				
			};
		return new Instruction(func.stackSymbols.flatMap(mapper));
	}
	
	getFunctionStackRollback(functionName) {
		const func = this.functionCollection.get(functionName);
		if (func?.hasDynamicStack) {
			const marker = '__vla_marker';
			const total = '__vla_marker_total';
			const result = new Instruction([
				InstructionBuilder.set(`${marker}_block`, '__stackframe_block'),
				InstructionBuilder.set(`${marker}_pos`, '__stackframe_pos')
			]);
			result.concat(this.memoryObject.outputPointerBackwardCall(1, marker, this, true));
			result.concat(this.memoryObject.outputPointerFetchOf(marker, total));
			result.concat(this.getFunctionCall('__stackframe_backward',
				new Map([['__step', total]]), null));
			return result;
		}
		const totalStackframeSize = func.stackTotal;
		return this.getFunctionCall('__stackframe_backward', new Map([['__step', totalStackframeSize]]), null);
	}

	/**
	 * Allocating heap memory for function symbols.
	 * @param {string} functionName 
	 * @param {boolean | null} [setStackpos=true] 
	 * @param {boolean} [noRecursive=false] 
	 * @returns {Instruction}
	 */
	getFunctionStackAssignment(functionName, setStackpos = true, noRecursive = false) {
		const dynamicSetStackpos = (setStackpos === null);
		/**
		 * @type {functionInfo}
		 */
		const func = this.functionCollection.get(functionName);
		const refFunction = func;
		let heapPreparation = new Instruction();
		let totalStackframeSize = 0;
		let stackPositionPointer = null;
		/*
		if (refFunction.specialBuiltin) {
			heapPreparation.concat(InstructionBuilder.set('__internal_stackpos', '__stackpos'));
		}
			*/
		refFunction.stackSymbols.forEach(symbol => {
			// So pointer-forward and -backward can't have stack symbols!
			totalStackframeSize += stackFrameSizeOf(symbol);
			const memFwdCall = this.getFunctionCall('__stackframe_forward', new Map([['__step', symbol.size]]), null);
			/*
			A `near` symbol must lie completely inside ONE block, so the frame is
			first walked forward to a position that can hold all of it. The walk
			lands on a stack overflow when no block is large enough.
			*/
			/*
			`near` on a POINTER variable describes the object it points at,
			not the two-word save slot that holds the value. Forcing the slot
			itself into one block is unnecessary -- and the padding that
			`__nearFit` may add is runtime-dependent, while the frame rollback
			uses a static total, so a near pointer slot could corrupt the frame.
			Only near ARRAYS / STRUCTS (whose own storage is the object) need
			the fit.
			*/
			if (symbol.isNearPointer === true
				&& symbol.myType?.()?.kind !== 'pointer') {
				const nearFit = this.getFunctionCall('__nearFit', new Map([
					['__ptrblock', '__stackframe_block'],
					['__ptrpos', '__stackframe_pos'],
					['__step', symbol.size]
				]), null);
				nearFit.concat(new Instruction([
					InstructionBuilder.set('__stackframe_block', '__ptrblock'),
					InstructionBuilder.set('__stackframe_pos', '__ptrpos')
				]));
				heapPreparation.concat(nearFit);
			}
			//memoryObject.outputPointerForwardCall(symbol.size, '__stackframe', this);
			// This has even taken array into account
			if (!needsSaveSlot(symbol)) {
				/*
				An array / struct / union: its two words ARE its address, so they
				are simply recomputed here. Everything else gets a save slot
				(`X.__pointer`) whose address is recorded the same way.
				*/
				heapPreparation.concat(new Instruction([
					InstructionBuilder.set(`${symbol.getAssemblySymbol()}_block`, '__stackframe_block'),
					InstructionBuilder.set(`${symbol.getAssemblySymbol()}_pos`, '__stackframe_pos')
				]));
			} else {
				heapPreparation.concat(new Instruction([
					InstructionBuilder.set(`${symbol.getAssemblySymbol()}.__pointer_block`, '__stackframe_block'),
					InstructionBuilder.set(`${symbol.getAssemblySymbol()}.__pointer_pos`, '__stackframe_pos')
				]));
			}
			
			heapPreparation.concat(memFwdCall);
			if (symbol.name === '__stackpos') {
				stackPositionPointer = symbol.getAssemblySymbol();
			}
		});

		const outSetStackpos = () => {
			let temp = new Instruction();
			if (func.preservedStack) {
				temp.concat(this.memoryObject.outputPointerStorageOf(`${stackPositionPointer}.__pointer`, func.preservedStack.getAssemblySymbol()));
			} else {
				temp.concat(this.memoryObject.outputPointerStorageOf(`${stackPositionPointer}.__pointer`, '__internal_stackpos'));
			}
			temp.concat(outInitDynamicStack());
			return temp;
		};
		/*
		A function with local VLAs reserves one marker cell at the top of its
		frame. The marker holds the runtime total (including itself). Each VLA
		declaration leaves a new marker after its data; the epilogue reads the
		last one and rolls back by it.
		*/
		const outInitDynamicStack = () => {
			if (!func.hasDynamicStack) return new Instruction();
			return new Instruction([
				this.memoryObject.outputPointerStorageOf('__stackframe',
					String(totalStackframeSize + 1)),
				this.getFunctionCall('__stackframe_forward',
					new Map([['__step', 1]]), null)
			]);
		};
		const outResetStackpos = () => {
			return this.getFunctionStackReset(functionName);
		};
		/*
		A POINTER parameter is read out of its save slot by the body
		(`MemPointerRet`), but the caller delivers it into its REGISTER pair.
		The frame allocation above only assigns the new slot's address; without
		this copy the body reads the previous frame's contents -- usually 0,
		which is block 0, the first link. Scalars do not need it: their value
		stays in the register and the slot is only a save area.
		*/
		const outPointerParameterStorage = () => {
			const out = new Instruction();
			refFunction.stackSymbols.forEach(symbol => {
				if (symbol.kind !== 'parameter') return;
				const type = symbol.myType?.() ?? null;
				if (!type || type.kind !== 'pointer') return;
				if (symbol.usesNamePointer === true || symbol.forcedNamePointer === true
					|| symbol.isRemote === true) return;
				if (!needsSaveSlot(symbol)) return;
				const name = symbol.getAssemblySymbol();
				out.concat(this.memoryObject.outputPointerStorageOf(
					`${name}.__pointer`, `${name}_block`));
				out.concat(this.memoryObject.outputPointerForwardCall(
					1, `${name}.__pointer`, this, false, false));
				out.concat(writeAtAdvancedPointer(`${name}_pos`));
			});
			return out;
		};

		if (dynamicSetStackpos) {
			const jumper = InstructionBuilder.jump('{set_stackpos_end}', 'equal', '__set_stackpos', 'false');
			const terminate = InstructionBuilder.jump('{set_stackpos_term}', 'always');
			heapPreparation.concat(jumper);
			heapPreparation.concat(outSetStackpos());
			heapPreparation.concat(outPointerParameterStorage());
			heapPreparation.concat(terminate);
			heapPreparation.concat(new InstructionReferrer(jumper, 'set_stackpos_end'));
			heapPreparation.concat(outResetStackpos());
			heapPreparation.concat(new InstructionReferrer(terminate, 'set_stackpos_term'));
		} else if (setStackpos) {
			if (!noRecursive) {
				heapPreparation.concat(outSetStackpos());
				heapPreparation.concat(outPointerParameterStorage());
			}
			else heapPreparation.concat(outInitDynamicStack());
		} else {
			heapPreparation.concat(outResetStackpos());
		}
				

		// End
		/*
		if (func.preservedStack) {
			const outSetStackpos = () => InstructionBuilder.set(func.preservedStack.getAssemblySymbol(), '__internal_stackpos');
			heapPreparation.concat(outSetStackpos());
			
			
			if (dynamicSetStackpos) {
				const jumper = InstructionBuilder.jump('{set_stackpos_end}', 'equal', '__set_stackpos', 'false');
				heapPreparation.concat(jumper);
				heapPreparation.concat(outSetStackpos());
				heapPreparation.concat(new InstructionReferrer(jumper, 'set_stackpos_end'));
			} else if (setStackpos) {
				
			}
			
			
		}
			*/
		return heapPreparation;
	}

	/**
	 * Restore the saved register values of a frame.
	 *
	 * Save-slot addresses must already be valid; the dynamic return path sets
	 * them from `frame start + stackOffset` before calling this.
	 *
	 * @param {string} functionName
	 * @returns {Instruction}
	 */
	getFunctionStackReset(functionName) {
		const func = this.functionCollection.get(functionName);
		if (!func) return new Instruction();
		const stackSymbol = func.stackSymbols.find(symb => symb.name === '__stackpos') ?? null;
		let temp = new Instruction();
		if (stackSymbol) {
			temp.concat(this.memoryObject.outputPointerFetchOf(
				`${stackSymbol.getAssemblySymbol()}.__pointer`,
				func.preservedStack
					? func.preservedStack.getAssemblySymbol() : '__internal_stackpos'));
		}
		func.stackSymbols.forEach(symb => {
			if (symb.name === '__stackpos') return;
			if (!needsSaveSlot(symb)) return;
			const name = symb.getAssemblySymbol();
			if (symb.implementAsPointer) {
				temp.concat(this.memoryObject.outputPointerFetchOf(
					`${name}.__pointer`, `${name}_block`));
				temp.concat(this.memoryObject.outputPointerForwardCall(
					1, `${name}.__pointer`, this, false, false));
				temp.concat(readAtAdvancedPointer(`${name}_pos`));
			} else {
				temp.concat(this.memoryObject.outputPointerFetchOf(
					`${name}.__pointer`, name));
			}
		});
		return temp;
	}

	/**
	 * Return from a nested call inside a function with local VLAs.
	 *
	 * Unlike the static path, this does NOT roll back and replay the static
	 * prologue. The caller's VLA data lives above the static frame, so replaying
	 * only the static symbols would leave `__stackframe` below the real top.
	 * Instead:
	 *   1. save the real top,
	 *   2. read the runtime total marker at top - 1,
	 *   3. walk back to the frame start,
	 *   4. rebuild every save-slot address from start + stackOffset,
	 *   5. restore the registers,
	 *   6. put __stackframe back at the real top.
	 *
	 * @param {string} functionName
	 * @returns {Instruction}
	 */
	getDynamicRollbackCall(functionName) {
		const func = this.functionCollection.get(functionName);
		const marker = '__vla_marker';
		const total = '__vla_marker_total';
		const topBlock = '__vla_top_block';
		const topPos = '__vla_top_pos';
		const result = new Instruction([
			InstructionBuilder.set(topBlock, '__stackframe_block'),
			InstructionBuilder.set(topPos, '__stackframe_pos'),
			InstructionBuilder.set(`${marker}_block`, '__stackframe_block'),
			InstructionBuilder.set(`${marker}_pos`, '__stackframe_pos')
		]);
		result.concat(this.memoryObject.outputPointerBackwardCall(1, marker, this, true));
		result.concat(this.memoryObject.outputPointerFetchOf(marker, total));
		/*
		`__stackframe_backward(total)` lands on the frame start. The VLA bytes
		above it are untouched; only the pointer moves.
		*/
		result.concat(this.getFunctionCall('__stackframe_backward',
			new Map([['__step', total]]), null));
		for (const symbol of func.stackSymbols) {
			if (!needsSaveSlot(symbol)) continue;
			const name = symbol.getAssemblySymbol();
			result.concat(InstructionBuilder.set(`${name}.__pointer_block`,
				'__stackframe_block'));
			result.concat(InstructionBuilder.set(`${name}.__pointer_pos`,
				'__stackframe_pos'));
			const offset = Number(symbol.stackOffset) || 0;
			if (offset > 0) {
				result.concat(this.memoryObject.outputPointerForwardCall(
					offset, `${name}.__pointer`, this, false, true));
			}
		}
		result.concat(this.getFunctionStackReset(functionName));
		result.concat(InstructionBuilder.set('__stackframe_block', topBlock));
		result.concat(InstructionBuilder.set('__stackframe_pos', topPos));
		return result;
	}

	/**
	 * 
	 * @param {string} functionName
	 * @returns {Instruction}
	 * @remarks This rollback is also used for default function returning!
	 */
	getRollbackCall(functionName) {
		const func = this.functionCollection.get(functionName);
		if (func?.hasDynamicStack) {
			return this.getDynamicRollbackCall(functionName);
		}
		if (!func.recursive) {
			throw new InternalGenerationFailure(`Function ${functionName} does not support recursive call`);
		}
		// This is a CALL insteaad of a output
		return new Instruction([
			InstructionBuilder.set('__set_stackpos', 'false'),
			InstructionBuilder.op('add', '__builtin_return_pos', '@counter', 1),
			InstructionBuilder.set('@counter', `_${functionName}__builtin_mem`)
		]);
	}

	/**
	 * 
	 * @param {string} functionName
	 * @returns {Instruction}
	 */
	getPreservationCall(functionName) {
		const func = this.functionCollection.get(functionName);
		if (!func.recursive) {
			throw new InternalGenerationFailure(`Function ${functionName} does not support recursive call`);
		}
		// This is a CALL insteaad of a output
		return new Instruction([
			InstructionBuilder.op('add', '__builtin_return_pos', '@counter', 1),
			InstructionBuilder.set('@counter', `_${functionName}__builtin_prsv`)
		]);
	}

	// Convention: functions are labeled through "_${name}"
	/**
	 * 
	 * @param {MemoryManager} memoryObject 
	 * @returns 
	 */
	/**
	 * Mark the stack helpers as used whenever some function keeps anything on
	 * the stack, so that "drop it when unused" does not drop a helper that is
	 * called later in the same pass.
	 *
	 * @returns {void}
	 */
	markStackHelpersUsed() {
		const helpers = new Set(['__stackframe_forward', '__stackframe_backward',
			'__nearFit', '__pointerForward', '__pointerBackward']);
		let anyStack = false, anyNear = false, anyPointerSlot = false;
		this.functionCollection.forEach((func, name) => {
			if (helpers.has(name)) return;
			this.refreshStackOffsets(func);
			if (func.stackTotal > 0) anyStack = true;
			func.stackSymbols.forEach(symb => {
				/*
				A near POINTER's slot does not use `__nearFit` (see
				`getFunctionStackAssignment`): `near` describes the pointee, not
				the two-word save slot. Only arrays / structs, whose own storage
				is the object, still need the fit.
				*/
				if (symb.isNearPointer === true
					&& symb.myType?.()?.kind !== 'pointer') anyNear = true;
				/*
				A RECURSIVE function keeps pointer-valued symbols in save slots
				and reads them back through `__pointerForward` from its
				preservation routine. That routine is emitted after the helpers
				have already been rendered, so a pointer nobody touches in the
				body (`int *p;`) would leave `calls` at 0 and the helper would be
				dropped -- `set @counter ___pointerForward` then jumps to an
				undefined register (0), i.e. the start of the program.
				Non-recursive functions never copy pointer parameters into slots
				this way, so they are deliberately excluded.
				*/
				if (func.recursive && needsSaveSlot(symb)
					&& symb.implementAsPointer === true) anyPointerSlot = true;
			});
		});
		const bump = name => {
			const helper = this.functionCollection.get(name);
			if (helper) helper.calls = Math.max(helper.calls, 1);
		};
		if (anyStack) {
			bump('__stackframe_forward');
			bump('__stackframe_backward');
		}
		if (anyNear) {
			bump('__nearFit');
		}
		if (anyPointerSlot) {
			/*
			Only forward: pointer save slots are walked forward. VLA rollback
			needs the backward walker, but its call is emitted while the BODY is
			generated, already before this point.
			*/
			bump('__pointerForward');
		}
		/*
		A handler named by `#pragma stackcheck(fn)` / `#pragma stackunderflow(fn)`
		is only ever reached through the walker, so nothing marks it as called and
		it would be dropped -- leaving `set @counter _fn` pointing nowhere.
		*/
		[this.stackCheck, this.stackUnderflow].forEach(handler => {
			if (typeof handler === 'string' && handler.length > 0) bump(handler);
		});
	}

	getAllFunctionDecl(memoryObject) {
		
		let result = new Instruction();
		/*
		A removable helper is dropped when `calls` is still 0 by the time the loop
		reaches it -- and the helpers below are called while a LATER function is
		being emitted, so they would be dropped even though they are used. Decide
		first, from the stack layout, whether anybody needs them.
		*/
		this.markStackHelpersUsed();
		/*
		`main` must come out LAST.

		The chunk of every function ends with a `jump` that skips its body, and
		that jump is resolved while the whole program is being scanned -- so it
		points at whatever follows that chunk. Anything emitted after `main`
		therefore lands between `main` and the little wrapper that calls it, and
		the wrapper is never reached.

		Functions are normally declared before `main`, so this never showed up;
		but an extension may register a helper while `main` is being generated,
		which puts it after `main` in the collection.
		*/
		const orderedNames = [...this.functionCollection.keys()];
		orderedNames.sort((a, b) => (a === 'main' ? 1 : 0) - (b === 'main' ? 1 : 0));
		orderedNames.forEach(name => {
			const func = this.functionCollection.get(name);
			// Re-evaluate the size!
			func.stackTotal = 0;
			func.stackSymbols.forEach(symb => {
				func.stackTotal += stackFrameSizeOf(symb);
			});

			if (func.specialBuiltin && func.calls <= 0) return;

			const returner = new Instruction([InstructionBuilder.set('@counter', 
				func.preservedStack ? func.preservedStack.getAssemblySymbol() : '__stackpos')]);
			const jumper = InstructionBuilder.jump('{end_of_body}', 'always', null, null);
			let connector = new Instruction();
			connector.concat(jumper);
			// Stack preparation (moved from function call)
			let stackPositionPointer = null;
			const refFunction = func;
			// Integrated in getFunctionStackAssignment()

			if (func.preservedStack) {
				connector.concat(InstructionBuilder.set(func.preservedStack.getAssemblySymbol(), '__stackpos'));
			}

			// Consider configuring heap memories as required
			// For each symbol, create a hidden pointer for it
			const heapPreparation = func.recursive ?
				(
					(
					/**
					 * @returns {Instruction}
					 */
					() => {
						let result = new Instruction();
						const tmpSetter = InstructionBuilder.set('__builtin_return_pos', '{retpos}');
						result.concat(tmpSetter);
						result.concat(InstructionBuilder.op('add', `_${name}__builtin_mem`, '@counter', 1));
						result.concat(InstructionBuilder.set('__set_stackpos', 'true'));	// builtin_mem - 1
						// Because I'm going to execute it:
						// builtin_mem
						const stkJumper = InstructionBuilder.jump('{stkjump}', 'equal', '__set_stackpos', 'true');
						result.concat(stkJumper);
						result.concat(this.getFunctionStackRollback(name));				// When resetting
						result.concat(new InstructionReferrer(stkJumper, 'stkjump'));
						result.concat(this.getFunctionStackAssignment(name, null));		// When setting
						result.concat(InstructionBuilder.set('@counter', '__builtin_return_pos'));
						result.concat(new InstructionReferrer(tmpSetter, 'retpos'));
						// Another function: builtin stack preservation
						const skipPrsv = InstructionBuilder.jump('{noprsv}', 'always');
						result.concat(InstructionBuilder.op('add', `_${name}__builtin_prsv`, '@counter', 1));
						result.concat(skipPrsv);
						result.concat(this.getFunctionStackStorage(name));
						result.concat(InstructionBuilder.set('@counter', '__builtin_return_pos'));
						result.concat(new InstructionReferrer(skipPrsv, 'noprsv'));
						return result;
					})()
				) : this.getFunctionStackAssignment(name, true, true);
			
			connector.concat(heapPreparation);
			connector.concat(func.body);
			//connector.concat(InstructionBuilder.set('__jump_stackpos', '__stackpos'));
			
			if (refFunction.specialBuiltin) {
				// Do nothing now
				//connector.concat(InstructionBuilder.set('__stackpos', '__internal_stackpos'));
			} else if (stackPositionPointer || refFunction.specialBuiltin) {
				//const fromMainJumper = InstructionBuilder.jump('{from_main}', 'equal', '__from_main', 'true');
				//connector.concat(fromMainJumper);
				connector.concat(memoryObject.outputPointerFetchOf(`${stackPositionPointer}.__pointer`, '__stackpos'));
				//connector.concat(new InstructionReferrer(fromMainJumper, 'from_main'));
			}
			if (func.stackTotal > 0 && (!refFunction.specialBuiltin)) {
				//connector.concat(memoryObject.outputPointerBackwardCall(totalStackframeSize, '__stackframe', this));
				connector.concat(
					this.getFunctionStackRollback(name)
				);
			}

			if (name === 'main') {
				connector.concat(InstructionBuilder.end());
			} else if (!func.selfReturning) {
				connector.concat(returner);	// As a component of cunction body
			}
			
			connector.concat(new InstructionReferrer(jumper, 'end_of_body'));
			// ...
			let header = new Instruction([
				//InstructionBuilder.set(`_${name}`, '@counter'),
				//InstructionBuilder.op('add', `_${name}`, `_${name}`, 2)	// counter refer to the next line
				InstructionBuilder.op('add', `_${name}`, '@counter', 1)
			]);
			result.concat(header);
			result.concat(connector);
		});
		return result;
	}

	/**
	 * 
	 * @param {string} varName 
	 * @param {Map<string, any>} params 
	 * @param {boolean} fromMain 
	 * @param {string?} [callSource=null] 
	 * @returns 
	 */
	getRawFunctionCall(varName, params, fromMain = false, callSource = null) {
		let result = new Instruction();
		// Caller configuring the stack
		// (storing returning point, if not from main)
		
		
		//assignment = memoryObject.assign("__stackpos_" + (this.callerId++));
		//result.concat(memoryObject.outputStorageOf(assignment, "__stackpos"));
		//result.concat(heapPreparation);
		
		
		params.forEach((value, name) => {
			result.concat(InstructionBuilder.set(name, value));
		});
		//result.concat(InstructionBuilder.set("__from_main", fromMain ? 'true' : 'false'));
		let internals = null, recovery = '__internal_stackpos';
		if (callSource && this.functionCollection.has(callSource)) {
			const func = this.functionCollection.get(callSource);
			if (func.preservedStack) {
				recovery = func.preservedStack.getAssemblySymbol();
				internals = InstructionBuilder.set(recovery, '__stackpos');
			}
		}
		if (!internals) {
			internals = InstructionBuilder.set("__internal_stackpos", "__stackpos");
		}
		result.concat(internals);
		result.concat(InstructionBuilder.op("add", "__stackpos", "@counter", 1));	// Instruction 1
		result.concat(InstructionBuilder.set("@counter", varName)); // Instruction 2 (caller)
		result.concat(InstructionBuilder.set("__stackpos", recovery));	// Better than nothing!
		// (Stack cleanup)
		// Instruction 3 and sth else: continue the control flow
		// !!!! Function return will be responsible for setting @counter back !!!!
		// (set current return point)
        
		return result;
	}
	
	/**
	 * Get a function call instruction block.
	 * @param {string} name
	 * @param {Map<string, any>} params Notice: Only for internal calls.
	 * @param {MemoryManager | null} [memoryObject=null] Reserved only for compatibility.
	 * @param {boolean} [fromMain=false]
	 * @param {string?} [callSource=null] 
	 * @remark The return value will be stored in __returnA and __returnB (for pointer). These are set by the function itself
	*/
	getFunctionCall(name, params, memoryObject = null, fromMain = false, callSource = null) {
		const refFunction = this.functionCollection.get(name);
		if (!refFunction) {
			return new Instruction();
		}
		refFunction.calls++;
		return this.getRawFunctionCall(`_${name}`, params, fromMain, callSource);
	}
}

// This class also generates a few pieces
// It is recommended to use scope path to describe variable 
// This will raise exception for failed memory allocation
export class MemoryAllocationException extends Error {
	constructor(varName = null, maxRemaining = null) {
		/*
		It used to be a bare object: reaching the top level it produced
		"Internal parser error: undefined" with no clue at all. Being a real
		Error gives it a readable message and a stack.
		*/
		super(`Not enough memory${varName ? ` to hold ${varName}` : ''}` +
			`${maxRemaining === 0 ? ' (no memory is available at all)' : ''}` +
			`${(maxRemaining !== null && maxRemaining > 0) ? ` (largest free block: ${maxRemaining})` : ''}`);
		this.name = 'MemoryAllocationException';
		this.varName = varName;
		this.maxRemaining = maxRemaining;
	}
}

export class MemoryBlock {
	/**
	 * @param {string} name
	 * @param {number} size
	 * @param {{role?: 'shared'|'private', stableId?: number|null}} [options]
	 */
	constructor(name, size, options = {}) {
		this.name = name;
		this.size = size;
		/*
		A block is PRIVATE unless it is explicitly marked shared. Only a shared
		block can be the target of a `shared` pointer; keeping the default
		private is what stops a shared pointer from silently reaching stack or
		private globals.
		*/
		this.role = options.role === 'shared' ? 'shared' : 'private';
		this.stableId = Number.isInteger(options.stableId) && options.stableId > 0
			? options.stableId : null;
		this.occupation = new Array(size);
	}

	get isShared() {
		return this.role === 'shared';
	}
}

export const MEMORY_RESERVE_SIZE = 4;

export class MemoryBlockInfo {
	constructor(block, position, full, parent = null, role = 'private') {
		this.block = block;
		this.position = position;
		this.full = full;
		this.parent = parent;
		this.role = role;
		this.reservedSize = MEMORY_RESERVE_SIZE;
	}

	duplicate() {
		return new MemoryBlockInfo(this.block, this.position, this.full, this.parent, this.role);
	}

	/**
	 * The next block this cursor may use. Private and shared regions do not
	 * spill into each other: a stack frame must never be allocated in a shared
	 * block, and a shared object must never land in a private one.
	 */
	nextBlockOfRole() {
		const blocks = this.parent?.memoryBlocks ?? [];
		for (let index = this.block + 1; index < blocks.length; index++) {
			if ((blocks[index].role ?? 'private') === this.role) return index;
		}
		return -1;
	}

	// This function now only ESTIMATES (given the internal reservations!)
	/**
	 * 
	 * @returns The current ESTIMATED remaining size.
	 * @deprecated
	 * @private We recommend only the private use.
	 */
	currentRemain() {
		if (this.parent) {
			/*
			With no memory configured at all there is no such block, and asking
			for its size used to crash. There is nothing left in it either.
			*/
			const block = this.parent.memoryBlocks[this.block];
			if (!block) return 0;
			return block.size - this.position;
		}
		else return Infinity;
	}

	isAvailable() {
		if (this.parent) {
			const block = this.parent.memoryBlocks[this.block];
			if (!block) return false;
			if ((block.role ?? 'private') !== this.role) return false;
			return (this.currentRemain() > 0) && (!block.occupation[this.position]);
		}
		else return true;
	}

	skipToNextPage() {
		if (this.parent) {
			const next = this.nextBlockOfRole();
			if (next < 0) {
				this.full = true;
			} else {
				this.block = next;
				this.position = this.reservedSize;
			}
		} else {
			throw new MemoryAllocationException();
		}
		return this;
	}

	forwarding(size) {
		let currentSize = size;
		while (!this.full && currentSize > 0) {
			do {
				this.position++;
				if (this.currentRemain() <= 0) {
					this.skipToNextPage();	
				}
			} while (!this.full && !this.isAvailable());
			currentSize--;
		}
		if (currentSize > 0) {
			throw new MemoryAllocationException();
		}
		return this;
	}

	getAssignmentInstruction(varName, blockAsBuilding = false) {
		if (!this.parent) {
			throw new MemoryAllocationException();
		}
		const block = this.parent.memoryBlocks[this.block];
		const blockValue = blockAsBuilding ? block.name : `${block.name}_id`;
		return new Instruction([
			InstructionBuilder.set(`${varName}_block`, blockValue),
			InstructionBuilder.set(`${varName}_pos`, this.position)
		]);
	}
}

/**
 * @abstract This class will maintain the connection between building and number
 * assigning variables for auto devices, e.g. cell1_id
 */
export class BuildingLinker {
	/**
	 * 
	 * @param {string[]} blockOccupation
	 * @param {FunctionRegisterer} functionManagement
	 * @param {Compiler?} [compiler=null] 
	 */
	constructor(blockOccupation, functionManagement, compiler = null) {
		this.blockOccupation = blockOccupation;
		this.functionManagement = functionManagement;
		// this.config = compiler ? compiler.extraConfig : new AttributeClass();
	}

	// Very unfortunately, this function can't use any function!
	outputLinkInitializer() {

		// "Inline function" that is called only once
		const inlineJumper = new Instruction([
			InstructionBuilder.getlink("__building", "__linkscan"),
			InstructionBuilder.sensor("__buildingtype", "__building", "@type"),
			InstructionBuilder.jump("{0}", "strictEqual", "__buildingtype", "@memory-cell", [7]),
			InstructionBuilder.jump("{0}", "strictEqual", "__buildingtype", "@memory-bank", [7]),
			InstructionBuilder.jump("{0}", "strictEqual", "__buildingtype", "@world-cell", [7]),
			InstructionBuilder.op("add", "__linkscan", "__linkscan", 1),
			InstructionBuilder.jump("{0}", "always", null, null, [0]),
			InstructionBuilder.set("@counter", "__linker_ret")
		]);
		const inlineJumperName = "__inline_jumper";

		//this.functionManagement.addFunction(inlineJumperName, inlineJumper, null, [], true);	

		let result = new Instruction([
			InstructionBuilder.set("__linkscan", 0)
		]);
		const postFuncJumper = InstructionBuilder.jump("{eofunc}", "always");
		const preFuncJumper = InstructionBuilder.jump("{pofunc}", "always");
		result.concat(postFuncJumper);
		result.concat(new Instruction([
			new InstructionReferrer(preFuncJumper, "pofunc"),
			inlineJumper,
			new InstructionReferrer(postFuncJumper, "eofunc")
		]));
		result.concat(new Instruction(this.blockOccupation.flatMap(block => 
			[
				//this.functionManagement.getRawFunctionCall(`_${inlineJumperName}`, [], true),
				InstructionBuilder.op("add", "__linker_ret", "@counter", 1),
				preFuncJumper,
				InstructionBuilder.set(`${block}_id`, "__linkscan"),
				InstructionBuilder.op('add', '__linkscan', '__linkscan', 1)
			]
		)));
		return result;
	}
}

/**
 * Validate a memory-block configuration without throwing.
 *
 * The Compiler calls this before constructing the generator, so an invalid
 * configuration is reported as a normal compile error (with a code) instead
 * of escaping the constructor as an uncaught exception. The function still
 * normalises `role` and `occupation`, because the rest of the compiler relies
 * on those fields being present.
 *
 * @param {MemoryBlock[]} memoryBlocks
 * @returns {{message: string, code: string}[]}
 */
export function validateMemoryConfiguration(memoryBlocks) {
	const errors = [];
	const names = new Set();
	const stableIds = new Set();
	for (const block of memoryBlocks ?? []) {
		block.role = block.role === 'shared' ? 'shared' : 'private';
		if (block.stableId !== null && block.stableId !== undefined
			&& (!Number.isInteger(block.stableId) || block.stableId <= 0)) {
			errors.push({
				message: `Memory block '${block.name}' has an invalid stable id `
					+ `'${block.stableId}': expected a positive integer`,
				code: 'E_MEMORY_CONFIGURATION'
			});
		}
		if (!Number.isInteger(block.size) || block.size <= 0) {
			errors.push({
				message: `Memory block '${block.name}' has an invalid size `
					+ `'${block.size}': expected a positive integer`,
				code: 'E_MEMORY_CONFIGURATION'
			});
			block.occupation = [];
		} else if (!block.occupation || block.occupation.length !== block.size) {
			block.occupation = new Array(block.size);
		}
		if (names.has(block.name)) {
			errors.push({
				message: `Duplicate memory block name '${block.name}': every `
					+ `configured block needs its own name`,
				code: 'E_MEMORY_CONFIGURATION'
			});
		}
		names.add(block.name);
		if (block.role !== 'shared' && block.stableId) {
			errors.push({
				message: `Memory block '${block.name}' is private but has a `
					+ `stable id; only shared blocks can be addressed by shared pointers`,
				code: 'E_MEMORY_CONFIGURATION'
			});
		}
		if (block.role === 'shared' && block.stableId) {
			if (stableIds.has(block.stableId)) {
				errors.push({
					message: `Duplicate stable id ${block.stableId} on memory `
						+ `block '${block.name}': shared blocks must have distinct ids`,
					code: 'E_MEMORY_CONFIGURATION'
				});
			}
			stableIds.add(block.stableId);
		}
	}
	return errors;
}

export class MemoryManager {
	// Memory block structure: { name: ..., size: ... }
	/*
	Reserved information:
	0 - Previous block
	1 - Next block
	2 - Block size
	3 - Base address (seems like that all AI tools have left that out. That's not good! -- Seabird)
	*/
	/**
	 * 
	 * @param {{name: string, size: number}[]} memoryBlocks 
	 */
	constructor(memoryBlocks) {
		this.memoryBlocks = memoryBlocks;
		//this.memoryLinker = new BuildingLinker(memoryBlocks.map(block => block.name));
		this.reservedSize = MEMORY_RESERVE_SIZE;
		/*
		No memory block linked at all: there is nowhere to allocate, so the stack
		starts out full and every allocation fails loudly (instead of pretending
		to succeed on a block that does not exist).
		*/
		const hasMemory = this.memoryBlocks.length > 0;
		this.variableReference = new Map();
		this.validateConfiguration();
		/*
		Every shared allocation is recorded in declaration order. The layout
		manifest is built from this trace: it is the only place that knows both
		the stable id of the landing block and the cell the object starts at.
		*/
		this.sharedAllocations = [];
		const privateIndex = this.memoryBlocks.findIndex(block => block.role !== 'shared');
		const sharedIndex = this.memoryBlocks.findIndex(block => block.role === 'shared');
		/*
		The private cursor drives globals, stack frames and temporaries. The
		shared cursor drives objects explicitly placed in shared memory. They
		are separate so neither region can silently borrow the other's space.
		*/
		this.memoryPositionStack = [new MemoryBlockInfo(
			privateIndex < 0 ? 0 : privateIndex,
			this.reservedSize,
			!hasMemory || privateIndex < 0,
			this,
			'private')];
		this.sharedState = sharedIndex < 0 ? null : new MemoryBlockInfo(
			sharedIndex, this.reservedSize, false, this, 'shared');
		/*
		A program-level logical id: it is independent of the runtime `@links`
		order, so it can be stored in shared memory. Only shared blocks get one;
		a private block has no portable identity at all.
		*/
		let nextStableId = 1;
		this.memoryBlocks.forEach((single, index) => {
			if (single.role === 'shared') {
				if (!single.stableId) single.stableId = nextStableId;
				nextStableId = Math.max(nextStableId, single.stableId + 1);
			} else {
				single.stableId = null;
			}
			for (let i = 0; i < 4; i++) {
				single.occupation[i] = '__internal_reserve';
			}
		});
	}

	/**
	 * Reject a configuration the compiler cannot represent, instead of
	 * silently mapping a shared pointer to the wrong block.
	 *
	 * Kept as a throwing method for callers that construct a MemoryManager
	 * directly; the Compiler validates first so the error becomes a normal
	 * diagnostic instead of a constructor exception.
	 */
	validateConfiguration() {
		const errors = validateMemoryConfiguration(this.memoryBlocks);
		if (errors.length) {
			const error = new Error(errors[0].message);
			error.code = errors[0].code;
			throw error;
		}
	}
	
	// Services
	
	pushStack() {
		this.memoryPositionStack.push({ ...this.currentState() });
	}
	
	popStack() {
		this.memoryPositionStack.pop();
	}
	
	currentState() {
		return this.memoryPositionStack[this.memoryPositionStack.length - 1];
	}

	setState(state) {
		this.memoryPositionStack[this.memoryPositionStack.length - 1] = state;
	}
	
	currentRemain() {
		return this.memoryBlocks[this.currentState().block].size - this.currentState().position;
	}
	
	assign(name, size, role = 'private', initialized = true) {
		if (this.memoryBlocks.length === 0) {
			throw new MemoryAllocationException(name, size);
		}
		const state = role === 'shared' ? this.sharedState : this.currentState();
		if (!state || state.full) {
			throw new MemoryAllocationException(name, 0);
		}
		const pos = state.duplicate();
		state.forwarding(size);
		if (role === 'shared') {
			const block = this.memoryBlocks[pos.block];
			this.sharedAllocations.push({
				name: String(name ?? ''),
				stableId: block?.stableId ?? 0,
				position: pos.position,
				size,
				initialized: initialized !== false
			});
		}
		return pos;
	}

	/**
	 * The cross-program ABI this program just produced. Only the shared half
	 * is portable: private blocks, stack frames and temporaries belong to this
	 * processor alone.
	 *
	 * @returns {{version: number, reserve: number,
	 *   blocks: {stableId: number, size: number}[],
	 *   objects: {name: string, stableId: number, offset: number, size: number}[],
	 *   hash: string}}
	 */
	sharedLayout() {
		return buildSharedLayout({
			blocks: this.memoryBlocks,
			allocations: this.sharedAllocations,
			reservedSize: this.reservedSize
		});
	}
	
	forwarding(size) {
		this.currentState().forwarding(size);
	}
	
	skipToNextPage() {
		this.currentState().skipToNextPage();
	}
	
	// Instruction generation
	// These all output lists
	
	// Internal function: for a constant address (these read/writes can be directly done)
	outputStorageOf(position, variable) {
		return InstructionBuilder.write(variable, this.memoryBlocks[position.block].name, position.position);
	}
	
	outputFetchOf(position, variable) {
		return InstructionBuilder.read(variable, this.memoryBlocks[position.block].name, position.position);
	}

	outputPointerStorageOf(pointer, data) {
		return InstructionBuilder.writes(data, `${pointer}_block`, `${pointer}_pos`);
	}

	outputPointerFetchOf(pointer, data) {
		return InstructionBuilder.reads(data, `${pointer}_block`, `${pointer}_pos`);
	}
	
	outputLinkInitializer() {
		const result = new Instruction();
		const blocks = this.memoryBlocks;
		const roleOf = block => (block?.role === 'shared' ? 'shared' : 'private');
		/*
		Private and shared blocks form two independent chains. A private
		pointer must never step into a shared block (and vice versa), and each
		role has its own base-address sequence so `(int)p` does not depend on
		the other role's layout.
		*/
		const previousOfRole = [];
		const nextOfRole = [];
		const baseOfRole = [];
		let privateBase = 0;
		let sharedBase = 0;
		for (let i = 0; i < blocks.length; i++) {
			const role = roleOf(blocks[i]);
			let previous = -1;
			for (let j = i - 1; j >= 0; j--) {
				if (roleOf(blocks[j]) === role) { previous = j; break; }
			}
			let next = -1;
			for (let j = i + 1; j < blocks.length; j++) {
				if (roleOf(blocks[j]) === role) { next = j; break; }
			}
			previousOfRole[i] = previous;
			nextOfRole[i] = next;
			baseOfRole[i] = role === 'shared' ? sharedBase : privateBase;
			const usable = Math.max(0, Number(blocks[i].size) - this.reservedSize);
			if (role === 'shared') sharedBase += usable;
			else privateBase += usable;
		}
		/*
		Stable-id neighbours are ordered by stable id, not declaration order:
		a private block may sit between two shared ones, and a shared pointer
		must never step into it. They stay in registers, so the four reserved
		cells keep their existing meaning.
		*/
		const shared = blocks
			.filter(block => block.role === 'shared')
			.sort((a, b) => (a.stableId ?? 0) - (b.stableId ?? 0));
		const sharedIndex = new Map(shared.map((block, index) => [block, index]));
		result.concat(InstructionBuilder.set('null_block', 'null'));
		result.concat(InstructionBuilder.set('null_pos', 'null'));
		for (let i = 0; i < blocks.length; i++) {
			const isShared = blocks[i].role === 'shared';
			const previous = previousOfRole[i];
			const next = nextOfRole[i];
			const order = sharedIndex.get(blocks[i]);
			/*
			Private slots 0/1 hold this processor's local link ids, and only
			link private neighbours. Shared slots hold the program-level STABLE
			ids: both processors share the same physical cell, so local link
			ids would overwrite each other when their @links order differs.
			Shared pointers are single-block, so nothing walks this chain yet;
			a future shared walk can map the stable id back to a building.
			*/
			const previousValue = isShared
				? String(order === undefined || order === 0 ? 0 : shared[order - 1].stableId)
				: (previous < 0 ? '-1' : `${blocks[previous].name}_id`);
			const nextValue = isShared
				? String(order === undefined || order === shared.length - 1
					? 0 : shared[order + 1].stableId)
				: (next < 0 ? '-1' : `${blocks[next].name}_id`);
			result.concat(new Instruction({
				content: 'write ' + previousValue + ' ' + blocks[i].name + ' 0',
				referrer: []
			}));
			result.concat(new Instruction({
				content: 'write ' + nextValue + ' ' + blocks[i].name + ' 1',
				referrer: []
			}));
			result.concat(new Instruction({
				content: 'write ' + blocks[i].size + ' ' + blocks[i].name + ' 2',
				referrer: []
			}));
			result.concat(new Instruction({
				content: 'write ' + baseOfRole[i] + ' ' + blocks[i].name + ' 3',
				referrer: []
			}));
			/*
			Stable-id neighbours for shared pointers. A private block has no
			stable id, so both neighbours are 0 there.
			*/
			result.concat(InstructionBuilder.set(`__mc_prevstable_${i}`,
				String(order === undefined || order === 0 ? 0 : shared[order - 1].stableId)));
			result.concat(InstructionBuilder.set(`__mc_nextstable_${i}`,
				String(order === undefined || order === shared.length - 1
					? 0 : shared[order + 1].stableId)));
		}
		return result;
	}
	
	// This is a function for pointer, satisfying cdecl standard.
	// Tested to be OK
	// These two functions directly modify the pointers, so we don't use a 'ret'.
		/**
	 * Advance a pointer by `__step` cells, crossing into the next memory block
	 * when the current one cannot hold them.
	 *
	 * Blocks form a chain (slot 0 = previous, slot 1 = next, slot 2 = capacity)
	 * and are laid out back to back in the address space, so crossing simply
	 * consumes what is left of the current block and continues at `reservedSize`
	 * of the next one -- no extra `+1`, and nothing is wasted.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable Drop the helper when nothing calls it
	 * @param {string|boolean|undefined} stackCheck
	 *        undefined -- write a fixed message to __error and stop
	 *        false    -- `#pragma stackcheck()`: no capacity check
	 *        string   -- call that function, then leave the walker
	 * @returns {void}
	 */
	/**
	 * Advance a pointer by `__step` cells, crossing into the next memory block
	 * when the current one cannot hold them.
	 *
	 * Blocks form a chain (slot 0 = previous, slot 1 = next, slot 2 = capacity)
	 * and are laid out back to back in the address space, so crossing simply
	 * consumes what is left of the current block and continues at `reservedSize`
	 * of the next one. No extra `+1` is added: the cells left at the tail of a
	 * block are exactly the ones the retreat walks back over.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable Drop the helper when nothing calls it
	 * @param {string|boolean|undefined} stackCheck
	 *        undefined -- write a fixed message to __error and stop
	 *        false    -- `#pragma stackcheck()`: do not watch; stop cleanly
	 *        string   -- call that function, then stop
	 * @returns {void}
	 */
	outputPointerForwardFunction(funcReg, name = '__pointerForward', target = '__ptr', removable = true, stackCheck = undefined) {
		const overflow = overflowHandlerOf(stackCheck);
		const OVF = 11 + 1 + 3;
		const RET = OVF + overflow.length;
		const guard = [
			InstructionBuilder.jump('{0}', 'lessThanEq', `${target}block`, 0, [OVF])
		];
		funcReg.addFunction(name, new Instruction([
			InstructionBuilder.jump('{0}', 'greaterThanEq', '__mxstep', 0, [2]),			// 0
			InstructionBuilder.end(),														// 1
			InstructionBuilder.getlink('__curptrblock', `${target}block`),					// 2
			InstructionBuilder.jump('{0}', 'lessThanEq', '__step', 0, [RET]),				// 3
			InstructionBuilder.read('__block', '__curptrblock', 2),							// 4 capacity
			InstructionBuilder.op('sub', '__mxstep', '__block', `${target}pos`),				// 5 remaining
			InstructionBuilder.jump('{0}', 'greaterThanEq', '__step', '__mxstep', [10]),	// 6
			InstructionBuilder.op('add', `${target}pos`, `${target}pos`, '__step'),			// 7 fits
			InstructionBuilder.set('__step', 0),											// 8
			InstructionBuilder.jump('{0}', 'always', null, null, [RET]),					// 9
			InstructionBuilder.read(`${target}block`, '__curptrblock', 1),					// 10 next block
			...guard,
			InstructionBuilder.op('sub', '__step', '__step', '__mxstep'),					// consume the tail
			InstructionBuilder.set(`${target}pos`, this.reservedSize),
			InstructionBuilder.jump('{0}', 'always', null, null, [0]),
			...overflow
		]), null, [], true, false, removable);
	}

	/**
	 * Retreat a pointer by `__step` cells, walking the chain backwards.
	 *
	 * A block that has been left behind is always full from the address point of
	 * view, so landing in the previous block only needs its CAPACITY (slot 2);
	 * from there the loop walks the remaining cells down inside it. That is why
	 * nothing but the chain has to be saved: the position is rebuilt from the
	 * pointer itself.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable
	 * @param {string|boolean|undefined} stackUnderflow
	 *        undefined or false -- no check (this is the default)
	 *        string            -- call that function, then leave the walker
	 * @returns {void}
	 */
	outputPointerForwardCall(step, variable, funcReg, doReset = false, doSet = true, isNear = false,
		startBlockIndex = 0) {
		if (doReset) isNear = false;
		let process = new Instruction();
		if (doReset) {
			const start = this.memoryBlocks[startBlockIndex] ?? this.memoryBlocks[0];
			process.concat(InstructionBuilder.set(variable + '_pos', this.reservedSize));
			process.concat(InstructionBuilder.set(variable + '_block', `${start.name}_id`));
		} else if (Number(step) === 0) {
			/*
			Stepping by nothing is nothing. This has to come before the `isNear`
			branch below, which used to emit `op add X X 0` -- one pointless
			instruction at EVERY constant subscript.
			*/
			if (!doSet) {
				return new Instruction([
					InstructionBuilder.set('__ptrblock', variable + '_block'),
					InstructionBuilder.set('__ptrpos', variable + '_pos')
				]);
			} else {
				return new Instruction();
			}
		}
		let caller;
		if (isNear) {
			caller = new Instruction([
				doSet ? InstructionBuilder.op('add', variable + '_pos', variable + '_pos', step)
				: InstructionBuilder.op('add', '__ptrpos', variable + '_pos', step)
			]);
			if (!doSet) caller.concat(InstructionBuilder.set('__ptrblock', variable + '_block'));
		} else {
			caller = funcReg.getFunctionCall('__pointerForward', new Map([["__ptrpos", variable + '_pos'], ["__ptrblock", variable + '_block'], ["__step", step]]), this);
			if (doSet) {
				caller.concat(InstructionBuilder.set(variable + '_pos', "__ptrpos"));
				caller.concat(InstructionBuilder.set(variable + '_block', "__ptrblock"));
			}
		}
		process.concat(caller);
		return process;
	}

	outputSymbolForwardCall(step, symbol, funcReg, doReset = false, doSet = true, doCopy = true) {
		const translation = symbol.accessThroughPointer ? `${symbol.getAssemblySymbol()}.__pointer` : `${symbol.getAssemblySymbol()}`;
		/*
		A shared slot lives in the shared address space, so its second word
		must be reached through the shared chain. A shared object's own
		`_block` is a numeric link id (the slot address), hence
		`blockIsBuilding = false`.
		*/
		if (!doReset && symbol.isSharedStorage === true && symbol.isNearPointer !== true) {
			return this.outputSharedPointerStepCall(step, translation, funcReg,
				doSet, doCopy, false, false, false);
		}
		if (doReset || !symbol.isNearPointer) {
			return this.outputPointerForwardCall(step, translation, funcReg, doReset, doSet);
		}
		if (doSet) {
			return new Instruction([
				InstructionBuilder.op('add', `${translation}_pos`, `${translation}_pos`, step)
			]).concat_returns(doCopy ? new Instruction([
				InstructionBuilder.set('__ptrblock', `${translation}_block`),
				InstructionBuilder.set('__ptrpos', `${translation}_pos`),
			]) : new EmptyInstruction());
		} else {
			return new Instruction([
				InstructionBuilder.set('__ptrblock', `${translation}_block`),
				InstructionBuilder.op('add', '__ptrpos', `${translation}_pos`, step)
			], '__ptr');
		}
	}

	outputPointerBackwardFunction(funcReg, name = '__pointerBackward', target = '__ptr', removable = true, stackUnderflow = undefined) {
		const handler = (typeof stackUnderflow === 'string' && stackUnderflow.length > 0)
			? stackUnderflow : null;
		const underflow = handler ? callHandlerOf(handler) : [];
		const guardLength = handler ? 1 : 0;
		const cross = [
			InstructionBuilder.op('sub', '__step', '__step', '__mxstep'),					// step -= used
			InstructionBuilder.read(`${target}block`, '__curptrblock', 0)					// previous block
		];
		const land = [
			InstructionBuilder.getlink('__curptrblock', `${target}block`),
			InstructionBuilder.read(`${target}pos`, '__curptrblock', 2),					// capacity
			InstructionBuilder.jump('{0}', 'always', null, null, [0])
		];
		const UF = 9 + cross.length + guardLength + land.length;
		const RET = UF + underflow.length;
		const guard = handler ? [
			InstructionBuilder.jump('{0}', 'lessThanEq', `${target}block`, 0, [UF])
		] : [];
		funcReg.addFunction(name, new Instruction([
			InstructionBuilder.jump('{0}', 'greaterThanEq', '__mxstep', 0, [2]),			// 0
			InstructionBuilder.end(),														// 1
			InstructionBuilder.getlink('__curptrblock', `${target}block`),					// 2
			InstructionBuilder.jump('{0}', 'lessThanEq', '__step', 0, [RET]),				// 3
			InstructionBuilder.op('sub', '__mxstep', `${target}pos`, this.reservedSize),		// 4 used
			InstructionBuilder.jump('{0}', 'greaterThan', '__step', '__mxstep', [9]),		// 5
			InstructionBuilder.op('sub', `${target}pos`, `${target}pos`, '__step'),			// 6 fits
			InstructionBuilder.set('__step', 0),											// 7
			InstructionBuilder.jump('{0}', 'always', null, null, [RET]),					// 8
			...cross, ...guard, ...land, ...underflow
		]), null, [], true, false, removable);
	}

	/**
	 * The stable-id-to-building table, as a `select` chain.
	 *
	 * Shared blocks store their neighbour as a program-level STABLE id, not a
	 * local link id, so the walk cannot `getlink` it. The table maps the id
	 * back to this processor's building; keeping it inline makes the walker
	 * self-contained (it does not depend on the optional shared-id helpers).
	 *
	 * @param {string} idOperand
	 * @param {string} target Set to `null` when the id is unknown.
	 * @returns {Instruction}
	 */
	sharedStableIdToBuilding(idOperand, target) {
		const shared = this.memoryBlocks
			.filter(block => block.role === 'shared')
			.sort((a, b) => (a.stableId ?? 0) - (b.stableId ?? 0));
		const result = new Instruction([InstructionBuilder.set(target, 'null')]);
		for (const block of shared) {
			result.concat(InstructionBuilder.select(target, 'equal', idOperand,
				String(block.stableId ?? 0), block.name, target));
		}
		return result;
	}

	/**
	 * Advance a SHARED pointer by `__step` cells, walking the shared chain.
	 *
	 * Shared blocks keep stable ids in slots 0/1, so `__pointerForward` (which
	 * `getlink`s slot 1) would walk into this processor's private chain. This
	 * walker reads the stable id, maps it back to a building with a `select`
	 * chain, and lands at `reservedSize` of that building.
	 *
	 * The entry value of `${target}block` must be a BUILDING. A numeric
	 * address (an integer cast, a fixed array's `_block`) is normalised with
	 * `getlink` by the caller.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable
	 * @returns {void}
	 */
	outputSharedPointerForwardFunction(funcReg, name = '__sharedPointerForward', target = '__ptr', removable = true) {
		const overflow = overflowHandlerOf({ message: 'shared pointer out of range' });
		const table = this.sharedStableIdToBuilding('__shared_nextid', `${target}block`);
		/*
		A label can be the target of more than one jump, and a named referrer
		only rewrites the single instruction it was built with. Collect every
		jump to a label and emit one referrer that patches all of them.
		*/
		const labels = new Map();
		const jump = (labelName, condition, a = null, b = null) => {
			const instruction = InstructionBuilder.jump(`{${labelName}}`, condition, a, b);
			if (!labels.has(labelName)) labels.set(labelName, []);
			labels.get(labelName).push(instruction);
			return instruction;
		};
		const mark = labelName => new InstructionReferrer({
			raw_replace: (variable, value) => {
				for (const instruction of labels.get(labelName) ?? []) {
					instruction.raw_replace(variable, value);
				}
			}
		}, labelName);
		const loopBack = jump('shared_fwd_loop', 'always');
		const body = new Instruction([
			InstructionBuilder.jump('{0}', 'greaterThanEq', '__mxstep', 0, [2]),
			InstructionBuilder.end(),
			mark('shared_fwd_loop'),
			jump('shared_fwd_return', 'lessThanEq', '__step', 0),
			InstructionBuilder.read('__block', `${target}block`, 2),
			InstructionBuilder.op('sub', '__mxstep', '__block', `${target}pos`),
			jump('shared_fwd_fit', 'lessThan', '__step', '__mxstep'),
			/* The step does not fit in this block: consume the tail and hop. */
			InstructionBuilder.op('sub', '__step', '__step', '__mxstep'),
			InstructionBuilder.read('__shared_nextid', `${target}block`, 1),
			jump('shared_fwd_overflow', 'lessThanEq', '__shared_nextid', 0)
		]);
		body.concat(table);
		body.concat(InstructionBuilder.set(`${target}pos`, this.reservedSize));
		body.concat(loopBack);
		body.concat(mark('shared_fwd_fit'));
		body.concat(InstructionBuilder.op('add', `${target}pos`, `${target}pos`, '__step'));
		body.concat(InstructionBuilder.set('__step', 0));
		body.concat(jump('shared_fwd_return', 'always'));
		body.concat(mark('shared_fwd_overflow'));
		body.concat(overflow);
		body.concat(mark('shared_fwd_return'));
		funcReg.addFunction(name, body, null, [], true, false, removable);
	}

	/**
	 * Retreat a SHARED pointer by `__step` cells, walking the shared chain
	 * backwards. See `outputSharedPointerForwardFunction` for the encoding.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable
	 * @returns {void}
	 */
	outputSharedPointerBackwardFunction(funcReg, name = '__sharedPointerBackward', target = '__ptr', removable = true) {
		const overflow = overflowHandlerOf({ message: 'shared pointer out of range' });
		const labels = new Map();
		const jump = (labelName, condition, a = null, b = null) => {
			const instruction = InstructionBuilder.jump(`{${labelName}}`, condition, a, b);
			if (!labels.has(labelName)) labels.set(labelName, []);
			labels.get(labelName).push(instruction);
			return instruction;
		};
		const mark = labelName => new InstructionReferrer({
			raw_replace: (variable, value) => {
				for (const instruction of labels.get(labelName) ?? []) {
					instruction.raw_replace(variable, value);
				}
			}
		}, labelName);
		const loopBack = jump('shared_bwd_loop', 'always');
		const cross = new Instruction([
			/* The step does not fit before this position: consume what is used. */
			InstructionBuilder.op('sub', '__step', '__step', '__mxstep'),
			InstructionBuilder.read('__shared_previd', `${target}block`, 0),
			jump('shared_bwd_overflow', 'lessThanEq', '__shared_previd', 0)
		]);
		cross.concat(this.sharedStableIdToBuilding('__shared_previd', `${target}block`));
		cross.concat(InstructionBuilder.read(`${target}pos`, `${target}block`, 2));
		cross.concat(loopBack);
		const body = new Instruction([
			InstructionBuilder.jump('{0}', 'greaterThanEq', '__mxstep', 0, [2]),
			InstructionBuilder.end(),
			mark('shared_bwd_loop'),
			jump('shared_bwd_return', 'lessThanEq', '__step', 0),
			InstructionBuilder.op('sub', '__mxstep', `${target}pos`, this.reservedSize),
			jump('shared_bwd_cross', 'greaterThan', '__step', '__mxstep'),
			/* The step fits in this block. */
			InstructionBuilder.op('sub', `${target}pos`, `${target}pos`, '__step'),
			InstructionBuilder.set('__step', 0),
			jump('shared_bwd_return', 'always'),
			mark('shared_bwd_cross')
		]);
		body.concat(cross);
		body.concat(mark('shared_bwd_overflow'));
		body.concat(overflow);
		body.concat(mark('shared_bwd_return'));
		funcReg.addFunction(name, body, null, [], true, false, removable);
	}


	/**
	 * Move a pointer forward until the whole `__step` cells fit inside ONE block.
	 * Used for `near` symbols on the stack: they must not be split across blocks.
	 * Running out of blocks is a stack overflow.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable
	 * @param {string|boolean|undefined} stackCheck
	 * @returns {void}
	 */
	/**
	 * Move a pointer forward until the whole `__step` cells fit inside ONE block.
	 *
	 * Used for `near` symbols living on the stack: they must never be split
	 * across two blocks. Running out of blocks is a stack overflow.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {string} target
	 * @param {boolean} removable
	 * @param {string|boolean|undefined} stackCheck
	 *        undefined -- write a fixed message to __error and stop
	 *        false    -- `#pragma stackcheck()`: do not watch; stop cleanly
	 *        string   -- call that function, then stop
	 * @returns {void}
	 */
	outputNearFitFunction(funcReg, name = '__nearFit', target = '__ptr', removable = true, stackCheck = undefined) {
		const overflow = overflowHandlerOf(stackCheck);
		const OVF = 5 + 1 + 2;
		const RET = OVF + overflow.length;
		const guard = [
			InstructionBuilder.jump('{0}', 'lessThanEq', `${target}block`, 0, [OVF])
		];
		funcReg.addFunction(name, new Instruction([
			InstructionBuilder.getlink('__curptrblock', `${target}block`),					// 0
			InstructionBuilder.read('__block', '__curptrblock', 2),							// 1 capacity
			InstructionBuilder.op('sub', '__mxstep', '__block', `${target}pos`),				// 2 remaining
			InstructionBuilder.jump('{0}', 'lessThanEq', '__step', '__mxstep', [RET]),		// 3 fits
			InstructionBuilder.read(`${target}block`, '__curptrblock', 1),					// 4 next block
			...guard,
			InstructionBuilder.set(`${target}pos`, this.reservedSize),
			InstructionBuilder.jump('{0}', 'always', null, null, [0]),
			...overflow
		]), null, [], true, false, removable);
	}


	
	/**
	 * 
	 * @param {string} variable 
	 * @param {FunctionRegisterer} funcReg 
	 */
	outputPointerBackwardCall(step, variable, funcReg, doSet = true, isNear = false) {
		/*
		A NEAR pointer must not read the block chain to retreat: the building
		it points into keeps user data in slots 0/1/2, not chain metadata.
		Retreating is a plain subtraction inside that building.
		*/
		if (isNear) {
			if (Number(step) === 0) {
				return doSet ? new Instruction() : new Instruction([
					InstructionBuilder.set('__ptrblock', variable + '_block'),
					InstructionBuilder.set('__ptrpos', variable + '_pos')
				]);
			}
			return doSet
				? new Instruction([
					InstructionBuilder.op('sub', variable + '_pos', variable + '_pos', step)
				])
				: new Instruction([
					InstructionBuilder.set('__ptrblock', variable + '_block'),
					InstructionBuilder.op('sub', '__ptrpos', variable + '_pos', step)
				]);
		}
		const caller = funcReg.getFunctionCall('__pointerBackward', new Map([["__ptrpos", variable + '_pos'], ["__ptrblock", variable + '_block'], ["__step", step]]), this);
		if (doSet) {
			caller.concat(InstructionBuilder.set(variable + '_pos', "__ptrpos"));
			caller.concat(InstructionBuilder.set(variable + '_block', "__ptrblock"));
		}
		return caller;
	}

	/**
	 * Step a SHARED pointer, walking the shared chain when the whole step does
	 * not fit in the current block.
	 *
	 * The register pair may be building-backed (`_block` is the building) or
	 * numeric (`_block` is a local link id, as a fixed array keeps it). The
	 * walker itself always sees a building: a numeric id is normalised with
	 * `getlink` on entry. Its result is a building either way.
	 *
	 * `near` pointers are single-block by construction (`memsp`), so they are
	 * a plain offset addition and never touch the chain.
	 *
	 * @param {string|number} step
	 * @param {string} variable
	 * @param {FunctionRegisterer} funcReg
	 * @param {boolean} doSet Write the result back into `variable`
	 * @param {boolean} doCopy Leave the result in `__ptrblock` / `__ptrpos`
	 * @param {boolean} blockIsBuilding `variable_block` is a building, not an id
	 * @param {boolean} backward
	 * @param {boolean} isNear
	 * @returns {Instruction}
	 */
	outputSharedPointerStepCall(step, variable, funcReg, doSet = true, doCopy = true,
		blockIsBuilding = true, backward = false, isNear = false) {
		if (isNear) {
			if (Number(step) === 0) {
				if (doSet) return new Instruction();
				return new Instruction([
					InstructionBuilder.set('__ptrblock', `${variable}_block`),
					InstructionBuilder.set('__ptrpos', `${variable}_pos`)
				]);
			}
			const op = backward ? 'sub' : 'add';
			if (doSet) {
				const result = new Instruction([
					InstructionBuilder.op(op, `${variable}_pos`, `${variable}_pos`, step)
				]);
				if (doCopy) {
					result.concat(InstructionBuilder.set('__ptrblock', `${variable}_block`));
					result.concat(InstructionBuilder.set('__ptrpos', `${variable}_pos`));
				}
				return result;
			}
			return new Instruction([
				InstructionBuilder.set('__ptrblock', `${variable}_block`),
				InstructionBuilder.op(op, '__ptrpos', `${variable}_pos`, step)
			]);
		}
		const process = new Instruction();
		if (blockIsBuilding) {
			process.concat(InstructionBuilder.set('__ptrblock', `${variable}_block`));
		} else {
			process.concat(InstructionBuilder.getlink('__ptrblock', `${variable}_block`));
		}
		process.concat(InstructionBuilder.set('__ptrpos', `${variable}_pos`));
		process.concat(InstructionBuilder.set('__step', step));
		const helper = backward ? '__sharedPointerBackward' : '__sharedPointerForward';
		process.concat(funcReg.getFunctionCall(helper, new Map([
			['__ptrpos', '__ptrpos'], ['__ptrblock', '__ptrblock'], ['__step', '__step']
		]), this));
		if (doSet) {
			process.concat(InstructionBuilder.set(`${variable}_pos`, '__ptrpos'));
			process.concat(InstructionBuilder.set(`${variable}_block`, '__ptrblock'));
		}
		return process;
	}

	outputSharedPointerForwardCall(step, variable, funcReg, doSet = true, doCopy = true,
		blockIsBuilding = true, isNear = false) {
		return this.outputSharedPointerStepCall(step, variable, funcReg, doSet, doCopy,
			blockIsBuilding, false, isNear);
	}

	outputSharedPointerBackwardCall(step, variable, funcReg, doSet = true, doCopy = true,
		blockIsBuilding = true, isNear = false) {
		return this.outputSharedPointerStepCall(step, variable, funcReg, doSet, doCopy,
			blockIsBuilding, true, isNear);
	}

	outputPointerValueFunction(funcReg) {
		funcReg.addFunction('__pointerValue', new Instruction([
			InstructionBuilder.reads('__builtin_return', '__ptrblock', 3),
			InstructionBuilder.op('add', '__builtin_return', '__builtin_return', '__ptrpos')
		]), null, [], true, false, true);
	}

	/**
	 * 
	 * @param {string} variable 
	 * @param {FunctionRegisterer} funcReg 
	 */
	outputPointerValueCall(variable, funcReg) {
		const caller = funcReg.getFunctionCall('__pointerValue', new Map([["__ptrpos", variable + '_pos'], ["__ptrblock", variable + '_block']]), this);
		caller.instructionReturn = '__builtin_return';
		return caller;
	}

	/**
	 * Emit one `__memcpy` helper.
	 *
	 * The copy loop itself is the same for every address space; only "how to
	 * reach the next block" differs:
	 *
	 *   ordinary -- slot 1 is a LOCAL link id, follow it with `getlink`;
	 *   shared   -- slot 1 is a program-level STABLE id, map it back to this
	 *               processor's building with the shared select chain, and
	 *               trap (instead of walking off the end) when it is absent;
	 *   near     -- there is no chain at all: the pointer stays in one
	 *               building and the copy is a plain `pos + 1`.
	 *
	 * Entry operands follow the same rule: ordinary/near helpers are given a
	 * local id (the caller serialised a building), shared helpers are given a
	 * stable id. That matches how a shared pointer is stored in memory.
	 *
	 * @param {FunctionRegisterer} funcReg
	 * @param {string} name
	 * @param {'ordinary'|'near'|'shared'} [srcKind='ordinary']
	 * @param {'ordinary'|'near'|'shared'} [tgtKind='ordinary']
	 */
	outputMemcpyFunction(funcReg, name = '__memcpy', srcKind = 'ordinary', tgtKind = 'ordinary') {
		const srcNear = srcKind === 'near', tgtNear = tgtKind === 'near';
		/*
		The last-cell condition below is a one-token fix, but ordinary/ordinary
		copies have emitted the old form for a long time and their output is
		kept byte-identical. A copy that touches shared memory is new, and both
		halves use the fixed boundary so a mixed copy cannot skip a cell on
		either chain.
		*/
		const fixedBoundary = srcKind === 'shared' || tgtKind === 'shared';
		const boundaryCondition = fixedBoundary ? 'lessThanEq' : 'lessThan';
		const body = new Instruction();
		const loopBack = InstructionBuilder.jump('{memcpy_loop}', 'always');
		const endTest = InstructionBuilder.jump('{memcpy_end}', 'lessThanEq', '__remain', 0);
		/*
		A shared operand arrives as a stable id and has to become a building
		before it can be read. A numeric entry for the other two kinds is a
		local link id (`getlink` turns it into the building). `near` still
		normalises its entry: its pointer value is serialised to a local id as
		well, even though it never follows a chain afterwards.
		*/
		const entry = (block, kind) => kind === 'shared'
			? new Instruction([
				InstructionBuilder.set(`${block}_stable`, block),
				this.sharedStableIdToBuilding(`${block}_stable`, block)
			])
			: InstructionBuilder.getlink(block, block);
		body.concat(entry('__srcblock', srcKind));
		body.concat(entry('__tgtblock', tgtKind));
		body.concat(new InstructionReferrer(loopBack, 'memcpy_loop'));
		body.concat(endTest);
		body.concat(InstructionBuilder.read('__tmp', '__srcblock', '__srcpos'));
		body.concat(InstructionBuilder.write('__tmp', '__tgtblock', '__tgtpos'));
		body.concat(InstructionBuilder.op('add', '__srcpos', '__srcpos', 1));
		body.concat(InstructionBuilder.op('add', '__tgtpos', '__tgtpos', 1));
		/*
		A NEAR pointer stays inside its own building: there is no chain to
		follow and no capacity slot to read. An ordinary linked cell keeps
		user data in slots 1/2, so walking it as a chain would read garbage --
		that is what a `memsp_near` source/destination must not do.
		*/
		if (!srcNear) {
			const srcDone = InstructionBuilder.jump('{memcpy_src_ok}', boundaryCondition,
				'__srcpos', '__srcmax');
			body.concat(InstructionBuilder.read('__srcmax', '__srcblock', 2));
			body.concat(InstructionBuilder.op('sub', '__srcmax', '__srcmax', 1));
			body.concat(srcDone);
			body.concat(InstructionBuilder.read('__curb', '__srcblock', 1));
			if (srcKind === 'shared') {
				const hasNext = InstructionBuilder.jump('{memcpy_src_next}', 'greaterThan',
					'__curb', 0);
				body.concat(hasNext);
				body.concat(InstructionBuilder.set('__error', '"shared pointer out of range"'));
				body.concat(InstructionBuilder.stop());
				body.concat(new InstructionReferrer(hasNext, 'memcpy_src_next'));
				body.concat(this.sharedStableIdToBuilding('__curb', '__srcblock'));
			} else {
				body.concat(InstructionBuilder.getlink('__srcblock', '__curb'));
			}
			body.concat(InstructionBuilder.set('__srcpos', this.reservedSize));
			body.concat(new InstructionReferrer(srcDone, 'memcpy_src_ok'));
		}
		if (!tgtNear) {
			const tgtDone = InstructionBuilder.jump('{memcpy_tgt_ok}', boundaryCondition,
				'__tgtpos', '__tgtmax');
			body.concat(InstructionBuilder.read('__tgtmax', '__tgtblock', 2));
			body.concat(InstructionBuilder.op('sub', '__tgtmax', '__tgtmax', 1));
			body.concat(tgtDone);
			body.concat(InstructionBuilder.read('__curb', '__tgtblock', 1));
			if (tgtKind === 'shared') {
				const hasNext = InstructionBuilder.jump('{memcpy_tgt_next}', 'greaterThan',
					'__curb', 0);
				body.concat(hasNext);
				body.concat(InstructionBuilder.set('__error', '"shared pointer out of range"'));
				body.concat(InstructionBuilder.stop());
				body.concat(new InstructionReferrer(hasNext, 'memcpy_tgt_next'));
				body.concat(this.sharedStableIdToBuilding('__curb', '__tgtblock'));
			} else {
				body.concat(InstructionBuilder.getlink('__tgtblock', '__curb'));
			}
			body.concat(InstructionBuilder.set('__tgtpos', this.reservedSize));
			body.concat(new InstructionReferrer(tgtDone, 'memcpy_tgt_ok'));
		}
		body.concat(InstructionBuilder.op('sub', '__remain', '__remain', 1));
		body.concat(loopBack);
		body.concat(new InstructionReferrer(endTest, 'memcpy_end'));
		funcReg.addFunction(name, body, null, [], true, false, true);
	}

	/**
	 * The helper name for one pair of address spaces. The ordinary/near names
	 * are kept exactly as they were (`__memcpyNearFar`, ...) so existing output
	 * does not change.
	 *
	 * @param {'ordinary'|'near'|'shared'} srcKind
	 * @param {'ordinary'|'near'|'shared'} tgtKind
	 * @returns {string}
	 */
	memcpyHelperName(srcKind, tgtKind) {
		const suffix = kind => kind === 'near' ? 'Near'
			: (kind === 'shared' ? 'Shared' : 'Far');
		if (srcKind === tgtKind && srcKind === 'ordinary') return '__memcpy';
		return `__memcpy${suffix(srcKind)}${suffix(tgtKind)}`;
	}

	/**
	 *
	 * @param {{block: string, pos: string, prefix?: Instruction}} target
	 * @param {{block: string, pos: string, prefix?: Instruction}} source
	 * @param {any} size
	 * @param {FunctionRegisterer} funcReg
	 * @param {'ordinary'|'near'|'shared'} [srcKind='ordinary']
	 * @param {'ordinary'|'near'|'shared'} [tgtKind='ordinary']
	 * @returns {Instruction}
	 */
	outputMemcpyCall(target, source, size, funcReg, srcKind = 'ordinary', tgtKind = 'ordinary') {
		const name = this.memcpyHelperName(srcKind, tgtKind);
		if (!funcReg.functionCollection.has(name)) {
			this.outputMemcpyFunction(funcReg, name, srcKind, tgtKind);
		}
		/*
		The `memcpy` builtin resolves its pointers (a building-backed one has
		to hand over its `_id` register); internal copies such as struct
		assignment still pass the register prefix itself. A caller that has to
		convert a block operand (a shared object's local id -> stable id) can
		attach the conversion instructions as `prefix`.
		*/
		const operand = value => (typeof value === 'string')
			? { block: `${value}_block`, pos: `${value}_pos` }
			: value;
		const src = operand(source), tgt = operand(target);
		const prefix = new Instruction();
		if (src.prefix) prefix.concat(src.prefix);
		if (tgt.prefix) prefix.concat(tgt.prefix);
		const caller = funcReg.getFunctionCall(name,
			new Map([["__srcblock", src.block],
				["__srcpos", src.pos], ["__tgtblock", tgt.block],
				["__tgtpos", tgt.pos], ["__remain", size]]), this);
		return prefix.instructions.length ? new Instruction([prefix, caller]) : caller;
	}
}
