import { ASTNodeType, AttributeClass, ASTNode, CompilationPhase,
	ProgramNode, FunctionDeclarationNode, FunctionCallNode, BuiltinCallNode,
	VariableDeclarationNode, VariableDeclaratorNode, InitializerListNode,
	BinaryExpressionNode, UnaryExpressionNode, AssignmentExpressionNode, 
	CastExpression, LogicalExpressionNode, ConditionalExpressionNode, 
	IfStatementNode, WhileStatementNode, ForStatementNode, ReturnStatementNode,
	CompoundStatementNode, IdentifierNode, NumericLiteralNode, StringLiteralNode,
	CharacterLiteralNode, NullLiteralNode, TypeSpecifierNode, TypedefDeclarationNode,
	StructDefinitionNode, UnionDefinitionNode, StructMemberNode,
	TypeQualifierNode, AsmStatementNode, PointerTypeNode, DeclaratorNode,
	DeletedStatement, ASTBuilder, ASTVisitor, __convert
 } from "./mindcBase.js";

import { SymbolEntry, Scope, TypeInfo, MemberInfo, SemanticAnalyzer } from "./mindcSemantic.js";

import { ArrayStateReferrer, Optimizer } from "./mindcOptimizer.js";

import { Instruction, InstructionBuilder, InstructionReferrer, MemoryBlock, MemoryBlockInfo,
    MemoryManager, FunctionRegisterer, BuildingLinker, SingleInstruction, EmptyInstruction
 } from "./mindcGeneratorBase.js";
import { findRecursiveFunctions } from "./mindcBase.js";
import { makeDiagnostic } from "./mindcDiagnostics.js";
import { chooseCellHelperPlan } from "./mindcArrayHelperCodegen.js";

import { ensureMemspHelper, remoteDeviceRegOf, remoteNameRegOf, RemotePointerRet, RemoteArrayRet, RemoteStoredPointerRet, RemoteStructRet, RemoteNamePointerRet, PackedStructRet, LookupArrayRet, NameStructPointerRet, NameStructDerefRet,
	RemoteStructPointerRet,
	NameArrayRet, ArrayHandleRet, ensureArrayHandle, arrayLengthOfType, componentCountOf, isFlatComponentType, CATEGORY_ALIASES, Globals, VariableRet, ImmediateRet, BasicRet, IntRet, BitfieldRet, BoolRet, FloatRet, ContentRet, packHandle, resliceHandle, HANDLE_MASK, HANDLE_FIELD_BITS, HANDLE_LENGTH_MASK, HANDLE_LENGTH_SHIFT, HANDLE_OFFSET_MASK,
	isNamePointerType, isHandleArrayType, registerElementLayoutOf, structStorageLeafPathsOf, packedStructLookupCompatible,
	TraditionalArrayRet, ArrayRet,
	PointerRet, RefPointerRet, MemPointerRet, VolatilePointerRet, MemoryRefRet, StructRefRet,
	symbolRef, ExportRet, valueClassOf, readThrough, writeThrough, pointerStep,
	RegistryStructRet, NamePointerRet, MemoryNamePointerRet,
	arrayRetOf, selectArrayImplementation, accessCostOf,
	pointerToValue, valueToPointer, contentTypeOf, SPECIAL_CONTENT_TYPES, fixedBuildingAliasOf, isSharedPointerType, isSharedStorageType, isNameableRegisterStruct, pointerAddressSpaceOf,
	stableIdOfBlock, buildingToStableId, localIdToStableId,
	arithmetic, widthOfType, knownContentIdOf, memberTypeOf, InvalidCastException, InfrastructureNotImplementedExpection,
	ENCODED_OFFSET, ENCODED_RADIX
 } from "./mindcInfrastructure.js";

export class InternalGenerationFailure {
	constructor(message, node = null) {
		this.message = message;
		this.node = node;
	}

	toString() {
		return this.message;
	}
}

// TODO: Internal instruction optimizer to solve the 'invaded assigment'
// or through visit-params

// 代码生成器

export class CodeGenerator extends ASTVisitor {
	/**
	 * Record a failure.
	 *
	 * Locations may be passed as a location object, an AST node, or nothing.
	 * `makeDiagnostic` preserves the old `line` / `column` fields and adds a
	 * `range` suitable for a source viewer.
	 *
	 * @param {string} message
	 * @param {any} [location]
	 * @param {object} [extra]
	 */
	addError(message, location = null, extra = {}) {
		this.errors.push(makeDiagnostic({
			severity: 'error',
			stage: 'codegen',
			code: extra.code,
			message,
			location,
			related: extra.related,
			hints: extra.hints,
			fix: extra.fix,
			details: extra.details
		}));
	}

	/**
	 * Record a warning; see `addError`.
	 *
	 * @param {string} message
	 * @param {any} [location]
	 * @param {object} [extra]
	 */
	addWarning(message, location = null, extra = {}) {
		this.warnings.push(makeDiagnostic({
			severity: 'warning',
			stage: 'codegen',
			code: extra.code,
			message,
			location,
			related: extra.related,
			hints: extra.hints,
			fix: extra.fix,
			details: extra.details
		}));
	}

	/**
	 * 
	 * @param {Compiler} compiler 
	 */
    constructor(compiler) {
        super(compiler);
		/**
		 * @type {SemanticAnalyzer}
		 */
		this.semantic = compiler.semanticAnalyzer;
		this.functionCallGraph = compiler.optimizer.functionCallGraph;
		this.arrayState = compiler.optimizer.arrayState;
		this.registryId = 0;
		this.registrySymbolId = 0;
		this.registryPointerSymbolId = 0;
		this.temporarySpaceId = 0;
        this.outputCode = new Instruction();
		this.memory = new MemoryManager(compiler.memoryInfo);
		const optimizeOption = compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		this.checkShared = optimizeOption.checkShared === true;
		this.functionManagement = new FunctionRegisterer(this.memory,
			optimizeOption.stackCheck, optimizeOption.stackUnderflow,
			optimizeOption.sharedIdMode ?? 'auto');
		/**
		 * The object-oriented value layer (see mindcInfrastructure.js).
		 * @type {Globals}
		 */
		this.glob = new Globals(this.memory,
			/**
			 * Temporary symbols (NOT registers!): they are the only storage that
			 * survives nested evaluation and recursive calls.
			 * @param {TypeInfo?} type
			 * @param {string?} kind
			 * @returns {string}
			 */
			(type, kind) => this.getTempSymbol(type, kind).getAssemblySymbol(),
			this.semantic, this.functionManagement, this);
		this.currentFunction = "";
		this.currentReturns = [];
		this.currentBreaks = [];
		this.currentContinues = [];
		this.breakStack = [];
		this.continueStack = [];
		this.switchSerial = 0;
		/**
		 * @type {Scope}
		 */
		this.currentScope = null;
		this.errors = [];
		this.warnings = [];
		
		this.targetVersion = this.compiler ? this.compiler.config.getAttribute('targetVersion') : 0;
		this.guaranteeTemporarySymbolReg = true;
	}
    
	/**
	 * `#pragma checkShared`: every configured shared block has to exist and be
	 * at least as large as the layout this program was compiled against. The
	 * build-time manifest compares the CONFIGURATIONS; this reads the actual
	 * capacity slot at startup, so a smaller linked bank is caught before the
	 * first shared read.
	 *
	 * @returns {Instruction}
	 */
	outputSharedMemoryCheck() {
		const result = new Instruction();
		const shared = this.memory.memoryBlocks.filter(block => block.role === 'shared');
		shared.forEach((block, index) => {
			result.concat(InstructionBuilder.read('__sharedcap', block.name, 2));
			const fits = InstructionBuilder.jump(`{shared_ok_${index}}`,
				'greaterThanEq', '__sharedcap', String(block.size));
			result.concat(fits);
			result.concat(InstructionBuilder.set('__error',
				'"shared memory is smaller than the compiled layout"'));
			result.concat(InstructionBuilder.stop());
			result.concat(new InstructionReferrer(fits, `shared_ok_${index}`));
		});
		return result;
	}

	/**
	 * 
	 * @param {ASTNode} ast Root program node of the program
	 */
    generate(ast) {
		// Kept so that whole-program queries (how often an array is indexed)
		// can look at the tree while bodies are being emitted.
		this.ast = ast;
		this._subscriptCounts = new Map();
		this._arrayAccessCounts = new Map();
		this._arrayEscapeCache = new Map();
		/*
		True while a FILE-SCOPE declaration's initializer is generated. That
		code is emitted into the boot block, before the helper chunks publish
		their addresses, so a copy that needs `__pointerForward` cannot run
		there. See `visitVariableDeclarator`.
		*/
		this.generatingBootInitializer = false;
        // 将AST转换为目标代码
        let result = new Instruction(), success = true;
		try {
			let noMemory = this.compiler.config.getAttribute('noMemory');
			if (this.memory.memoryBlocks.length == 0) {
				noMemory = true;
			}
			this.heapMemoryRequired = false;
			this.recursiveInfo = findRecursiveFunctions(this.functionCallGraph);
			this.currentScope = this.semantic.globalScope;
			this.markArrayStatus(this.currentScope, this.arrayState);
			/**
			 * @type {SymbolEntry[]}
			 */
			/*
			The layout of an array is decided once and cached, and `encoded`
			needs the contents to build its table -- so they have to be known
			BEFORE anything asks for `arrayStyleFor`. Optimizer-tracked arrays
			already carry theirs.
			*/
			this.collectGlobalArrayValues(ast);
			let globalRegs = [];
			if (ast.scope) {
				globalRegs = this.processHeapMemory(ast.scope);
				// Configure these global ones by writing into results
			}
			else this.addWarning('Program has no global scope');
			/*
			this.semantic.typeTable.forEach(elem => {
				elem.initializeReferenceTable();
			});
			*/
			this.RValueAssigner = this.memory.currentState().duplicate();
			this.RValueMax = 0;
			const buildings = new BuildingLinker(this.memory.memoryBlocks.map(block => block.name), 
				this.functionManagement, this.compiler);
			if (!noMemory) {
				result.concat(buildings.outputLinkInitializer());
				result.concat(this.memory.outputLinkInitializer());	
				if (this.checkShared) result.concat(this.outputSharedMemoryCheck());
			}
			/*
			`memsp_near` needs the link INDEX of a building. For one that is
			named directly (`auto device cell2;`) that number never changes, so
			find it here, together with the memory blocks, instead of on every
			call.
			*/
			this._memspDevices = this.collectMemspDevices(ast);
			this._memspDevices.forEach(name => {
				const symbol = this.semantic.globalScope?.lookup?.(name) ?? null;
				if (!symbol || !symbol.isAutoDevice) return;
				result.concat(this.outputDeviceLinkScan(symbol));
			});
			if (!noMemory && !this.compiler.config.getAttribute('noPointerFunction')) {
				// Only the stack frame walker gets the capacity check; ordinary pointer
			// stepping keeps the old behaviour.
			result.concat(this.memory.outputPointerForwardFunction(
				this.functionManagement, '__pointerForward', '__ptr', true, false));
				result.concat(this.memory.outputPointerBackwardFunction(this.functionManagement));
				result.concat(this.memory.outputMemcpyFunction(this.functionManagement));
			}
			/*
			Nothing is linked, yet something has to live in memory (a `volatile`
			variable, say): the generated code would read and write a block that
			does not exist, so refuse instead.
			*/
			if (noMemory && this.heapMemoryRequired) {
				this.addError('This program needs at least one memory block: some variables have to be'
					+ ' stored in memory (volatile, arrays in recursive functions, a variable whose'
					+ ' address is taken by an ordinary pointer, ...). Link a memory cell, or keep'
					+ ' such a variable out of memory: with no block linked a pointer has to hold the'
					+ ' NAME of its target, which you can ask for with #pragma optimize(pointer),'
					+ ' int *byname p, or byname(&x) (the name representation needs target v150+).');
			}
			const programBody = this.visit(ast);
			const mainSymbol = programBody.getAttribute('mainSymbol');
			result.concat(programBody);
			if (!noMemory) {
				this.memory.forwarding(this.RValueMax);
				result.concat(this.functionManagement.getSystemInitializer(this.memory));
			}
			
			globalRegs.forEach(symbol => {
				symbol.memberHandler.stackSymbols.forEach(tmps => {
					const tmpAssembly = tmps.getAssemblySymbol();
					const ref = symbol.memberHandler.regStructMem.get(tmpAssembly);
					result.concat(tmps.memoryLocation.getAssignmentInstruction(ref));
				});
			});

			/*
			Declarations for the other processor, once, before main runs.
			*/
			result.concat(this.emitRemoteDeclarations());
			if (mainSymbol) {
				result.concat(this.functionManagement.getFunctionCall('main', new Map(), this.memory, true));
			} else {
				this.addWarning('No main function in program');
			}
		} catch (error) {
			success = false;
			const known = error instanceof InternalGenerationFailure;
			this.addError(
				known ? error.message : `Internal compiler error: ${error.message}`,
				error.node ?? null,
				known ? { code: 'E_GENERATION' }
					: { code: 'E_CODEGEN_INTERNAL', details: { stack: error.stack ?? null } });
		}
		return {
			success: success,
			result: result,
			errors: this.errors,
			warnings: this.warnings,
			memory: this.memory
		}
    }

	/**
	 * 
	 * @param {Scope} scope 
	 * @param {ArrayStateReferrer} arr 
	 */
	markArrayStatus(scope, arr) {
		scope.recursivelyGetAllSymbols().forEach(symb => {
			const symbAssembly = symb.getAssemblySymbol();
			symb.arrayStyle = arr.query(symbAssembly);
		});
	}

	/**
	 * Decide where every symbol of a scope lives and give it memory when it
	 * needs some.
	 *
	 * Three independent questions are answered for every symbol:
	 *
	 *  1. *Does the object live in memory?* (`accessThroughPointer`)
	 *     - `volatile` : the variable MUST be in memory, whatever its type.
	 *       Note that `volatile int *p` is not volatile itself -- only the
	 *       thing it points at is. `int *volatile p` is.
	 *     - `&x` is taken somewhere (`isAddressed`);
	 *     - the function is recursive and the variable is not `static`: a
	 *       register does not survive the nested call;
	 *     - `mustAlloc` was asked for by the caller.
	 *
	 *  2. *Is the value itself a pointer?* (`implementAsPointer`, two words)
	 *     pointer / array / a struct that is implemented through memory.
	 *     Independent from (1): `int *volatile p` is both.
	 *
	 *  3. *How much memory, and where?* -- see `allocateSymbolMemory`.
	 *
	 * @param {Scope} scope
	 * @param {boolean} [staticAllocOnly=false]
	 * @param {boolean} [mustAlloc=false]
	 * @param {string} [insideFunctionName=""]
	 * @returns {SymbolEntry[]}
	 */
	processHeapMemory(scope, staticAllocOnly = false, mustAlloc = false, insideFunctionName = "") {
		const functionName = (scope.astNode && scope.astNode.type === 'FunctionDeclaration')
			? scope.astNode.name : insideFunctionName;
		// Anything inside a recursive function has to be reachable after the
		// nested call returns, which a register is not.
		if (functionName && this.recursiveInfo.has(functionName)) {
			mustAlloc = true;
		}
		/**
		 * @type {SymbolEntry[]}
		 */
		let regStructHandling = [];

		const context = { staticAllocOnly, mustAlloc, functionName };

		const handler = symbol => {
			this.decideSymbolStorage(symbol, context);
			this.allocateSymbolMemory(symbol, context);
			if (symbol.isStructOrUnion() && symbol.isRegistryStruct?.()) {
				regStructHandling.push(symbol);
			}
		};

		scope.getAllSymbols().forEach(symb => void(handler(symb)));
		scope.children.forEach(child => {
			this.processHeapMemory(child, true, mustAlloc, functionName);
		});

		return regStructHandling;
	}

	/**
	 * Whether a pointer to this struct may carry member NAMES rather than an
	 * address. Enabled by `#pragma optimize(struct_pointer[, n])`; `n` limits
	 * how many registers the packet may take.
	 *
	 * @param {TypeInfo?} type The struct type
	 * @returns {boolean}
	 */
	structNamePointerAllowed(type = null, explicit = false) {
		if (!type || !type.isTypeInfo) return false;
		/*
		Only a struct or a union has MEMBERS to carry by name. Without this a
		pointer to a plain `int` qualified too: `(type.members ?? []).every(...)`
		is vacuously true for an empty list, so `int *ss = byname(&c)` was given
		a struct name packet instead of a name pointer -- and writing through it
		then did nothing at all.
		*/
		if (type.kind !== 'struct' && type.kind !== 'union') return false;
		const version = (this.semantic.targetVersion ?? this.compiler?.config?.getAttribute('targetVersion') ?? 0);
		if (version < 150) return false;
		if (explicit) return isNameableRegisterStruct(type);
		const config = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		if (config.doStructPointerOptimize !== true) return false;
		/*
		Only a FLAT struct can be carried this way: a member that is itself a
		struct has no single register name to store.
		*/
		const members = type.members ?? [];
		if (!members.every(m => isFlatComponentType(m.type ?? m.memberType))) return false;
		const count = componentCountOf(type);
		/*
		No number given: 4 registers when a memory block exists (so a big
		struct still has somewhere to go), unbounded when none does.
		*/
		const given = config.structPointerThreshold;
		const limit = (typeof given === 'number') ? given
			: ((this.memory?.memoryBlocks?.length ?? 0) > 0 ? 4 : Infinity);
		return count <= limit;
	}

	/*
	Whether pointers that store the NAME of their target are in use.

	They need `read`/`write @this <name>`, which only exists from v150 on, and
	they are never used implicitly: the user has to ask for them, either with
	`#pragma optimize(pointer)` (which makes every eligible pointer a name
	pointer) or explicitly, per pointer, with `int *byname p`, `p = byname(&x)`
	or a `byname` parameter.

	`symbol` is the pointer when the question is about one particular pointer.
	`forcedNamePointer` is set on the two ends of an explicit request -- on the
	pointer that is declared `*byname`, and on the target of `byname(&x)` -- so
	passing either of them answers "yes, the user asked".
	*/
	namePointerAllowed(symbol = null) {
		const version = (this.semantic.targetVersion ?? this.compiler?.config?.getAttribute('targetVersion') ?? 0);
		if (symbol && symbol.forcedNamePointer === true) return version >= 150;
		const config = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		if (config.doPointerOptimize !== true) return false;
		return version >= 150;
	}

	/**
	 * Whether the symbol's function is recursive. Everything local to one has to
	 * live in memory.
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	isInRecursiveFunction(symbol) {
		if (symbol.isStatic || symbol.isPersistent) return false;
		const region = symbol.getFunctionRegion?.() ?? null;
		return !!region && this.recursiveInfo.has(region);
	}

	/**
	 * A shared object lives in shared memory, so every pointer reachable
	 * through its type must also point at shared memory. Walk the type graph
	 * and reject the combinations that cannot be portable:
	 *
	 *   - an ordinary pointer member/element;
	 *   - `byname` / `byvaluename` / `near` / `remote` pointers;
	 *   - function pointers and device handles.
	 *
	 * Self-referential structs are handled with `seen`.
	 *
	 * @param {TypeInfo} type
	 * @param {any} location
	 * @param {Set<any>} [seen]
	 * @returns {void}
	 */
	validateSharedStorageType(type, location, seen = new Set()) {
		if (!type || type.isTypeInfo !== true || seen.has(type)) return;
		seen.add(type);

		const isFunction = type.kind === 'function'
			|| type.isFunctionPointer === true
			|| !!type.functionTo
			|| (type.kind === 'pointer'
				&& (type.pointerTo?.kind === 'function'
					|| type.pointerTo?.isFunctionPointer === true));
		if (isFunction) {
			this.addError('a function pointer cannot be stored in shared memory: '
				+ 'its line number is local to one program', location);
			return;
		}

		if (type.kind === 'device' || type.name === 'device') {
			this.addError('a device handle cannot be stored in shared memory: '
				+ 'it names a building on this processor', location);
			return;
		}

		if (type.kind === 'pointer') {
			const space = pointerAddressSpaceOf(type);
			if (space === 'name' || space === 'remote' || space === 'near') {
				this.addError(`a ${space} pointer cannot be stored in shared memory: `
					+ `its representation is not a shareable memory address`, location);
				return;
			}
			const autoQualifiers = [
				...(type.qualifiers ?? []),
				...(type.pointerTo?.qualifiers ?? [])
			];
			if (autoQualifiers.includes('auto')) {
				this.addError('an \'auto\' pointer member of a shared object has no '
					+ 'decided address space yet: write an explicit shared pointee '
					+ '(\'shared T *p\') for now', location);
				return;
			}
			if (!isSharedPointerType(type)) {
				this.addError('a pointer stored in shared memory must point at shared '
					+ 'memory: write \'shared T *\'', location);
				return;
			}
			this.validateSharedStorageType(type.pointerTo, location, seen);
			return;
		}

		if (type.kind === 'array') {
			/*
			A handle is ONE packed register holding the get/set helper entry
			points -- line numbers in THIS program. Another processor would
			unpack its own helpers, or read whatever happens to be at those
			addresses. A fixed array has a memory image and is fine.
			*/
			if (widthOfType(type) === 1) {
				this.addError('an array handle cannot be stored in shared memory: '
					+ 'its accessor entry points are line numbers local to one program',
					location);
				return;
			}
			this.validateSharedStorageType(type.pointerTo, location, seen);
			return;
		}

		if (type.kind === 'struct' || type.kind === 'union') {
			for (const member of type.members ?? []) {
				this.validateSharedStorageType(member.type, location, seen);
			}
		}
	}

	/**
	 * Work out the storage class of one symbol: whether it lives in memory, and
	 * whether its value is a pointer.
	 *
	 * @param {SymbolEntry} symbol
	 * @param {{staticAllocOnly: boolean, mustAlloc: boolean, functionName: string}} ctx
	 * @returns {void}
	 */
	decideSymbolStorage(symbol, ctx) {
		const type = symbol.myType();
		const kind = (type && type.kind) ? type.kind : 'basic';
		const isStructLike = ['struct', 'union'].includes(kind);
		const isPointerLike = ['pointer', 'array'].includes(kind);
		/*
		`shared` on the OBJECT (`shared int data[4]`, `int *shared slot`)
		places it in a shared block. `shared int *p` is different: only the
		pointee is shared, and `p` itself stays private.
		*/
		/*
		A shared pointee and a name/near/remote pointer representation are two
		incompatible address spaces. The conversion rules already refuse a
		cast between them; the declaration itself has to be refused too.
		*/
		if (kind === 'pointer' && isSharedPointerType(type)) {
			const space = pointerAddressSpaceOf(type);
			if (space === 'name' || space === 'near' || space === 'remote') {
				this.addError(`'${symbol.name}' combines a shared pointee with a `
					+ `${space} pointer: 'shared' and '${space}' are different address `
					+ `spaces and do not convert`,
					symbol.location);
			}
		}
		const sharedStorage = isSharedStorageType(type);
		if (sharedStorage && symbol.kind !== 'function') {
			if (symbol.kind === 'parameter') {
				this.addError(`'${symbol.name}' is a shared object parameter: a `
					+ `shared object needs a fixed memory block, while a parameter `
					+ `lives in the current stack frame`, symbol.location);
			} else if (symbol.scope !== this.semantic?.globalScope) {
				this.addError(`'${symbol.name}' is a local shared object: only `
					+ `file-scope objects can be placed in a shared block`,
					symbol.location);
			}
			/*
			A pointer STORED in shared memory must also point at shared memory:
			its two cells are read by another processor, so a processor-local
			link id would be meaningless there.
			*/
			if (kind === 'pointer' && !isSharedPointerType(type)) {
				this.addError(`'${symbol.name}' is stored in shared memory but `
					+ `points to ordinary memory: write 'shared T *shared `
					+ `${symbol.name}' so the stored address is portable`,
					symbol.location);
			}
			/*
			The top-level check only sees the object itself. Pointers nested in
			a struct/union member or an array element are just as impossible to
			share when they hold a local address.
			*/
			this.validateSharedStorageType(type, symbol.location);
		}

		/* ---------- 1. Does it have to live in memory? ---------- */
		const recursive = this.isInRecursiveFunction(symbol);
		/*
		`&x` normally forces x into memory -- but when the address is only ever
		taken by NAME pointers it is the *name* that is needed, and x can stay
		where it is. (Not in a recursive function: the register is gone by the
		time the nested call returns.)
		*/
		/*
		`namePointersOnly` is written by the name pointer analysis, which is the
		one place that decides the representation: it has already refused a
		program that asks for a name it cannot have, and it needs v150, so it is
		read here rather than re-derived. `forcedNamePointer` covers a target
		named by an explicit `byname(&x)` whose pointer is not a variable of this
		scope.
		*/
		let addressedByName = symbol.namePointersOnly === true
			|| (symbol.forcedNamePointer === true && this.namePointerAllowed(symbol));
		/*
		`&q.data` names the handle member's register (`X.data`). The struct
		has to stay a group of registers with stable names; if this object is
		forced into memory (recursive, volatile, shared, an address taken
		elsewhere), the name would not exist and the pointer would read a
		register nothing ever wrote.
		*/
		if (symbol.memberAddressedByName === true) {
			const demandsMemory = isStructLike && !!type?.isStrictPointerImpl?.();
			if (recursive || symbol.isVolatile || sharedStorage || ctx.mustAlloc
				|| demandsMemory || symbol.isAddressed === true) {
				this.addError(
					`Cannot keep '${symbol.name}' in registers: a handle member of it is reached `
					+ `through a name pointer, and that name needs the object's registers to stay put. `
					+ `Copy the handle into a handle variable first ('int h[] = ${symbol.name}.<member>;') `
					+ `and point at h`,
					symbol.location ?? null);
			} else {
				addressedByName = true;
				symbol.namePointersOnly = true;
			}
		}
		/*
		A `register` struct reached through a name packet: the pointer holds
		member names, so the struct itself never needs an address. If the
		packet is not allowed here (too wide for the threshold, or no
		`struct_pointer`), fall back to the ordinary memory representation
		rather than leaving a struct in registers that has no address.
		*/
		if (symbol.addressedByName === true) {
			if (isStructLike && !this.structNamePointerAllowed(type,
				symbol.forcedNamePointer === true)) {
				symbol.addressedByName = false;
			} else {
				addressedByName = true;
			}
		}
		/*
		`&x` used as a builtin OUTPUT parameter: the machine instruction takes
		the name of the register, so x needs no memory -- at any version, with or
		without the name pointer pragma. (See SemanticOptimizer.analyzeNamePointers.)
		*/
		/*
		How the address of this variable is taken decides whether it really has
		to live in memory (see SemanticAnalyzer.collectAddressUses):
		  - only by `ulocate` / `ucontrol`, which take register NAMES: no memory
		    needed, at any version;
		  - also by a pointer: memory is needed unless every such pointer keeps
		    names (or is never used), which the analysis records on the pointer
		    itself -- asking again here is what let the two disagree.
		*/
		const addressUses = this.semantic?.addressUseTable?.get(symbol.getAssemblySymbol?.() ?? symbol.name) ?? null;
		/*
		`&x` stored into a pointer MEMBER (`struct S s = {7, &x};`) is a
		real-address use that no pointer variable can turn into a name. It is
		counted separately from `other` so an `auto`/`byname` call argument
		(which may legitimately become a name) does not force memory.
		*/
		const hasAggregateAddressUse = (addressUses?.aggregate ?? 0) > 0;
		/*
		`byname(&x)` asks for x's register NAME, while storing `&x` into a
		pointer member needs its real block/position. A register cannot be
		both; leaving it to code generation produced a pointer pair with an
		unset block and a runtime trap.
		*/
		if (hasAggregateAddressUse && symbol.forcedNamePointer === true) {
			this.addError(
				`Variable '${symbol.name}' is named by 'byname' but also has its real address stored in a pointer member; `
				+ `use the name representation everywhere or keep the address everywhere`,
				symbol.location ?? null);
		}
		const pointerTakers = [...(addressUses?.pointers ?? [])]
			.map(name => this.currentScope?.lookup?.(name) ?? this.semantic?.globalScope?.lookup?.(name) ?? null);
		const onlyBuiltinOutputs = !!addressUses && addressUses.other === 0
			&& addressUses.pointers.size === 0 && addressUses.builtin > 0
			&& !hasAggregateAddressUse;
		/*
		Every pointer that takes `&x` has to really HOLD A NAME. A pointer the
		analysis refused (because it is stepped, indexed, or otherwise needs a
		real address) leaves `usesNamePointer` unset -- and taking its silence
		for consent made x stay in a register while the pointer read it as a
		pair of block/offset registers that were never assigned.
		*/
		const takenByNamePointers = !!addressUses && addressUses.other === 0
			&& addressUses.pointers.size > 0
			&& !hasAggregateAddressUse
			&& pointerTakers.length > 0
			&& pointerTakers.every(p => p !== null && p.usesNamePointer === true);
		const addressedAsOutput = symbol.addressedAsBuiltinOutput === true
			|| onlyBuiltinOutputs || takenByNamePointers;
		/*
		A struct whose very DEFINITION demands memory -- it embeds an array, or
		another such struct -- can never be a group of registers, so it is forced
		into memory regardless of how it is used. (`&s` sets the same flag on a
		copy of the type, see `SemanticAnalyzer.memoryVariantOf`.)
		*/
		const structDemandsMemory = isStructLike
			&& !!(type && typeof type.isStrictPointerImpl === 'function' && type.isStrictPointerImpl());
		const forced = ctx.mustAlloc || recursive || symbol.isVolatile || structDemandsMemory
			|| (symbol.isAddressed && !addressedByName && !addressedAsOutput);

		/*
		`volatile` means "keep this variable in memory". It applies to the
		variable itself, so `int *volatile p` is a pointer that is kept in
		memory -- while `volatile int *p` is an ordinary register pointer whose
		target happens to be volatile. `TypeInfo.isVolatile()` already makes
		that distinction.
		*/
		const selfVolatile = symbol.isVolatile === true || (type && type.isVolatile && type.isVolatile());

		/*
		A variable that is only ever reached through a name pointer can stay in a
		register: the name alone is enough to find it. Not inside a recursive
		function though -- the register would be gone when the call returns.
		*/
		const staysInRegister = !forced && !sharedStorage
			&& (addressedByName || addressedAsOutput);

		if (staysInRegister) {
			symbol.accessThroughPointer = false;
			symbol.needMemoryAllocation = false;
			/*
			Tell the value classes that `&x` is the NAME of x: a name pointer
			storing it, or a builtin output parameter, never asked for a real
			address. Without this, `int *p = &x;` would demand one.
			*/
			if (!symbol.namePointersOnly && (onlyBuiltinOutputs || takenByNamePointers)) {
				symbol.namePointersOnly = true;
			}
		} else if ((forced || selfVolatile || sharedStorage) && symbol.kind !== 'function') {
			if (isStructLike) {
				// A struct in memory is reached through a pointer (recursive processor)
				symbol.implementAsPointer = true;
			}
			if (isPointerLike && !isStructLike) {
				// The value is still a pointer; it just happens to be stored in memory
				symbol.implementAsPointer = true;
				if (kind === 'pointer') symbol.accessThroughPointer = true;
			}
			symbol.needMemoryAllocation = true;
			if (!isPointerLike && !isStructLike && selfVolatile) {
				// A plain value kept in memory (a `volatile int`, say)
				symbol.accessThroughPointer = true;
			}
		}

		/* ---------- 2. Per-kind bookkeeping ---------- */
		if (symbol.kind !== 'function') {
			if (symbol.kind === 'parameter' && !recursive
				&& !ctx.mustAlloc && !symbol.isVolatile) {
				// A parameter of a non-recursive function is a register
				symbol.size = type?.isVLA ? 2 : (type ? type.size : 1);
				if (isPointerLike) symbol.implementAsPointer = true;
				if (type?.isVLA) {
					symbol.needMemoryAllocation = false;
					symbol.accessThroughPointer = false;
				}
				return;
			}
			symbol.size = type ? type.size : 1;
			switch (kind) {
				case 'struct':
				case 'union': {
					/*
					A registry struct keeps every member in a register, but a member
					that needs memory of its own (an array, for instance) has to be
					given some -- and since a recursive call may need any number of
					them, the whole struct is memory implemented instead (see
					`TypeInfo.isStrictPointerImpl`). Here we only handle what is
					left: a registry struct with no such member needs nothing.
					*/
					const { stackSymbols, regStructMem } = this.handleStructExtra([symbol], symbol.scope, false);
					stackSymbols.forEach(symb => {
						this.decideSymbolStorage(symb, ctx);
						this.allocateSymbolMemory(symb, ctx);
					});
					const immediate = !ctx.staticAllocOnly || symbol.isStatic || symbol.isPersistent || symbol.isVirtualSymbol;
					if (immediate) symbol.memberHandler = { stackSymbols, regStructMem };
					break;
				}
				case 'device':
				case 'null':
				case 'null_t':
					if (symbol.isAutoDevice) {
						symbol.implementAsPointer = false;
					} else if (staysInRegister) {
						/*
						`&d` handed to a builtin: the device keeps its register
						and is named by it, so it is not stored in memory after
						all -- which it could not be anyway.
						*/
					} else if (symbol.accessThroughPointer || symbol.implementAsPointer || symbol.needMemoryAllocation) {
						const diagnosis = `symbol ${symbol.name} with device-like type ('device' or 'content_t') is stored in memory. This will result in data loss.`;
						if (this.compiler.config.getAttribute('noDevicePointerError')) {
							this.addWarning(diagnosis);
						} else {
							this.addError(diagnosis);
						}
					}
					break;
				case 'basic':
					break;
				case 'pointer':
					symbol.size = 2;
					symbol.implementAsPointer = true;	// There's no need to give them memory space
					break;
				case 'array':
					if (type?.isVLA) {
						/*
						A VLA parameter is a pointer pair into memory; its
						dimensions are runtime values, so neither `size` nor the
						open-handle path applies.
						*/
						symbol.isVLA = true;
						symbol.size = 2;
						symbol.implementAsPointer = true;
						symbol.needMemoryAllocation = false;
						symbol.accessThroughPointer = false;
						break;
					}
					/*
					An unbound handle (`int a[];` with no initializer) is ONE
					register: the cell that will hold a packed handle once `a = b;`
					binds it. `type.size` is NaN while the length is open, and the
					cell has no address -- so keep it as the single register it
					takes, with no memory allocation. Only a forced memory context
					(recursive function, `volatile`, or an address that cannot be
					taken by name) could not represent that, so it is refused
					instead of emitting code that reads a register nobody fills.
					*/
					if (symbol.isUnboundHandle === true) {
						if (forced || selfVolatile) {
							this.addError(
								`An unbound handle lives in one register: it cannot survive a ` +
								`recursive call or a volatile block. Bind '${symbol.name}' before ` +
								`the recursion instead`, symbol.location);
							break;
						}
						symbol.size = 1;
						symbol.implementAsPointer = true;
						symbol.needMemoryAllocation = false;
						break;
					}
					/*
					With `#pragma optimize(array)`, the layout is chosen here,
					before memory is handed out. A register layout has no cells
					of its own, so asking the allocator for them would waste the
					very resource the cost model just spent.
					*/
					if (!sharedStorage && this.automaticArraySelectionAllowed(symbol)
						&& this.arrayStyleFor(symbol).type !== 'traditional') {
						symbol.size = type ? type.size : symbol.size;
						symbol.implementAsPointer = true;
						symbol.needMemoryAllocation = false;
						symbol.accessThroughPointer = false;
						break;
					}
					symbol.size = type ? type.size : symbol.size;
					symbol.implementAsPointer = true;
					symbol.needMemoryAllocation = true;
					break;
				case 'function':
					break;
				default:
					// struct/union, etc.
					symbol.implementAsPointer = true;
					symbol.needMemoryAllocation = true;
					//symbol.accessThroughPointer = false;	// They aren't actually pointers
					// BE ADVISED: This implementation means that struct and union ARE CONSIDERED
					// 'access through pointer' but not a real pointer.
					break;
			}
			if (sharedStorage) {
				symbol.needMemoryAllocation = true;
				if (kind === 'pointer' || kind === 'basic') {
					symbol.accessThroughPointer = true;
				}
				if (kind === 'pointer') symbol.implementAsPointer = true;
			}
		}
	}

	/**
	 * Give a symbol the heap space it asked for in `decideSymbolStorage`.
	 *
	 * An array is special: if there is no room left it can be held in registers
	 * instead (see `arrayStyleFor`), unless it must be in memory anyway
	 * (recursion, `volatile`).
	 *
	 * @param {SymbolEntry} symbol
	 * @param {{staticAllocOnly: boolean, mustAlloc: boolean, functionName: string}} ctx
	 * @returns {void}
	 */
	allocateSymbolMemory(symbol, ctx) {
		if (!(symbol.accessThroughPointer || symbol.needMemoryAllocation)) return;
		if (symbol.kind === 'function') return;

		const immediate = !ctx.staticAllocOnly || symbol.isStatic || symbol.isPersistent || symbol.isVirtualSymbol;
		if (!immediate) {
			/*
			The allocation is deferred to the top of the function call. Note it
			anyway: with no memory block linked at all the later attempt cannot
			succeed either, and the program has to be rejected.
			*/
			if (!this.canDegradeToRegisters(symbol)) this.heapMemoryRequired = true;
			symbol.needMemoryAllocation = true;
			return;
		}

		const sharedStorage = isSharedStorageType(symbol.myType());
		const allocationRole = sharedStorage ? 'shared' : 'private';
		const sharedInitialized = allocationRole !== 'shared' || (
			symbol.isNoInit !== true
			&& (symbol.isExtern !== true || symbol.hasInitializer === true));
		const allocator = (size, requireNear, name, role = allocationRole,
			initialized = sharedInitialized) => {
			let allocated = false;
			let location = null;
			if (role === 'shared') {
				try {
					location = this.memory.assign(name, size, 'shared', initialized);
					allocated = true;
				} catch (e) {
					allocated = false;
					location = null;
				}
				return { position: location, near: false, success: allocated };
			}
			if (requireNear) {
				let attempt = this.memory.currentState().duplicate(), skippedPage = 0;
				while (!attempt.full && attempt.currentRemain() < size) {
					attempt.skipToNextPage();
					skippedPage++;
				}
				if (attempt.full) {
					this.addWarning(`Cannot assign a complete block for ${name}`);
					requireNear = false;
				} else {
					location = attempt.duplicate();
					this.memory.pushStack();
					this.memory.setState(attempt.forwarding(size));
					if (skippedPage > 0) {
						this.addWarning(`Skipping ${skippedPage} page(s) for near pointer assignment. This may cause memory insufficiency`);
					}
					allocated = true;
				}
			}
			if (!allocated) {
				try {
					location = this.memory.assign(name, size);
					allocated = true;
				} catch (e) {
					// Out of memory: the caller decides whether that is fatal
					allocated = false;
					location = null;
				}
			}
			if (!allocated || !location) {
				return { position: null, near: false, success: false };
			}
			const dupSymb = location.duplicate();
			if (dupSymb.forwarding(size).block === location.block) {
				requireNear = true;
			}
			return { position: location, near: requireNear, success: allocated };
		};

		symbol.needMemoryAllocation = true;
		const result = allocator(symbol.size, symbol.isNearPointer, symbol.getAssemblySymbol());
		if (!result.success || !result.position) {
			if (allocationRole === 'shared') {
				this.heapMemoryRequired = true;
				symbol.memoryAllocationFailed = true;
				this.addError(`Cannot place shared object '${symbol.getAssemblySymbol()}' `
					+ `in a shared memory block: add one, or make an existing block larger`,
					symbol.location);
				return;
			}
			const canUseRegisters = this.canDegradeToRegisters(symbol);
			symbol.memoryAllocationFailed = true;
			if (!canUseRegisters) {
				this.heapMemoryRequired = true;
				const hasPrivateBlock = this.memory.memoryBlocks
					.some(block => block.role !== 'shared');
				this.addError(`Cannot assign memory for symbol ${symbol.describe()}`
					+ (hasPrivateBlock ? ''
						: ': no private memory block is configured, and a shared '
							+ 'block cannot hold the stack or a private object'));
				return;
			}
			this.addWarning(`Not enough memory for ${symbol.describe()}; it will be held in registers instead`);
			symbol.needMemoryAllocation = false;
			symbol.implementAsPointer = false;
			symbol.accessThroughPointer = false;
			symbol.memoryLocation = null;
			/*
			An automatic choice made before allocation may have been
			`traditional`. It is no longer valid now that there is no memory,
			so forget it and let the cost model see the new fact.
			*/
			if (symbol.chosenArrayStyle?.reason === 'automatic cost model') {
				delete symbol.chosenArrayStyle;
			}
			// Pick the register layout now, while "no memory" is still true
			this.arrayStyleFor(symbol);
			return;
		}
		if (!['pointer'].includes(symbol.myType()?.kind)) {
			symbol.isNearPointer = result.near;
		}
		symbol.memoryLocation = result.position;
		if (symbol.requireExtraMemory()) {
			/*
			`.__pointer` is the access-through-pointer address cache: a
			program-local pair holding THIS processor's link id. For a shared
			object it must not be allocated in the shared cursor -- that would
			shift every later shared object, so whether a program takes
			`&data[i]` would silently change the cross-program ABI, and a local
			link id would be written into shared memory. Keep it in private
			scratch instead.
			*/
			const additionalRole = allocationRole === 'shared' ? 'private' : allocationRole;
			// Additional space: `X.__pointer` holds the address of the data
			const additional = allocator(2, true, `${symbol.getAssemblySymbol()}.__pointer`,
				additionalRole);
			if (!additional.success) {
				this.addError(`Cannot assign essential additional memory for symbol ${symbol.describe()}`);
				symbol.memoryAllocationFailed = true;
				return;
			}
			symbol.isExtraNear = additional.near;
			symbol.extraMemoryLocation = additional.position;
		}
	}

	/**
	 * Whether this symbol may be held in registers when there is no memory left.
	 *
	 * Only an array has such a form: its elements become registers of their own
	 * (see `arrayStyleFor`). For anything else "no memory" means the program
	 * cannot be represented at all, and the caller has to say so. Answering
	 * `true` for every ordinary value here is what hid the problem -- a `&x`
	 * that had nowhere to live was quietly treated as a name, and the emitted
	 * `getlink <p>_block` read a register nothing had ever written.
	 *
	 * Not for a `volatile` array (it has to be in memory by definition), and not
	 * inside a recursive function (a register would be overwritten by the nested
	 * call, and the layout needs a slot per activation anyway).
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	canDegradeToRegisters(symbol) {
		/*
		A variable whose address is never formed does not need memory, whatever
		its type. The name pointer analysis works that out: it is the only place
		that knows who takes the address of what, and it marks such a variable
		`namePointersOnly`. `remote int *p = &rs;` is the case that matters --
		the pointer is a (processor, name) pair, so `rs` is never addressed here
		and refusing to build a program that needs no memory was wrong.
		*/
		if (symbol?.namePointersOnly === true) return true;
		const kind = (symbol.myType?.() ?? null)?.kind ?? null;
		if (kind !== 'array') return false;
		return this.forcedTraditionalReason(symbol) === null;
	}

	requireRValueMemory(size) {
		this.RValueMax = Math.max(this.RValueMax, size);
		return this.RValueAssigner.duplicate();
	}


	enterLoop() {
		this.breakStack.push(this.currentBreaks);
		this.continueStack.push(this.currentContinues);
		this.currentBreaks = [];
		this.currentContinues = [];
	}

	exitLoop() {
		this.currentBreaks = this.breakStack.pop();
		this.currentContinues = this.continueStack.pop();
	}

	/*
	A switch is BREAKABLE but not CONTINUABLE: save only the break stack, so
	`continue` inside a switch still reaches the enclosing loop.
	*/
	enterSwitch() {
		this.breakStack.push(this.currentBreaks);
		this.currentBreaks = [];
	}

	exitSwitch() {
		this.currentBreaks = this.breakStack.pop();
	}

	/**
	 * 
	 * @param {SymbolEntry} symbol 
	 * @param {boolean} [duplicate=false]
	 * @return {Instruction} Instructions to execute BEFORE reading.
	 * @remarks Reading symbol through its original name.
	 * @remarks BE SURE NOT TO USE THIS TO READ STRUCT/UNION (or you will get the first member)
	 */
	generateSymbolRead(symbol, duplicate = false, givenName = null) {
		const raw = () => {
			if (givenName) {
				return new Instruction([
					InstructionBuilder.set(givenName, symbol.getAssemblySymbol())
				], givenName);
			} else {
				return new Instruction([], null, new Map([['disallowReplacement', true]])).set_returns(symbol);
			}	
		};

		let result = new Instruction();
		if (symbol.implementAsPointer) {
			const temporary = givenName ?? this.getTempVariable();
			if (symbol.accessThroughPointer) {
				if (symbol.memoryRef()) {	// The original memory location is for the array itself.
					result = this.memory.outputFetchOf(symbol.memoryRef(), `${temporary}_block`);
					result.concat(this.memory.outputFetchOf(symbol.memoryRef().duplicate().forwarding(1), `${temporary}_pos`));
					// result = this.memory.outputFetchOf(symbol.memoryLocation, `${temporary}_block`);
					// result.concat(this.memory.outputFetchOf(symbol.memoryLocation.duplicate().forwarding(1), `${temporary}_pos`));
				} else {
					/*
					Read the two words of the pointer out of its slot. Stepping to
					the second word moves the slot address itself, so keep it first
					and put it back afterwards -- otherwise every read of the
					pointer shifts the slot one cell further and it soon lands on
					somebody else's storage.
					*/
					const slot = `${symbol.getAssemblySymbol()}.__pointer`;
					const keepB = `${temporary}_keepb`, keepP = `${temporary}_keepp`;
					const sharedSlot = symbol.isSharedStorage === true
						&& symbol.isNearPointer !== true;
					result = new Instruction([
						InstructionBuilder.set(keepB, `${slot}_block`),
						InstructionBuilder.set(keepP, `${slot}_pos`),
						InstructionBuilder.reads(`${temporary}_block`, `${slot}_block`, `${slot}_pos`),
						this.memory.outputSymbolForwardCall(1, symbol, this.functionManagement,
							false, false),
						/*
						The private walker leaves a numeric id in `__ptrblock`;
						the shared walker leaves the building it crossed into.
						*/
						sharedSlot
							? InstructionBuilder.read(`${temporary}_pos`, '__ptrblock', '__ptrpos')
							: InstructionBuilder.reads(`${temporary}_pos`, '__ptrblock', '__ptrpos'),
						InstructionBuilder.set(`${slot}_block`, keepB),
						InstructionBuilder.set(`${slot}_pos`, keepP)
					]);
				}
				result.instructionReturn = temporary;
			} else {
				// Perhaps you don't really need to duplicate...
				if (!duplicate || (!symbol.isVolatile && symbol.isConst)) {
					return raw();
				}
				result = new Instruction([
					InstructionBuilder.set(`${temporary}_block`, `${symbol.getAssemblySymbol()}_block`),
					InstructionBuilder.set(`${temporary}_pos`, `${symbol.getAssemblySymbol()}_pos`)
				], temporary);
			}
			result.setAttribute('isPointer', true);
		} else if (symbol.accessThroughPointer) {
			let temporary = givenName ?? this.getTempVariable();
			if (symbol.memoryLocation) {
				result = this.memory.outputFetchOf(symbol.memoryLocation, temporary);
			} else {
				// Heap variables
				result = InstructionBuilder.reads(temporary, 
					`${symbol.getAssemblySymbol()}.__pointer_block`, `${symbol.getAssemblySymbol()}.__pointer_pos`
				);
			}
			result.instructionReturn = temporary;
			result.setAttribute('isPointer', false);	// No longer a pointer in fact, nor is it accessed through pointer!
		} else if (!duplicate || (!symbol.isVolatile && symbol.isConst)) {
			// Never considering whether it's indirect
			return raw();
		} else {
			let temporary = givenName ?? this.getTempVariable();
			result = InstructionBuilder.set(temporary, symbol.getAssemblySymbol());
			result.instructionReturn = temporary;
			result.setAttribute('isPointer', false);
		}
		return result;
	}

	/**
	 * Wrap a raw operand into a `VariableRet`.
	 *
	 * Accepted forms: an already built `VariableRet`, or an assembly name /
	 * numeric literal (which becomes an immediate value).
	 *
	 * @param {VariableRet | string | number} source
	 * @param {TypeInfo?} type The type of the *target*, which decides whether the
	 *                         name refers to a single register or to a `_block` /
	 *                         `_pos` pair.
	 * @returns {VariableRet}
	 */
	asRet(source, type = null) {
		const glob = this.glob;
		if (source instanceof VariableRet) return source;
		const literal = new ImmediateRet(glob, String(source), type);
		if (widthOfType(type) >= 2) {
			// The name refers to a pair of `X_block` / `X_pos` registers
			return new RefPointerRet(glob, [], literal.name, type, false);
		}
		return literal;
	}

	/**
	 * Write a value into a symbol.
	 *
	 * This is the object oriented replacement of the old `generateSymbolWrite`:
	 * *how* the value reaches the symbol (a plain `set`, a `write` through a
	 * pointer, or a two-word `_block` / `_pos` pair) is decided by the value class
	 * of the symbol -- see `mindcInfrastructure.js` -- instead of by a chain of
	 * `if (symbol.implementAsPointer) ... else if (symbol.accessThroughPointer) ...`.
	 *
	 * @param {SymbolEntry} symbol
	 * @param {VariableRet | string | number} source
	 * @returns {VariableRet}
	 * @warning This has **no** operation on structures. Be careful!
	 */
	/**
	 * The register a builtin should write its result into, when the argument
	 * is `&x` and x is allowed to stay a register.
	 *
	 * `ulocate` / `ucontrol` take their output parameters as plain register
	 * names, so a name pointer can name the register directly. Anything else
	 * (a variable that really lives in memory) is left to the caller.
	 *
	 * @param {ASTNode?} node
	 * @returns {string?} the register name, or null when this is not one
	 */
	builtinOutputName(node) {
		if (!node || node.type !== 'UnaryExpression' || node.operator !== '&') return null;
		const argument = node.argument;
		if (!argument || argument.type !== 'Identifier') return null;
		const scope = this.currentScope ?? this.semantic?.globalScope ?? null;
		const symbol = scope?.lookup?.(argument.name) ?? null;
		if (!symbol) return null;
		/*
		Only a variable that really kept its register can be named. One that
		ended up in memory (volatile, recursive, ...) has to be written through
		its address instead, which the caller does.
		*/
		const namedByPointer = symbol.namePointersOnly === true && this.namePointerAllowed();
		if (symbol.addressedAsBuiltinOutput !== true && !namedByPointer) return null;
		if (symbol.accessThroughPointer || symbol.needMemoryAllocation) return null;
		return symbol.getAssemblySymbol();
	}

	/**
	 * Resolve a NOMINAL pointer argument (`&x`) for a builtin or JS extension.
	 *
	 * The instruction takes a register NAME as an output slot. When `&x` can be
	 * named, that name is returned directly. Otherwise the helper computes the
	 * real pointer and gives a temporary operand; `after` stores the result back
	 * through that pointer.
	 *
	 * @param {ASTNode} arg
	 * @returns {{operand: string, before: Instruction, after: Instruction}}
	 */
	nominalPointerOperand(arg) {
		if (!arg || arg.type === 'NullLiteral'
			|| (arg.type === 'Identifier' && arg.name === 'null')) {
			return { operand: 'null', before: new Instruction(), after: new Instruction() };
		}
		const name = this.builtinOutputName(arg);
		if (name) {
			return { operand: name, before: new Instruction(), after: new Instruction() };
		}
		const fetched = this.visitForContent(arg);
		const temp = this.getTempSymbol();
		return {
			operand: temp.getAssemblySymbol(),
			before: fetched,
			after: this.memory.outputPointerStorageOf(fetched.instructionReturn, temp.getAssemblySymbol())
		};
	}

	/**
	 * Packed spec for the runtime printf helpers:
	 * width: low 8 bits; precision + 1: next 8 bits (0 = no precision);
	 * flags: bits 16+ (1 left, 2 zero, 4 plus, 8 space).
	 */
	printfSpecCode(width, precision, flags = '') {
		let bits = 0;
		if (flags.includes('-')) bits |= 1;
		if (flags.includes('0')) bits |= 2;
		if (flags.includes('+')) bits |= 4;
		if (flags.includes(' ')) bits |= 8;
		const pcode = precision === null ? 0 : precision + 1;
		return (width & 255) | ((pcode & 255) << 8) | (bits << 16);
	}

	ensurePrintfHelper(kind) {
		const name = `__printf_${kind}`;
		if (this.functionManagement.functionCollection.has(name)) return name;
		let body;
		if (kind === 'int') body = this.buildPrintfIntHelper();
		else if (kind === 'float') body = this.buildPrintfFloatHelper();
		else body = this.buildPrintfStringHelper();
		this.functionManagement.addFunction(name, body, null, [], true, false, true);
		return name;
	}

	printfHelperCall(kind, valueRet, width, precision, flags) {
		const name = this.ensurePrintfHelper(kind);
		const spec = this.printfSpecCode(width, precision, flags);
		return this.functionManagement.getFunctionCall(name, new Map([
			['__printf_value', valueRet],
			['__printf_spec', String(spec)]
		]), null, false, null);
	}

	/** Small instruction builder shared by the runtime printf helpers. */
	printfBodyBuilder(prefix) {
		const body = [];
		let id = 0;
		const newLabel = () => `${prefix}_${id++}`;
		const push = (...items) => items.forEach(item => body.push(item));
		const set = (target, value) => push(InstructionBuilder.set(target, value));
		const op = (type, target, a, b = null) => push(InstructionBuilder.op(type, target, a, b));
		const print = value => push(InstructionBuilder.print(value));
		const jump = (name, condition, a = null, b = null) => {
			const instruction = InstructionBuilder.jump(`{${name}}`, condition, a, b);
			push(instruction);
			return instruction;
		};
		const branch = (condition, a = null, b = null) => {
			const name = newLabel();
			return { name, jump: jump(name, condition, a, b) };
		};
		const mark = (...branches) => branches.forEach(branch => {
			if (branch) push(new InstructionReferrer(branch.jump, branch.name));
		});
		const loopStart = () => {
			const name = newLabel();
			const back = InstructionBuilder.jump(`{${name}}`, 'always');
			push(new InstructionReferrer(back, name));
			return back;
		};
		const repeat = (count, char) => {
			const back = loopStart();
			const done = branch('lessThanEq', count, 0);
			print(char);
			op('sub', count, count, 1);
			push(back);
			mark(done);
		};
		return { body, push, set, op, print, jump, branch, mark, loopStart, repeat };
	}

	buildPrintfIntHelper() {
		const b = this.printfBodyBuilder('pf_int');
		const { body, push, set, op, print, branch, mark, loopStart, repeat } = b;
		const value = '__printf_value', spec = '__printf_spec';
		const width = '__pf_width', pcode = '__pf_pcode', prec = '__pf_prec';
		const flags = '__pf_flags', tmp = '__pf_tmp', abs = '__pf_abs';
		const digits = '__pf_digits', zeroes = '__pf_zeroes', num = '__pf_num';
		const len = '__pf_len', pad = '__pf_pad';
		const sign = '__pf_sign', signlen = '__pf_signlen', zeroPad = '__pf_zeropad';

		op('and', width, spec, 255);
		op('shr', tmp, spec, 8);
		op('and', pcode, tmp, 255);
		op('shr', flags, spec, 16);
		op('sub', prec, pcode, 1);

		set(signlen, 0);
		const endJumps = [];
		const positive = branch('greaterThanEq', value, 0);
		set(sign, '"-"');
		set(signlen, 1);
		endJumps.push(branch('always'));
		mark(positive);
		op('and', tmp, flags, 4);
		const plus = branch('notEqual', tmp, 0);
		op('and', tmp, flags, 8);
		const space = branch('notEqual', tmp, 0);
		endJumps.push(branch('always'));
		mark(plus);
		set(sign, '"+"');
		set(signlen, 1);
		endJumps.push(branch('always'));
		mark(space);
		set(sign, '" "');
		set(signlen, 1);
		mark(...endJumps);
		op('abs', abs, value);

		set(digits, 1);
		set(tmp, abs);
		const countBack = loopStart();
		const countDone = branch('lessThan', tmp, 10);
		op('div', tmp, tmp, 10);
		op('floor', tmp, tmp);
		op('add', digits, digits, 1);
		push(countBack);
		mark(countDone);

		op('sub', zeroes, prec, digits);
		const zeroNeg = branch('greaterThanEq', zeroes, 0);
		set(zeroes, 0);
		mark(zeroNeg);
		op('max', num, digits, prec);
		op('add', len, num, signlen);
		op('sub', pad, width, len);
		const padNeg = branch('greaterThanEq', pad, 0);
		set(pad, 0);
		mark(padNeg);

		set(zeroPad, 0);
		op('and', tmp, flags, 2);
		const noZero = branch('equal', tmp, 0);
		const hasPrec = branch('notEqual', pcode, 0);
		set(zeroPad, 1);
		mark(noZero, hasPrec);

		const emitSign = () => {
			const noSign = branch('equal', signlen, 0);
			print(sign);
			mark(noSign);
		};
		const end = [];
		op('and', tmp, flags, 1);
		const right = branch('equal', tmp, 0);

		// left aligned
		emitSign();
		repeat(zeroes, '"0"');
		print(abs);
		repeat(pad, '" "');
		end.push(branch('always'));

		mark(right);
		const rightSpace = branch('equal', zeroPad, 0);

		// right aligned, zero padding
		emitSign();
		repeat(pad, '"0"');
		repeat(zeroes, '"0"');
		print(abs);
		end.push(branch('always'));

		mark(rightSpace);
		// right aligned, space padding
		repeat(pad, '" "');
		emitSign();
		repeat(zeroes, '"0"');
		print(abs);
		mark(...end);

		return new Instruction(body);
	}

	buildPrintfFloatHelper() {
		const b = this.printfBodyBuilder('pf_float');
		const { push, set, op, print, branch, mark, loopStart, repeat } = b;
		const value = '__printf_value', spec = '__printf_spec';
		const width = '__pff_width', pcode = '__pff_pcode', prec = '__pff_prec';
		const flags = '__pff_flags', tmp = '__pff_tmp', abs = '__pff_abs';
		const digits = '__pff_digits', num = '__pff_num', len = '__pff_len';
		const pad = '__pff_pad', sign = '__pff_sign', signlen = '__pff_signlen';
		const zeroPad = '__pff_zeropad', scale = '__pff_scale', pcopy = '__pff_pcopy';
		const scaled = '__pff_scaled', intPart = '__pff_int', frac = '__pff_frac';
		const pointLen = '__pff_pointlen', divisor = '__pff_divisor';
		const fracCount = '__pff_fraccount', digit = '__pff_digit';

		op('and', width, spec, 255);
		op('shr', tmp, spec, 8);
		op('and', pcode, tmp, 255);
		op('shr', flags, spec, 16);
		op('sub', prec, pcode, 1);

		set(signlen, 0);
		const endJumps = [];
		const positive = branch('greaterThanEq', value, 0);
		set(sign, '"-"');
		set(signlen, 1);
		endJumps.push(branch('always'));
		mark(positive);
		op('and', tmp, flags, 4);
		const plus = branch('notEqual', tmp, 0);
		op('and', tmp, flags, 8);
		const space = branch('notEqual', tmp, 0);
		endJumps.push(branch('always'));
		mark(plus);
		set(sign, '"+"');
		set(signlen, 1);
		endJumps.push(branch('always'));
		mark(space);
		set(sign, '" "');
		set(signlen, 1);
		mark(...endJumps);
		op('abs', abs, value);

		set(scale, 1);
		set(pcopy, prec);
		const scaleBack = loopStart();
		const scaleDone = branch('lessThanEq', pcopy, 0);
		op('mul', scale, scale, 10);
		op('sub', pcopy, pcopy, 1);
		push(scaleBack);
		mark(scaleDone);

		op('mul', tmp, abs, scale);
		op('add', tmp, tmp, 0.5);
		op('floor', scaled, tmp);
		op('div', intPart, scaled, scale);
		op('floor', intPart, intPart);
		op('mul', tmp, intPart, scale);
		op('sub', frac, scaled, tmp);

		set(digits, 1);
		set(tmp, intPart);
		const countBack = loopStart();
		const countDone = branch('lessThan', tmp, 10);
		op('div', tmp, tmp, 10);
		op('floor', tmp, tmp);
		op('add', digits, digits, 1);
		push(countBack);
		mark(countDone);

		set(pointLen, 0);
		const noPoint = branch('lessThanEq', prec, 0);
		op('add', pointLen, prec, 1);
		mark(noPoint);
		op('add', num, digits, pointLen);
		op('add', len, num, signlen);
		op('sub', pad, width, len);
		const padNeg = branch('greaterThanEq', pad, 0);
		set(pad, 0);
		mark(padNeg);

		set(zeroPad, 0);
		op('and', tmp, flags, 2);
		const noZero = branch('equal', tmp, 0);
		set(zeroPad, 1);
		mark(noZero);

		const emitSign = () => {
			const noSign = branch('equal', signlen, 0);
			print(sign);
			mark(noSign);
		};
		const emitValue = () => {
			print(intPart);
			const skipPoint = branch('lessThanEq', prec, 0);
			print('"."');
			op('div', divisor, scale, 10);
			set(fracCount, prec);
			const fracBack = loopStart();
			const fracDone = branch('lessThanEq', fracCount, 0);
			op('div', digit, frac, divisor);
			op('floor', digit, digit);
			print(digit);
			op('mul', tmp, digit, divisor);
			op('sub', frac, frac, tmp);
			op('div', divisor, divisor, 10);
			op('floor', divisor, divisor);
			op('sub', fracCount, fracCount, 1);
			push(fracBack);
			mark(fracDone);
			mark(skipPoint);
		};

		const end = [];
		op('and', tmp, flags, 1);
		const right = branch('equal', tmp, 0);

		// left aligned
		emitSign();
		emitValue();
		repeat(pad, '" "');
		end.push(branch('always'));

		mark(right);
		const rightSpace = branch('equal', zeroPad, 0);

		// right aligned, zero padding
		emitSign();
		repeat(pad, '"0"');
		emitValue();
		end.push(branch('always'));

		mark(rightSpace);
		// right aligned, space padding
		repeat(pad, '" "');
		emitSign();
		emitValue();
		mark(...end);

		return new Instruction(b.body);
	}

	buildPrintfStringHelper() {
		const b = this.printfBodyBuilder('pf_string');
		const { push, set, op, print, branch, mark, loopStart, repeat } = b;
		const value = '__printf_value', spec = '__printf_spec';
		const width = '__pfs_width', pcode = '__pfs_pcode', prec = '__pfs_prec';
		const flags = '__pfs_flags', tmp = '__pfs_tmp';
		const length = '__pfs_len', effective = '__pfs_effective';
		const pad = '__pfs_pad', index = '__pfs_index', char = '__pfs_char';

		op('and', width, spec, 255);
		op('shr', tmp, spec, 8);
		op('and', pcode, tmp, 255);
		op('shr', flags, spec, 16);

		push(InstructionBuilder.sensor(length, value, '@size'));
		set(effective, length);
		const noPrec = branch('equal', pcode, 0);
		op('sub', prec, pcode, 1);
		op('min', effective, length, prec);
		mark(noPrec);

		op('sub', pad, width, effective);
		const padNeg = branch('greaterThanEq', pad, 0);
		set(pad, 0);
		mark(padNeg);

		const emitChars = () => {
			set(index, 0);
			const back = loopStart();
			const done = branch('greaterThanEq', index, effective);
			push(InstructionBuilder.read(char, value, index));
			push(InstructionBuilder.printchar(char));
			op('add', index, index, 1);
			push(back);
			mark(done);
		};

		const end = [];
		op('and', tmp, flags, 1);
		const right = branch('equal', tmp, 0);

		// left aligned
		emitChars();
		repeat(pad, '" "');
		end.push(branch('always'));

		mark(right);
		// right aligned
		repeat(pad, '" "');
		emitChars();
		mark(...end);

		return new Instruction(b.body);
	}

	/** Simple runtime integer width: no flags, no precision. */
	printfInlineIntWidth(valueRet, width) {
		const b = this.printfBodyBuilder('pf_iw');
		const { body, push, set, op, print, branch, mark, loopStart, repeat } = b;
		const val = this.getTempSymbol().getAssemblySymbol();
		const digits = this.getTempSymbol().getAssemblySymbol();
		const tmp = this.getTempSymbol().getAssemblySymbol();
		const signlen = this.getTempSymbol().getAssemblySymbol();
		const len = this.getTempSymbol().getAssemblySymbol();
		const pad = this.getTempSymbol().getAssemblySymbol();

		set(val, valueRet);
		set(signlen, 0);
		const positive = branch('greaterThanEq', val, 0);
		print('"-"');
		set(signlen, 1);
		mark(positive);
		op('abs', val, val);

		set(digits, 1);
		set(tmp, val);
		const countBack = loopStart();
		const countDone = branch('lessThan', tmp, 10);
		op('div', tmp, tmp, 10);
		op('floor', tmp, tmp);
		op('add', digits, digits, 1);
		push(countBack);
		mark(countDone);

		op('add', len, digits, signlen);
		op('sub', pad, width, len);
		const padNeg = branch('greaterThanEq', pad, 0);
		set(pad, 0);
		mark(padNeg);
		repeat(pad, '" "');
		print(val);
		return new Instruction(body);
	}

	/**
	 * The old name of `writeSymbol`, still called from the builtin handlers in
	 * mindc.js (pdcreate / pdread).
	 *
	 * @param {SymbolEntry} symbol
	 * @param {any} source
	 * @returns {Instruction}
	 */
	generateSymbolWrite(symbol, source) {
		return this.writeSymbol(symbol, source);
	}

	writeSymbol(symbol, source, valueNode = null) {
		const target = symbolRef(this.glob, symbol);
		/*
		A name-based struct pointer: what has to be stored is the SET OF NAMES,
		which only the pointer value itself can produce. Hand it over as a
		value, not as a bare register name.
		*/
		if (target instanceof NameStructPointerRet && !(source instanceof VariableRet)) {
			return target.set(new ImmediateRet(this.glob, String(source), symbol.myType()));
		}
		/*
		A (processor, name) pair cannot be stored in an ordinary pointer: that
		one is (block, offset), and the block half would be read as a building
		number that was never assigned.
		*/
		if (source instanceof RemotePointerRet && !(target instanceof RemotePointerRet)) {
			this.addError(`A pointer to a 'remote' variable cannot be stored in an `
				+ `ordinary pointer: declare it 'remote int *'`,
				symbol.location ?? null);
			return new Instruction([]);
		}
		if (target instanceof NamePointerRet && !(source instanceof VariableRet)) {
			/*
			The value of a name pointer is the NAME of something, i.e. a single
			word -- even though `int **` looks like a two word type. Passing the
			bare register name through keeps it that way.
			*/
			return target.set(new ImmediateRet(this.glob, String(source), symbol.myType()));
		}
		return this.storeValue(target, this.asRet(source, symbol.myType()), valueNode);
	}

	/**
	 * Store `value` into `target`, turning the one shared-pointer limitation a
	 * user can reach into a source diagnostic.
	 *
	 * A shared pointer is a (building, offset) pair. Another processor resolves
	 * the building through the program-level stable id, so the building has to
	 * be known at compile time. Local storage is placed in the run-time stack
	 * frame instead; its position is only known while that frame is current, so
	 * there is nothing stable to share. Report that as a normal codegen error
	 * with the expression that caused it, rather than letting the infrastructure
	 * limitation surface as an internal compiler error.
	 *
	 * @param {VariableRet} target
	 * @param {VariableRet} value
	 * @param {any} [node] The value expression, for the source location.
	 * @returns {VariableRet|Instruction}
	 */
	storeValue(target, value, node = null) {
		try {
			return target.set(value);
		} catch (error) {
			if (error instanceof InfrastructureNotImplementedExpection
				&& isSharedPointerType(target?.type)
				&& /shared pointer/i.test(String(error.message))) {
				if (/private memory block/i.test(String(error.message))) {
					const match = String(error.message).match(/private memory block '([^']+)'/);
					this.reportSharedPointerPrivateBlock(node, match?.[1] ?? '?');
				} else {
					this.reportSharedPointerTarget(node);
				}
				return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
			}
			throw error;
		}
	}

	/**
	 * Report a shared pointer aimed at a block configured as private.
	 * @param {any} [node]
	 * @param {string} blockName
	 */
	reportSharedPointerPrivateBlock(node, blockName) {
		const location = node?.location ?? node ?? null;
		this.addError(`a shared pointer cannot refer to the private memory block `
			+ `'${blockName}': mark that block shared, or put the shared data in `
			+ `a block with role 'shared'`,
			location, { code: 'E_SHARED_POINTER_PRIVATE_BLOCK' });
	}

	/**
	 * Explain why a shared pointer target was refused. `node` is the initializer
	 * or right-hand side of the assignment, when known.
	 *
	 * @param {any} [node]
	 */
	reportSharedPointerTarget(node) {
		const local = this.localObjectOfAddressExpression(node);
		const location = node?.location ?? node ?? null;
		if (local) {
			const subject = local.kind === 'array'
				? `an element of the local array '${local.name}'`
				: `the local object '${local.name}'`;
			this.addError(
				`a shared pointer cannot refer to ${subject}: local storage lives `
				+ `in the run-time stack frame, so it has no fixed building to share`,
				location,
				{ code: 'E_SHARED_POINTER_LOCAL_TARGET' });
			return;
		}
		this.addError(
			'a shared pointer needs a target in a fixed memory block: this '
			+ 'address is only known at run time, so it cannot be shared',
			location,
			{ code: 'E_SHARED_POINTER_DYNAMIC_TARGET' });
	}

	/**
	 * The local object an address expression points into, if any.
	 *
	 * `&data[1]` and `&data[1].x` both name the local `data`; a cast around the
	 * address (or around the base) is looked through. Only objects whose scope is
	 * not the global scope are local, i.e. placed by the stack-frame machinery.
	 *
	 * @param {any} node
	 * @returns {{name: string, kind: string?}|null}
	 */
	localObjectOfAddressExpression(node) {
		let expr = node;
		let guard = 0;
		while (expr && guard++ < 16) {
			if (expr.type === 'UnaryExpression' && expr.operator === '&') {
				expr = expr.argument;
				continue;
			}
			if (expr.type === 'CastExpression') {
				expr = expr.argument ?? expr.children?.[0] ?? null;
				continue;
			}
			if (expr.type === 'Identifier') {
				const symbol = this.currentScope?.lookup?.(expr.name) ?? null;
				if (symbol && symbol.isGlobal !== true) {
					return { name: this.displaySymbolName(symbol.name ?? expr.name),
						kind: symbol.myType?.()?.kind ?? null };
				}
				return null;
			}
			if (expr.type === 'MemberExpression') {
				expr = expr.children?.[0] ?? expr.object ?? null;
				continue;
			}
			return null;
		}
		return null;
	}

	/**
	 * A parameter's symbol name carries its function and index (`f:data:0`);
	 * diagnostics should show the name as written.
	 *
	 * @param {string} name
	 * @returns {string}
	 */
	displaySymbolName(name) {
		const parts = String(name ?? '').split(':');
		if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) {
			return parts[parts.length - 2] || name;
		}
		return name;
	}

	/**
	 * This stresses on writing.
	 * Write instruction data (with return labelled as {op}) to the symbol.
	 * @param {Instruction} instruction (The instruction will be modified!)
	 * @param {SymbolEntry} symbol 
	 * @returns Instruction
	 * @deprecated Please specify writing (i.e. operatesWrite).
	 */
	operates(instruction, symbol) {
		let result;
		if ((!symbol.accessThroughPointer) && (!symbol.implementAsPointer)) {
			result = instruction.raw_replace_all('op', symbol.getAssemblySymbol());
		} else {
			const tmpVar = this.getTempVariable();
			result = instruction.raw_replace_all('op', tmpVar);
			result.concat(this.writeSymbol(symbol, tmpVar));
		}
		result.set_returns(symbol);
		return result;
	}

	/**
	 * This stresses on reading.
	 * @param {Instruction} instruction The instruction you want to opeate (with number labelled as {opw}).
	 * @param {Instruction} returner The instruction returned.
	 * @returns {Instruction}
	 * @remarks The 'returner' must have a previous concat.
	 * @deprecated Please specify reading (i.e. operatesRead).
	 */
	operatesWith(instruction, returner) {
		
		if (!returner.getAttribute('isPointerAccess')) {
			return instruction.raw_replace_all('opw', returner.instructionReturn);
		} else {
			const tmpVar = this.getTempVariable();
			return new Instruction([
				InstructionBuilder.reads(tmpVar, `${returner.instructionReturn}.__pointer_block`, `${returner.instructionReturn}.__pointer_pos`),
			]).concat_returns(instruction.raw_replace_all('opw', tmpVar));
		}
	}

	/**
	 * 
	 * @param {Instruction} instruction (The instruction will be modified!)
	 * @param {SymbolEntry} symbol 
	 * @returns {Instruction}
	 */
	operatesWrite(instruction, symbol) {
		return this.operates(instruction.raw_replace_all('op_write', '{op}'), symbol);
	}

	/**
	 * 
	 * @param {Instruction} instruction (The instruction will be modified!)
	 * @param {Instruction} returner 
	 * @returns {Instruction}
	 */
	operatesRead(instruction, returner) {
		return this.operatesWith(instruction.raw_replace_all('op_read', '{opw}'), returner);
	}
	/**
	 * Do **NOT** use this with `visitAndRead()` or it will return unexpected results.
	 * This function perform re-reading of return results to ensure correctness for operations
	 * using multiple values. If your operation uses only single value, then this is not necessary
	 * (just use `visitAndRead` then, although usage of this function will not significantly affect
	 * efficiency).
	 * @param {Instruction[]} instructions
	 * @param {Instruction} operation
	 * @returns {Instruction} 
	 * @example operateReads(node.arguments.map(arg => this.visit(arg)), new Instruction())
	 */
	operatesReads(instructions, operation) {
		let result = new Instruction([...instructions]);
		for (let i = 0; i < instructions.length; i++) {
			const inst = instructions[i];
			if (inst.getAttribute('isPointerAccess')) {
				const tmpVar = this.getTempVariable();
				result.concat(
					InstructionBuilder.reads(tmpVar, `${inst.instructionReturn}.__pointer_block`, `${inst.instructionReturn}.__pointer_pos`)
				);
				operation.raw_replace_all(`op_r${i}`, tmpVar);
			} else {
				operation.raw_replace_all(`op_r${i}`, inst.instructionReturn);
			}
		}
		result.concat_returns(operation);
		return result;
	}

	/**
	 * 
	 * @param {Instruction} inst 
	 * @param {boolean} [isPointerType=false] Whether the instruction returns a pointer type.
	 * @returns {Instruction}
	 * @deprecated It now does nothing and directly returns `inst`.
	 */
	convertInstructionForReading(inst, isPointerType = false) {
		/*
		if (inst.getAttribute('isPointerAccess')) {
			// Afterwards, it won't be PointerAccess.
			const temp = this.getTempVariable();
			return new Instruction([inst])
					.concat_returns(
						isPointerType ? (
							new Instruction([
								// Scheisse, I need to refer to not only the current but only the next.
								InstructionBuilder.reads(`${temp}_block`, `${inst.instructionReturn}.__pointer_block`, `${inst.instructionReturn}.__pointer_pos`),
								// ...
								this.memory.outputPointerForwardCall(1, `${inst.instructionReturn}.__pointer`, this.functionManagement, false, false),
								InstructionBuilder.reads(`${temp}_pos`, `__ptrblock`, `__ptrpos`)
							], temp, new Map([['isPointer', true]]))
						) : (
							new Instruction([
								InstructionBuilder.reads(temp, `${inst.instructionReturn}.__pointer_block`, `${inst.instructionReturn}.__pointer_pos`)
							], temp)
						)
					);
		} else {
			return inst;
		}
			*/
		return inst;
	}

	/**
	 * 
	 * @param {ASTNode} node
	 * @returns {Instruction} 
	 * @warning Please consider operate_read when you need to use both vaild values at the same time.
	 * @remarks Ensure that the expected value is NOT a pointer before calling this.
	 * @remarks This should be used for most of the scenes (hardly is it necessary to write as well)
	 */
	visitAndRead(node, param = null) {
		let value = this.visit(node, param);
		/*
		A remote or packed struct is a group of registers / one packed cell,
		not a local struct value. Reading it materializes the storage leaves
		into a temporary struct (never using the device or lookup name as the
		struct base).
		*/
		for (let i = 0; i < 3 && value?.getAttribute?.('isPackedStructSlot'); i++) {
			value = value.get();
		}
		if (value?.getAttribute?.('isRemoteStruct') || value?.getAttribute?.('isPackedStruct')
			|| value?.getAttribute?.('isDynamicStruct')) {
			/*
			A dynamically subscripted register-struct element is not a value until
			its leaves have been selected; handing `array.name` on as if it were
			the element makes a later copy read `arr.x` instead of `arr_i.x`.
			*/
			value = value.get();
		}
		return this.convertInstructionForReading(value,
			node.dataType && node.dataType.isPointerImpl());
		// Note: then it reads a ORIGINAL VALUE
		// And besides: This won't dereference a pointer if it should appear to be one to the user (i.e. implementAsPointer)
		// but will dereference those accessed through pointer!
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @returns {Instruction}
	 * @remarks Controls the external behavior of the program.
	 */
	visitForContent(node) {
		return this.implicitToContent(node, null, true);
	}

	/**
	 * 
	 * @param {SymbolEntry[]} symbols 
	 * @param {Scope} scope
	 * @param {boolean} [setVirtual=true] 
	 */
	handleStructExtra(symbols, scope, setVirtual = true) {
		/**
		 * @type {SymbolEntry[]}
		 */
		let stackSymbols = [];
		/**
		 * @type {Map<string, string>}
		 */
		let regStructMem = new Map();
		let tempSymbolId = 0;

		const recWork =
			/**
			 * 
			 * @param {TypeInfo} symType 
			 * @param {string} startName 
			 */ 
			(symType, startName) => {
				if (symType && symType.isTypeInfo && symType.isRegStruct()) {
					symType.members.forEach(
						/**
						 * 
						 * @param {MemberInfo} member 
						 */
						member => {
							if (member.type.isRequireMem()) {
								const tmpSymbol = new SymbolEntry(`__rsstack_${tempSymbolId++}`, member.type, scope, 'variable', null, member.type.size);
								tmpSymbol.isVirtualSymbol = setVirtual;

								regStructMem.set(tmpSymbol.getAssemblySymbol(), `${startName}.${member.name}`);
								stackSymbols.push(tmpSymbol);
							} else if (member.type.isRegStruct()) {
								recWork(member.type, `${startName}.${member.name}`);
							}
						}
					)
				}
		};

		symbols.forEach(/**
				 * 
				 * @param {SymbolEntry} symbol 
				 */
				symbol => {
				// Symbol values
					const symType = symbol.myType();
					if (symType.isTypeInfo) recWork(symType, symbol.getAssemblySymbol());
			});
		const singular = new Instruction([]);
		regStructMem.forEach((value, key) => {
			singular.concat(new Instruction([
				InstructionBuilder.set(`${value}_block`, `${key}_block`),
				InstructionBuilder.set(`${value}_pos`, `${key}_pos`)
			]))
		});
		return { stackSymbols, singular, regStructMem };
	}

	/**
	 * 
	 * @param {ProgramNode} node 
	 * @returns {Instruction}
	 */
	visitProgram(node) {
		let result = new Instruction();
		let mainSymbol = null;
		/**
		 * All functions must exist in the function registerer BEFORE any body is
		 * visited: a definition may follow `main` (especially when a prototype
		 * made the call legal), and a call needs a target entry.
		 */
		const functionPlans = [];
		node.functions.forEach(func => {
			//result.concat();
			// A prototype has a symbol but no body to emit.
			if (!func.body) return;
			// Check the scope that this function owns
			const funcSymbol = this.currentScope.lookup(func.name);
			/*
			Inlined into every caller and then dropped: nothing is left to
			emit. (The body already travelled into those callers.)
			*/
			if (!funcSymbol) return;
			if (func.name === 'main') {
				mainSymbol = funcSymbol;
			}
			let stackSymbols = [];
			const currentSymbols = funcSymbol.owningScope.recursivelyGetAllSymbols();
			currentSymbols.forEach(
				/**
				 * 
				 * @param {SymbolEntry} symbol 
				 */
				symbol => {
				// Symbol values
					const symType = symbol.myType();
					if ((symbol.accessThroughPointer || symbol.needMemoryAllocation
						|| symbol.isVlaLength === true
						|| (symbol.isVLA === true && symbol.kind !== 'parameter'))
						&& !(symbol.isStatic || symbol.isPersistent)) {
						stackSymbols.push(symbol);
					}
			});
			const { stackSymbols: extraSymbols, singular, regStructMem } = this.handleStructExtra(currentSymbols);
			stackSymbols = [...stackSymbols, ...extraSymbols];
			this.functionManagement.addFunction(func.name, new Instruction(), funcSymbol.owningScope, stackSymbols, func.name === 'main', this.recursiveInfo.has(func.name));
			const functionInfo = this.functionManagement.functionCollection.get(func.name);
			if (functionInfo) functionInfo.hasDynamicStack = funcSymbol.hasDynamicStack === true;
			functionPlans.push({ func, singular });
		});
		functionPlans.forEach(({ func, singular }) => {
			/**
			 * @type {Instruction}
			 */
			const funcBody = this.visit(func);	// Note: visit comes first
			const actualBody = new Instruction([]);
			actualBody.concat(singular);
			actualBody.concat(funcBody);
			this.functionManagement.functionCollection.get(func.name).body = actualBody;
		});
		/**
		 * @type {SymbolEntry[]}
		 */
		const allSymbols = this.semantic.globalScope.recursivelyGetAllSymbols();
		let staticProcessor = new Instruction();
		allSymbols.forEach(symbol => {
			/*
			`static` is run-local in this dialect: its initialization guard is
			reset at the start of every run. `persistent` keeps its guard, so it
			initializes only once for the processor lifetime.
			*/
			if (symbol.isStatic && symbol.isNoInit !== true) {
				const endTag = `${symbol.getAssemblySymbol()}:_static_tag`;
				staticProcessor.concat(InstructionBuilder.set(endTag, 'false'));
			}
		});
		result.concat(staticProcessor);
		/*
		The same declaration node can be listed twice; `visit` hands back the
		cached instruction, and concatenating that object again would emit the
		whole declaration a second time.
		*/
		const seenDeclarations = new Set();
		node.globalDeclarations.forEach(decl => {
			if (seenDeclarations.has(decl)) return;
			seenDeclarations.add(decl);
			result.concat(this.visit(decl));
		});
		result.concat(this.functionManagement.getAllFunctionDecl(this.memory));
		result.setAttribute('mainSymbol', mainSymbol);
		// Main function is now called in generate() after some preprocessing
		return result;
	}

	/**
	 * 
	 * @param {AsmStatementNode} node 
	 */
	visitStaticAssertDeclaration(node) {
		return new Instruction();
	}

	visitAsmStatement(node) {
		if (node.code.length && node.code[0] === ':') {
			const instructionSplit = node.code.split(' ');
			switch (instructionSplit[0]) {
				case ":varStorage":
				case ":varStorageCp":
					if (instructionSplit.length < 3) {
						this.addError(`Invalid asm statement: ${node.code}`, node.location);
					}
					const symbol = this.currentScope.lookup(instructionSplit[2]);
					if (!symbol) {
						this.addError(`Unknown symbol: ${instructionSplit[2]}`, node.location);
					}
					return this.generateSymbolRead(symbol, instructionSplit[0] === ":varStorageCp", instructionSplit[1]);
					break;
				case ":varRead":
					return new Instruction([], instructionSplit.length >= 2 ? instructionSplit[1] : "null",
						new Map([['disallowReplacement', true]])
					);
					break;
				case ":label":
					return new Instruction([new SingleInstruction({
						content: `${instructionSplit[1]}:`,
						referrer: []
					})], null, new Map([['noLineCount', true]]));
				case ":copyObject":
				case ":copyObjectCp":
					const param = node.code.substring(node.code.indexOf(' ') + 1).split(',');
					if (param.length < 2) {
						throw new InternalGenerationFailure(`Incorrect format of :copyObject`);
					}
					const dest = param[0].split(':').map(s => s.trim()), src = param[1].split(':').map(s => s.trim());
					return this.copyObject(dest[0], src[0], 
						this.semantic.getTypeInfo(dest[1]), src.length > 1 ? this.semantic.getTypeInfo(src[1]) : null,
					instructionSplit[0] === ':copyObjectCp');
			}
		}
		let finalCode = node.code;
		if (!this.extraConfig.getAttribute('noEnhancedAsm')) {
			let fetchers = new Instruction();
			finalCode = finalCode.replace(
				/\$\{.*?\}/g,
				(match, offset, string) => {
					const expr = match.substring(match.indexOf('{') + 1, match.lastIndexOf('}'));
					// This will simply put expression inside
					// !!! TODO !!!
					const symbol = this.currentScope.lookup(expr);
					if (!symbol) {
						throw new InternalGenerationFailure(`Symbol does not exist`);
					}
					const result = this.generateSymbolRead(symbol, false);
					fetchers.concat(result);
					return result.instructionReturn;
				}
			);
			return fetchers.concat(new SingleInstruction({
				content: finalCode,
				referrer: []
			}));
		}
		return new SingleInstruction({
				content: finalCode,
				referrer: []
			});
		
	}

	/**
	 * 
	 * @param {string} target 
	 * @param {string} source 
	 * @param {TypeInfo} actualType Type of **target**
	 * @param {TypeInfo | null} [sourceType=null] Type of **source** or as actualType if null
	 * @param {boolean} [shallow=true] 
	 * @param {boolean} [sourceByPointer=false] The source is an ADDRESS (a
	 *        RefPointerRet / pointer access), not a group of `<source>.<member>`
	 *        registers, so an aggregate copy has to read through it.
	 * @returns {Instruction}
	 */
	copyObject(target, source, actualType, sourceType = null, shallow = true,
		sourceByPointer = false) {
		/**
		 * 
		 * @param {string} typeName 
		 * @returns {string}
		 */
		const referrer = typeName => typeName.slice(0, typeName.length - 2);
		const special = ['item_t', 'liquid_t', 'unit_t', 'block_t'];

		let result = new Instruction();
		const finalSourceType = sourceType ? sourceType : actualType;
		/*
		A handle MEMBER is ONE cell holding the packed handle, not an array
		with a block/offset pair. Copying it must be a single `set`; the
		pointer/array branch below would emit `_block` / `_pos` writes that
		the member never had.
		*/
		if (actualType?.kind === 'array' && isHandleArrayType(actualType)) {
			return new Instruction([InstructionBuilder.set(target, source)]);
		}
		if (actualType.kind === 'pointer' || actualType.kind === 'array' || actualType.kind === 'struct'
				|| actualType.kind === 'union'
		) {
			if (actualType.kind === 'struct' || actualType.kind === 'union') {
				return this.copyStruct(target, source, actualType, finalSourceType,
					sourceByPointer);
			} else if (actualType.isPointerImpl()) {
				if (shallow || actualType.kind === 'pointer') {
					result.concat(new Instruction([
						InstructionBuilder.set(`${target}_block`, `${source}_block`),
						InstructionBuilder.set(`${target}_pos`, `${source}_pos`)
					]));
				} else {
					const targetOperand = this.memcpyStorageOperand(target, actualType);
					const sourceOperand = this.memcpyStorageOperand(source, finalSourceType);
					result.concat(this.memory.outputMemcpyCall(targetOperand, sourceOperand,
						actualType.size, this.functionManagement,
						sourceOperand.kind, targetOperand.kind));
				}
			} else {
				throw new InternalGenerationFailure(`Cannot generate copy from ${source} to ${target}`);
			}
		} else if (this.semantic.isTypeCompatibleForAny(actualType, ['int', 'long', 'signed', 'unsigned', 'bool'], true) && this.semantic.isTypeCompatibleForAny(finalSourceType, ['float', 'double'], true)) {
			const implicitConv = this.implicitFloorRaw(new Instruction([], source, new Map([['disallowReplacement', true]])));
			result.concat(implicitConv);
			result.concat(InstructionBuilder.set(target, implicitConv.instructionReturn));
		} else if (finalSourceType.name === 'content_t' && special.includes(actualType.name)) {
			const implicitConv = this.implicitContentToNumericRaw(new Instruction([], source, new Map([['disallowReplacement', true]])));
			result.concat(implicitConv);
			result.concat(InstructionBuilder.set(target, implicitConv.instructionReturn));
		} else if (special.includes(finalSourceType.name) && !this.semantic.isSameType(finalSourceType, actualType)) {
			const implicitConv = this.implicitToContentRaw(
				new Instruction([], source, new Map([['disallowReplacement', true]])), referrer(finalSourceType.name));
			result.concat(implicitConv);
			result.concat(InstructionBuilder.set(target, implicitConv.instructionReturn));
		} else {
			result.concat(InstructionBuilder.set(target, source));
		}
		return result;
	}

	/**
	 * 
	 * @param {string} target 
	 * @param {string} source 
	 * @param {TypeInfo} type 
	 * @param {TypeInfo | null} [sourceType=null] 
	 * @returns {Instruction}
	 */
	copyStruct(target, source, type, sourceType = null, sourceByPointer = false) {
		const finalSourceType = sourceType ? sourceType : type;
		if (type.isPointerImpl()) {
			if (finalSourceType.isPointerImpl()) {
				const targetOperand = this.memcpyStorageOperand(target, type);
				const sourceOperand = this.memcpyStorageOperand(source, finalSourceType);
				return this.memory.outputMemcpyCall(targetOperand, sourceOperand,
					type.size, this.functionManagement,
					sourceOperand.kind, targetOperand.kind);
			} else {
				let latest = 0;
				return new Instruction(
					[
						InstructionBuilder.set('__ptrblock', `${target}_block`),
						InstructionBuilder.set('__ptrpos', `${target}_pos`),
						...(type.members.map(
							/**
							 * 
							 * @param {MemberInfo} member
							 */
							member => {
								if (member.isBitfield === true) return new Instruction();
								const result = new Instruction(
									type.isNear() ? [
										InstructionBuilder.op('add', '__ptrpos', '__ptrpos', member.offset - latest)
									] : [
										InstructionBuilder.set('__step', member.offset - latest),
										this.functionManagement.getFunctionCall('__pointerForward', new Map(), this.memory, false)
									]
								).concat(InstructionBuilder.writes(`${source}.${member.name}`, '__ptrblock', '__ptrpos'));
								latest = member.offset;
								return result;
							}
						))
					]
				);
			}
		} else if ((sourceByPointer && this.generatingBootInitializer !== true)
			|| finalSourceType.isPointerImpl()) {
			// !type.isPointerImpl(), so must read everything for the target
			let latest = 0;
			return new Instruction(
				[
					InstructionBuilder.set('__ptrblock', `${source}_block`),
					InstructionBuilder.set('__ptrpos', `${source}_pos`),
					...(type.members.map(
						/**
						 * 
						 * @param {MemberInfo} member
						 */
						member => {
							if (member.isBitfield === true) return new Instruction();
							const result = new Instruction(
								finalSourceType.isNear() ? [
									InstructionBuilder.op('add', '__ptrpos', '__ptrpos', member.offset - latest)
								] : [
									InstructionBuilder.set('__step', member.offset - latest),
									this.functionManagement.getFunctionCall('__pointerForward', new Map(), this.memory, false)
								]
							).concat(InstructionBuilder.reads(`${target}.${member.name}`, '__ptrblock', '__ptrpos'));
							latest = member.offset;
							return result;
						}
					))
				]
			);
		} else {
			return new Instruction(
				type.members.map(
					/**
					 * 
					 * @param {MemberInfo} member 
					 */
					member => {
						if (member.isBitfield === true) return new Instruction();
						/*
						A member that carries a NAME is one word, not a
						block/offset pair. Copying it as a pointer wrote
						`target.m_block` / `target.m_pos` -- two registers that
						were never assigned -- and the copy then read through
						them, which is why a struct handed over by value lost
						the representation its members were chosen for.
						*/
						if (member.namePointer === true || member.isHandleMember === true) {
							return InstructionBuilder.set(`${target}.${member.name}`,
								`${source}.${member.name}`);
						}
						return this.copyObject(`${target}.${member.name}`,
							`${source}.${member.name}`, member.type, null, false);
					}
				)
			);
		}
		
	}

	/**
	 * Copy a struct/union value into storage reached through a pointer.
	 *
	 * `arr[0]` on a memory array is a `RefPointerRet` whose `type` is the
	 * element's struct. Assigning to it must write the struct CONTENTS at that
	 * address -- not assign the address itself.
	 *
	 * @param {string} pointerName Address register pair (`_block` / `_pos`).
	 * @param {VariableRet} source
	 * @param {any} type
	 * @param {any} sourceType
	 * @returns {Instruction}
	 */
	copyStructToPointer(pointerName, source, type, sourceType = null,
		shared = false, blockIsBuilding = true) {
		const glob = this.glob;
		const sourceValue = source?.get ? source.get() : source;
		const sourceName = sourceValue?.name ?? sourceValue?.instructionReturn ?? null;
		const sourceTypeInfo = sourceType ?? sourceValue?.type ?? null;
		/*
		A source that already lives in memory is an address pair: memcpy.
		This covers `arr[0] = arr[1]`, where the right element is delivered as
		a RefPointerRet, and any memory-implemented struct value.
		*/
		const sourceIsPointer = sourceValue instanceof PointerRet
			|| sourceValue?.getAttribute?.('isPointerAccess') === true
			|| sourceValue?.getAttribute?.('isPointer') === true
			|| sourceTypeInfo?.isPointerImpl?.() === true;
		if (sourceIsPointer && sourceName) {
			const targetOperand = this.memcpyAddressOperand(pointerName,
				shared ? 'shared' : 'ordinary', blockIsBuilding);
			const sourceOperand = (sourceValue instanceof PointerRet)
				? this.memcpyPointerOperand(sourceValue, null)
				: { block: `${sourceName}_block`, pos: `${sourceName}_pos`, kind: 'ordinary' };
			return this.memory.outputMemcpyCall(targetOperand, sourceOperand,
				Number(type?.size) || 0, this.functionManagement,
				sourceOperand.kind, targetOperand.kind);
		}
		const result = new Instruction();
		this.copyStructMembersToPointer(result, pointerName, sourceValue, type,
			shared, blockIsBuilding);
		return result;
	}

	/**
	 * Write the members of a register-valued struct at `pointerName`.
	 *
	 * Each member gets its own pointer copy stepped to `member.offset`, so a
	 * nested struct can recurse without disturbing the outer walk. Visible
	 * bitfield fields are skipped: their `__bitsN` storage member is the leaf.
	 *
	 * @param {Instruction} result
	 * @param {string} pointerName
	 * @param {VariableRet} source
	 * @param {any} type
	 * @returns {void}
	 */
	copyStructMembersToPointer(result, pointerName, source, type,
		shared = false, blockIsBuilding = true) {
		const glob = this.glob;
		for (const member of type?.members ?? []) {
			if (member.isBitfield === true) continue;
			const memberType = member.type ?? member.memberType;
			const memberPointer = glob.tmp(null, 'pointer');
			result.concat(InstructionBuilder.set(`${memberPointer}_block`, `${pointerName}_block`));
			result.concat(InstructionBuilder.set(`${memberPointer}_pos`, `${pointerName}_pos`));
			const offset = Number(member.offset) || 0;
			if (offset !== 0) {
				result.concat(pointerStep(glob, memberPointer, offset, false, false,
					shared, blockIsBuilding));
			}
			const sourceMember = typeof source?.member === 'function'
				? source.member(member.name, memberType)
				: new BasicRet(glob, [],
					`${source?.name ?? source?.instructionReturn}.${member.name}`,
					memberType, false);
			if (memberType?.kind === 'struct' || memberType?.kind === 'union') {
				this.copyStructMembersToPointer(result, memberPointer,
					sourceMember, memberType, shared, blockIsBuilding);
				continue;
			}
			/*
			A fixed array member has no scalar cell of its own to write here.
			A handle member does: one packed word.
			*/
			if (memberType?.kind === 'array' && member.isHandleMember !== true) continue;
			/*
			A building-backed member pointer keeps the building in its block
			register, so address it directly; a numeric pointer needs the
			usual `getlink`. Passing the register as the alias also lets the
			shared two-word path know the first cell is a building.
			*/
			const memberBlock = blockIsBuilding ? `${memberPointer}_block` : null;
			result.concat(writeThrough(glob, memberPointer,
				sourceMember.name ?? sourceMember.instructionReturn,
				widthOfType(memberType), false, memberBlock, null, shared, blockIsBuilding));
		}
	}
	
	/**
	 * Emit the runtime device check for storing a `byname` pointer into a
	 * remote struct member.
	 *
	 * A local `byname` pointer implicitly belongs to `@this`; a remote pointer
	 * carries its own device register. The target member belongs to the
	 * remote element's owner. Writing a name from another processor would make
	 * the stored name meaningless there.
	 *
	 * `#pragma checkRemote()` disables the check; `#pragma
	 * checkRemote(handler)` calls `handler` and stops on mismatch. Without the
	 * pragma a fixed `__error` message is written and the program stops.
	 *
	 * @param {string?} sourceDevice
	 * @param {string?} targetDevice
	 * @returns {Instruction}
	 */
	remoteDeviceCheck(sourceDevice, targetDevice) {
		const option = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		const mode = option.checkRemote;
		if (mode === false || !sourceDevice || !targetDevice
			|| sourceDevice === targetDevice) {
			return new Instruction();
		}
		const ok = this.glob.tmp(null, 'bool');
		const jump = InstructionBuilder.jump('{remote_ok}', 'equal', ok, 'true');
		const result = new Instruction([
			InstructionBuilder.op('strictEqual', ok, sourceDevice, targetDevice),
			jump
		]);
		if (typeof mode === 'string' && mode.length > 0) {
			result.concat(this.functionManagement.getFunctionCall(mode, new Map(), null));
			result.concat(InstructionBuilder.end());
		} else {
			result.concat(InstructionBuilder.set('__error', '"remote device mismatch"'));
			result.concat(InstructionBuilder.end());
		}
		result.concat(new InstructionReferrer(jump, 'remote_ok', 0));
		return result;
	}

	/**
	 * Store a registry-struct initializer value straight into a GLOBAL struct's
	 * data cells.
	 * 
	 * A global declarator's copy runs at boot, BEFORE the function machinery
	 * has run, so the member walk of `copyStruct` -- which calls
	 * `__pointerForward` -- reads a register that is still 0 and jumps back to
	 * the start of the program (step limit). The cells are compile-time known:
	 * `X_block` / `X_pos` are the data base every member read goes through (a
	 * local keeps that pair in `X.__pointer`; this path only handles allocated
	 * globals), so each member is written directly -- exactly like the
	 * array initializer list stores its elements.
	 * 
	 * Only flat scalar members of a registry-VALUED list (`isStructRet`)
	 * reach here; a bigger struct is assembled in memory by its own list and
	 * is never copied by the declarator at all.
	 * 
	 * @param {SymbolEntry} symbol
	 * @param {string} source Name whose `.<member>` registers hold the value
	 * @param {number} [memberLimit] How many members the list assigned
	 * @returns {Instruction}
	 */
	staticStructStores(symbol, source, memberLimit = Infinity) {
		const result = new Instruction();
		const type = symbol.myType();
		const base = symbol.memoryLocation ?? symbol.extraMemoryLocation;
		const flat = (type.members ?? []).every(member => {
			const kind = member.type?.kind ?? null;
			return !(kind === 'struct' || kind === 'union'
				|| kind === 'array' || kind === 'pointer');
		});
		if (!flat) {
			/*
			A shape this path does not model: hand it to the old walk. A global
			declarator only builds a REGISTRY value (`isStructRet`) for the flat
			shapes, so anything else is unreachable in practice.
			*/
			return this.copyStruct(symbol.getAssemblySymbol(), source, type, null);
		}
		for (let i = 0; i < type.members.length && i < memberLimit; i++) {
			const member = type.members[i];
			result.concat(this.memory.outputStorageOf(
				base.duplicate().forwarding(member.offset), `${source}.${member.name}`));
		}
		return result;
	}
    
	/**
	 * 
	 * @param {FunctionDeclarationNode} node
	 * @returns {Instruction} 
	 * @remark This function doesn't do registration itself. It simply calls for body information.
	 */
	visitstruct(node) { return new Instruction(); }
	visituinion(node) { return new Instruction(); }
	visitStruct(node) { return new Instruction(); }
	visitUnion(node) { return new Instruction(); }
	visitTypedefDeclaration(node) {
		const result = new Instruction();
		/*
		A block-scoped VLA typedef evaluates its bounds ONCE, at the typedef
		declaration. Later objects declared through the alias share those
		hidden length cells.
		*/
		for (const type of node.vlaAliasTypes ?? []) {
			let current = type;
			while (current && current.isTypeInfo && current.kind === 'array') {
				const desc = current.vlaDimension ?? null;
				if (desc?.expr && desc.symbol) {
					const value = this.visitAndRead(desc.expr);
					result.concat(value);
					result.concat(this.writeSymbol(desc.symbol, value.instructionReturn));
				}
				current = current.pointerTo ?? null;
			}
		}
		return result;
	}
	visitTypeSpecifier(node) { return new Instruction(); }

	visitFunctionDeclaration(node) {
		const recursive = this.recursiveInfo.has(node.name);
		let pushedScope = null;
		if (node.scope) {
			pushedScope = this.currentScope;
			this.currentScope = node.scope;
			this.currentFunctionScope = node.scope;
		}
		this.currentFunction = node.name;
		this.currentReturns = [];
		let result = new Instruction(), paramId = 0;
		const functionSymbol = this.currentScope.lookup(node.name);
		if (!(functionSymbol && !functionSymbol.isAddressed)) {
			result.concat(new Instruction(node.scope.getAllSymbols().flatMap(sym => {
				if (sym.kind !== 'parameter') return [];
				const paramName = `__param_${paramId++}`;
				if ((sym.type.type.kind === 'struct' || sym.type.type.kind === 'union')) {
					// Must be copied (NOTE: They are NOT .__pointer NOw!)
					return [this.copyStruct(sym.getAssemblySymbol(), paramName, sym.type.type)];
				}
				/*
				An array parameter that takes a HANDLE: what arrives is ONE
				packed register. Copying `_block` / `_pos` (which `writeSymbol`
				would do) leaves them undefined, and the first access then jumps
				through a register that is still 0 -- an endless loop.
				*/
				if (sym.myType?.()?.kind === 'array'
					&& sym.arrayParamRep === 'handle') {
					const base = sym.getAssemblySymbol();
					return [InstructionBuilder.set(base, paramName)];
				}
				return [this.writeSymbol(sym, paramName)];
			})));	// Copy the parameters
			// If there's no function address calling, this is not necessary
		}
		/*
		VLA parameter bounds: evaluate each runtime dimension once, after the
		parameters are in place, and keep it in the hidden length cell the
		array type points at.
		*/
		const vlaParameterInit = new Instruction();
		if (node.scope) {
			node.scope.getAllSymbols().forEach(sym => {
				if (sym.kind !== 'parameter') return;
				const paramType = sym.myType?.() ?? null;
				if (!paramType?.isVLA || !Array.isArray(paramType.vlaDimensions)) return;
				for (const desc of paramType.vlaDimensions) {
					if (!desc?.expr || !desc.symbol) continue;
					const value = this.visitAndRead(desc.expr);
					vlaParameterInit.concat(value);
					vlaParameterInit.concat(this.writeSymbol(desc.symbol, value.instructionReturn));
				}
			});
		}
		result.concat(vlaParameterInit);
		/*
		A function with local VLAs has one runtime frame total. Start it at the
		compile-time frame size; each VLA declaration adds its runtime cells.
		*/
		const functionInfo = this.functionManagement.functionCollection.get(node.name) ?? null;
		if (functionInfo && functionSymbol?.hasDynamicStack === true) {
			functionInfo.hasDynamicStack = true;
		}
		let body = this.visit(node.body);
		//body.replace('func_ret', body.size() + 1);
		this.currentReturns.forEach(rets => {
			body.concat(new InstructionReferrer(rets, 'func_ret', 0));
		});
		this.releaseTempVariable();
		/*
		if (recursive) {
			// Before execution...
			this.currentScope.recursivelyGetAllSymbols().forEach(symbol => {
				result.concat(this.generateSymbolRead(symbol, true, `${symbol.getAssemblySymbol()}.__restore`));
			});
		}
			*/
		result.concat(body);
		/*
		if (recursive) {
			this.currentScope.recursivelyGetAllSymbols().forEach(symbol => {
				result.concat(this.writeSymbol(symbol, `${symbol.getAssemblySymbol()}.__restore`));
			});
		}
			*/
		if (pushedScope) {
			this.currentScope = pushedScope;
			this.currentFunctionScope = null;
		}
		this.currentFunction = "";
		this.currentReturns = [];
		return result;
	}

	/**
	 * 
	 * @param {ReturnStatementNode} node 
	 * @return {Instruction}
	 * @remark '__return' is the result of function return !!
	 */
	visitReturnStatement(node) {
		const result = node.argument ? this.visitAndRead(node.argument) : new Instruction();
		let stmt = new Instruction();
		if (node.argument) {
			// Copying should be done in callers, not callees
			if (node.dataType && node.dataType.isPointerImpl()) {
				stmt.concat(result);
				stmt.setAttribute('isPointer', true);
				/*
				A shared pointer return is handed over as a building + offset
				pair. The caller marks the call result as building-backed, so
				the block half must be the building itself -- not the numeric
				`_block` register of an escaping array.
				*/
				const resultIsPointer = result instanceof PointerRet;
				const sharedReturn = isSharedPointerType(node.dataType);
				const returnBlock = (sharedReturn && resultIsPointer
					&& (result.buildingAlias || result.blockIsBuilding))
					? (result.buildingAlias ?? `${result.instructionReturn}_block`)
					: `${result.instructionReturn}_block`;
				stmt.concat([
					InstructionBuilder.set(`__return_block`, returnBlock),
					InstructionBuilder.set(`__return_pos`, `${result.instructionReturn}_pos`)
				])
			} else if (node.dataType
				&& (node.dataType.kind === 'struct' || node.dataType.kind === 'union')
				&& (result instanceof PointerRet
					|| result.getAttribute?.('isPointerAccess') === true
					|| result.getAttribute?.('isPointer') === true)) {
				/*
				A register-valued struct returned from an ADDRESS
				(`return *p;`): there is no member register on the source to
				copy from, so walk the struct through the pointer into the
				`__return.<member>` slots the caller reads.
				*/
				stmt.concat(result);
				stmt.concat(this.copyStruct('__return', result.instructionReturn,
					node.dataType, node.argument.dataType, true));
			} else if (result.getAttribute('isPointer')) {
				stmt.concat(result);
				stmt.concat(this.memory.outputPointerFetchOf(result.instructionReturn, "__return"));
			} else if (this.isBoolType(node.dataType)
				&& node.argument.dataType?.name !== 'bool') {
				/*
				A bool function returning a non-bool value: `return i;` must
				hand back 1/0, not `i`. Writing `notEqual` directly into
				`__return` costs nothing extra when a copy was already due.
				*/
				stmt.concat(result);
				stmt.concat(InstructionBuilder.op('notEqual', '__return',
					result.instructionReturn, 0));
			} else if (result.canRename) {
				/*
				A fresh temporary can be renamed straight into `__return`. Anything
				else (a symbol read, a storage register, a value delivered by an
				address) has to be copied explicitly -- renaming a name that occurs
				nowhere would leave `__return` unwritten, exactly the way an
				initializer member used to lose its value.
				*/
				stmt.concat(result.replace_variable('__return', result.instructionReturn));
			} else {
				stmt.concat(result);
				stmt.concat(this.copyObject('__return', result.instructionReturn, node.dataType, node.argument.dataType, true));
				//stmt.concat(InstructionBuilder.set('__return', result.instructionReturn));
			}
		}
		this.releaseTempVariable();
		let jumper = InstructionBuilder.jump(`{func_ret}`, 'always');
		this.currentReturns.push(jumper);
		stmt.concat(jumper);
		return stmt;
	}

	visitCompoundStatement(node) {
		let instruction = new Instruction();
		let pushedScope = null;
		if (node.scope) {
			pushedScope = this.currentScope;	// After optimizer, the scope relationship will be damanged!
			this.currentScope = node.scope;
		}
		node.statements.forEach(stmt => {
			instruction.concat(this.visit(stmt));
			this.releaseTempVariable();
		});
		if (pushedScope) {
			this.currentScope = pushedScope;
		}
		return instruction;
	}
	/**
	 * 
	 * @param {ASTNode} node 
	 */
	visitExpressionStatement(node, param) {
		let instruction = new Instruction();
		node.children.forEach(stmt => {
			//this.releaseTempVariable();
			// As we apply variable replacement, we can't release temporary variable here
			const result = this.visitAndRead(stmt, param);
			instruction.concat_returns(result);
		});
		return instruction;
	}

	/**
	 * 
	 * @param {ConditionalExpressionNode} node 
	 * @warning Some different behavior for >=152 version: whatever happens, both the consequent and the alternate will be evaulated!!
	 */
	visitConditionalExpression(node, param) {
		let result = new Instruction();
		let returner = this.getTempSymbol(node.dataType);//this.getTempVariable();
		const returnerTarget = (param && param.assignmentTarget) ? param.assignmentTarget : returner.getAssemblySymbol();

		// TODO if it is a single operation, then directly use 'select':
		// currently we use sth else
		/*
		The test must be selectable too. `visitToCondition` on a short-circuit
		`&&` / `||` produces an instruction GROUP (branches and a temporary),
		not a comparison that `select` can take; feeding it to `select` used
		to crash inside `raw_replace_all`.
		*/
		if (this.targetVersion >= 152
			&& this.isCheapAndPure(node.test)
			&& this.isCheapAndPure(node.consequent)
			&& this.isCheapAndPure(node.alternate)) {
			const tester = this.visitToCondition(node.test, false);
			return this.operatesReads(
				[this.visit(node.consequent), this.visit(node.alternate)],
				this.operatesWrite(
					new Instruction([
						tester,
						InstructionBuilder.selectx('{op_write}', tester.instructionReturn, '{op_r0}', '{op_r1}')
					]), returner
				)
			);
			
		}

		const test = this.visitAndRead(node.test);
		result.concat(test);
		const jumper = this.operatesWith(
			InstructionBuilder.jump('{alt}', 'equal', '{opw}', 'false'),
			test
		);
		result.concat(jumper);
		const consequent = this.visitAndRead(node.consequent);
		const alternate = this.visitAndRead(node.alternate);
		const isPointer = node.dataType && node.dataType.isPointerImpl();
		result.concat(consequent);
		if (isPointer) {
			returner.implementAsPointer = true;
			result.setAttribute('isPointer', true);
		} else if (consequent.getAttribute('isPointer')) {
			returner.accessThroughPointer = true;
		}
		result.concat(this.writeSymbol(returner, consequent.instructionReturn));
		const finalize = InstructionBuilder.jump('{end}', 'always');
		result.concat(finalize);
		result.concat(new InstructionReferrer(jumper, 'alt', 0));
		result.concat(alternate);
		if (alternate.getAttribute('isPointer')) {
			returner.accessThroughPointer = true;
			result.setAttribute('isPointer', true);
		} else {
			// What did I intend to write here?
		}
		result.concat(this.writeSymbol(returner, alternate.instructionReturn));
		result.concat(new InstructionReferrer(finalize, 'end', 0));
		result.set_returns(returner);
		return result;
	}

	/**
	 * 
	 * @param {IfStatementNode} node 
	 * @remark The problem is that the comparers are all in the jumpers.
	 * To handle this, we still make them values.
	 * @todo I think we can simplify 'test' generation (judge whether it's a binary expression)
	 * -- and if it is, directly use it!
	 * @bug
	 */
	visitIfStatement(node) {
		let result = new Instruction();
		//let test = this.implicitToBoolean(node.test);
		//result.concat(test);
		const tester = this.visitToCondition(node.test, true);
		this.releaseTempVariable();
		let consequentProcessor = new Instruction();
		let consequent = this.visit(node.consequent), alternateProcessor = new Instruction();
		const noConsequent = new Instruction([
				tester,
				InstructionBuilder.jumpx('{alt_begin}', tester.instructionReturn)
			]);
		if (node.alternate) {
			let alternate = this.visit(node.alternate);
			//alternateProcessor.concat(InstructionBuilder.jump('{0}', 'always', null, null, [alternate.size() + 1]))// Skip alternate block if executing consequent
			const jumper = InstructionBuilder.jump('{end_of_alt}', 'always');
			alternateProcessor.concat(jumper);
			alternateProcessor.concat(new InstructionReferrer(noConsequent, 'alt_begin'));
			alternateProcessor.concat(alternate);
			alternateProcessor.concat(new InstructionReferrer(jumper, 'end_of_alt'));
		} else {
			alternateProcessor.concat(new InstructionReferrer(noConsequent, 'alt_begin'));
		}
		consequentProcessor.concat(noConsequent);
		consequentProcessor.concat(consequent);
		result.concat(consequentProcessor);
		result.concat(alternateProcessor);
		return result;
	}

	/**
	 * 
	 * @param {WhileStatementNode} node 
	 */
	/**
	 * `switch (disc) { case ...: ... }`
	 *
	 * The flat body is a list of statements with `CaseClause` markers. The
	 * dispatch compares the discriminant once and jumps to the matching
	 * marker; the statements are emitted in source order, so fallthrough is
	 * the natural order. `break` targets the end (a switch-local break stack),
	 * while `continue` is left to the enclosing loop.
	 *
	 * @param {SwitchStatementNode} node
	 */
	visitSwitchStatement(node) {
		const disc = this.visitAndRead(node.discriminant);
		const discReg = disc.instructionReturn;
		const serial = ++this.switchSerial;
		const result = new Instruction();
		result.concat(disc);

		/*
		The body is one block scope (C's rule). The case statements are emitted
		here rather than through `visitCompoundStatement`, so the scope has to
		be entered explicitly -- otherwise a declaration at the switch's flat
		level is invisible to a case that uses it.
		*/
		const previousScope = this.currentScope;
		if (node.body?.scope) this.currentScope = node.body.scope;

		this.enterSwitch();

		const statements = node.body?.statements ?? [];
		const labels = new Map();
		const caseByValue = new Map();
		let fallbackNode = null;
		let testCaseCount = 0;
		let index = 0;
		for (const stmt of statements) {
			if (stmt.type !== 'CaseClause') continue;
			const label = `case_${serial}_${index++}`;
			labels.set(stmt, label);
			if (stmt.test) {
				testCaseCount++;
				caseByValue.set(Number(stmt.getAttribute('caseValue')), stmt);
			} else {
				fallbackNode = stmt;
			}
		}
		const fallback = fallbackNode ? labels.get(fallbackNode) : 'switch_end';

		/*
		Every jump into a case ends up as an InstructionReferrer placed at the
		case's label. The table path also puts referrers there: each one writes
		the final line number, digit by digit, into the string table used by a
		`read`. Keeping both paths in `pending` makes the body loop unaware of
		which dispatch was chosen.
		*/
		const pending = new Map();
		const addPending = (label, item) => {
			let list = pending.get(label);
			if (!list) {
				list = [];
				pending.set(label, list);
			}
			list.push(item);
		};
		const flushPending = label => {
			for (const item of pending.get(label) ?? []) {
				result.concat(new InstructionReferrer(item.towards, item.name, 0, item.transmission));
			}
		};

		const table = this.planSwitchTable(testCaseCount, [...caseByValue.keys()], caseByValue.size);
		const dispatch = new Instruction();
		if (table) {
			/*
			An encoded jump table. The case targets are line numbers, so they
			cannot be written down until the final layout is known. Each digit
			plane is a string of placeholders; the referrer placed at a case
			encodes that (now known) line as one base-57 character. `read` pulls
			a character back out in one instruction and Horner rebuilds the
			address. No memory block and no per-case instruction are needed.
			*/
			const idxReg = `__switch_idx_${serial}`;
			const tgtReg = `__switch_tgt_${serial}`;
			const digitReg = `__switch_digit_${serial}`;
			const readByK = new Map();
			for (let k = table.digits - 1; k >= 0; k--) {
				const cells = [];
				for (let i = 0; i < table.range; i++) {
					cells.push(`{__switch_cell_${serial}_${k}_${i}}`);
				}
				const dest = (k === table.digits - 1) ? tgtReg : digitReg;
				readByK.set(k, InstructionBuilder.read(dest, `"${cells.join('')}"`, idxReg));
			}

			dispatch.concat(InstructionBuilder.op('sub', idxReg, discReg, String(table.min)));
			const lowEdge = InstructionBuilder.jump(`{${fallback}}`, 'lessThan', idxReg, '0');
			const highEdge = InstructionBuilder.jump(`{${fallback}}`, 'greaterThan', idxReg, String(table.range - 1));
			dispatch.concat(lowEdge);
			dispatch.concat(highEdge);
			addPending(fallback, { towards: lowEdge, name: fallback, transmission: null });
			addPending(fallback, { towards: highEdge, name: fallback, transmission: null });

			for (let k = table.digits - 1; k >= 0; k--) {
				dispatch.concat(readByK.get(k));
				if (k !== table.digits - 1) {
					dispatch.concat(InstructionBuilder.op('mul', tgtReg, tgtReg, String(ENCODED_RADIX)));
					dispatch.concat(InstructionBuilder.op('add', tgtReg, tgtReg, digitReg));
				}
			}
			dispatch.concat(InstructionBuilder.op('sub', tgtReg, tgtReg, String(table.correction)));
			dispatch.concat(InstructionBuilder.set('@counter', tgtReg));

			for (let i = 0; i < table.range; i++) {
				const caseNode = caseByValue.get(table.min + i);
				const target = caseNode ? labels.get(caseNode) : fallback;
				for (let k = 0; k < table.digits; k++) {
					addPending(target, {
						towards: readByK.get(k),
						name: `__switch_cell_${serial}_${k}_${i}`,
						transmission: this.switchTableTransmission(k, table.digits)
					});
				}
			}
		} else {
			for (const stmt of statements) {
				if (stmt.type !== 'CaseClause' || !stmt.test) continue;
				const label = labels.get(stmt);
				const jumper = InstructionBuilder.jump(`{${label}}`, 'equal', discReg, String(stmt.getAttribute('caseValue')));
				dispatch.concat(jumper);
				addPending(label, { towards: jumper, name: label, transmission: null });
			}
			const fallbackJumper = InstructionBuilder.jump(`{${fallback}}`, 'always');
			dispatch.concat(fallbackJumper);
			addPending(fallback, { towards: fallbackJumper, name: fallback, transmission: null });
		}
		result.concat(dispatch);

		for (const stmt of statements) {
			if (stmt.type === 'CaseClause') {
				flushPending(labels.get(stmt));
				continue;
			}
			result.concat(this.visit(stmt));
		}
		if (fallback === 'switch_end') flushPending('switch_end');

		this.currentBreaks.forEach(breaks => result.concat(new InstructionReferrer(breaks, 'loop_break')));
		this.exitSwitch();
		this.currentScope = previousScope;
		return result;
	}

	/**
	 * Whether a `switch` should use the encoded jump table, and with how many
	 * base-57 digits.
	 *
	 * The table stores target line numbers, so a single character is enough
	 * only for tiny programs: two digits cover 0..3248, well above the default
	 * 1000-instruction budget. Sparse ranges and old target versions keep the
	 * comparison chain.
	 *
	 * @param {number} caseCount number of non-default case labels
	 * @param {number[]} values unique case values
	 * @param {number} uniqueCount `values.length`, passed to detect duplicates
	 * @returns {?{min: number, max: number, range: number, digits: number, correction: number}}
	 */
	planSwitchTable(caseCount, values, uniqueCount = values.length) {
		if ((this.targetVersion ?? 0) < 150) return null;
		const config = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		if (config.switchTableMode === 'off') return null;
		const forced = config.switchTableMode === 'on';
		if (!forced && caseCount < 8) return null;
		if (caseCount <= 0 || uniqueCount !== caseCount) return null;
		if (!values.length || values.some(v => !Number.isInteger(v) || !Number.isSafeInteger(v))) return null;

		let min = Infinity, max = -Infinity;
		for (const v of values) {
			if (v < min) min = v;
			if (v > max) max = v;
		}
		const range = max - min + 1;
		if (!Number.isSafeInteger(range) || range <= 0) return null;
		const configuredMax = Number(config.switchTableMax);
		const rangeLimit = (forced && Number.isFinite(configuredMax) && configuredMax > 0)
			? configuredMax : 256;
		if (range > rangeLimit) return null;
		if (!forced && range > 2 * caseCount + 8) return null;

		const budget = Math.max(2, (this.instructionBudget() || 0) + 1);
		const digits = Math.max(2, Math.ceil(Math.log(budget) / Math.log(ENCODED_RADIX)));
		if (!Number.isFinite(digits) || digits > 3) return null;
		let spanSum = 0;
		for (let k = 0; k < digits; k++) spanSum += Math.pow(ENCODED_RADIX, k);
		return { min, max, range, digits, correction: ENCODED_OFFSET * spanSum };
	}

	/**
	 * The referrer transmission that turns a final line number into one
	 * base-57 character for digit plane `k`.
	 *
	 * A single character is returned on purpose: `Instruction.raw_replace`
	 * uses a string replacement, where a two-character value could contain
	 * `$&`, `$$` or `$'`; a lone `$` is literal. The encoded character set
	 * (35..91) contains `$`, so this is not theoretical.
	 *
	 * @param {number} k digit plane, 0 is least significant
	 * @param {number} digits total planes
	 * @returns {(position: number) => string}
	 */
	switchTableTransmission(k, digits) {
		const limit = Math.pow(ENCODED_RADIX, digits);
		const power = Math.pow(ENCODED_RADIX, k);
		return position => {
			if (!Number.isSafeInteger(position) || position < 0 || position >= limit) {
				throw new InternalGenerationFailure(
					`switch jump table address ${position} does not fit in ${digits} base-${ENCODED_RADIX} digits`);
			}
			const digit = Math.floor(position / power) % ENCODED_RADIX;
			return String.fromCharCode(ENCODED_OFFSET + digit);
		};
	}

	visitWhileStatement(node) {
		//const test = this.implicitToBoolean(node.test);
		const tester = this.visitToCondition(node.test, true);
		let connector = new Instruction();
		let bodyProcessor = new Instruction();
		this.enterLoop();
		const body = node.body ? this.visit(node.body) : new Instruction();
		const conditBreak = InstructionBuilder.jumpx('{loop_break}', tester.instructionReturn);	// Already connected
		bodyProcessor.concat(conditBreak);
		this.currentBreaks.push(conditBreak);
		this.releaseTempVariable();
		bodyProcessor.concat(body);
		const testJumper = InstructionBuilder.jump('{goto_test}', 'always', null, null);
		connector.concat(new InstructionReferrer(testJumper, 'goto_test'));
		connector.concat(tester);
		connector.concat(bodyProcessor);
		connector.concat(testJumper);
		// Replace 'continue' and 'break':
		//connector.replace('loop_continue', 0);
		//connector.replace('loop_break', connector.size() + 1);
		let finalize = new Instruction();
		this.currentContinues.forEach(conts => {
			finalize.concat(new InstructionReferrer(conts, 'loop_continue'));
		})
		finalize.concat(connector);
		this.currentBreaks.forEach(breaks => {
			finalize.concat(new InstructionReferrer(breaks, 'loop_break'));
		});
		this.exitLoop();
		return finalize;
	}

	/**
	 * `do body while (test);` -- the body runs first, then the test decides
	 * whether to go round again.
	 *
	 * The loop-back jump targets the BODY start (a `while` targets the test),
	 * and `continue` targets the TEST: in C a `continue` in a do-while
	 * evaluates the condition before the next iteration.
	 *
	 * @param {DoWhileStatementNode} node
	 */
	visitDoWhileStatement(node) {
		this.enterLoop();
		const body = node.body ? this.visit(node.body) : new Instruction();
		const tester = this.visitToCondition(node.test, true);
		const conditBreak = InstructionBuilder.jumpx('{loop_break}', tester.instructionReturn);
		this.currentBreaks.push(conditBreak);
		const backJumper = InstructionBuilder.jump('{goto_body}', 'always', null, null);
		const result = new Instruction();
		/*
		The zero-size referrer at the body start is the target of the loop-back
		jump. The `continue` referrers sit between the body and the test, so
		they re-evaluate the condition -- exactly where C puts them.
		*/
		result.concat(new InstructionReferrer(backJumper, 'goto_body'));
		result.concat(body);
		this.currentContinues.forEach(conts => {
			result.concat(new InstructionReferrer(conts, 'loop_continue'));
		});
		result.concat(tester);
		result.concat(conditBreak);
		result.concat(backJumper);
		this.currentBreaks.forEach(breaks => {
			result.concat(new InstructionReferrer(breaks, 'loop_break'));
		});
		this.exitLoop();
		return result;
	}

	/**
	 * 
	 * @param {ForStatementNode} node 
	 */
	visitForStatement(node) {
		let loopSystem = new Instruction();
		this.enterLoop();
		const body = node.body ? this.visit(node.body) : new Instruction();
		const update = node.update ? this.visit(node.update) : new Instruction();
		let initSystem = new Instruction();
		this.releaseTempVariable();
		if (node.init) {
			initSystem = this.visit(node.init);
			this.releaseTempVariable();
		}
		let bodyLoop = new Instruction(), continueIns = new Instruction();
		bodyLoop.concat(body);
		bodyLoop.concat(continueIns);
		bodyLoop.concat(update);
		const testJumper = InstructionBuilder.jump('{goto_test}', 'always', null, null);
		bodyLoop.concat(testJumper);
		loopSystem.concat(new InstructionReferrer(testJumper, 'goto_test'));
		if (node.test) {
			const test = this.visitToCondition(node.test, true);
			loopSystem.concat(test);
			const conditBreak = InstructionBuilder.jumpx('{loop_break}', test.instructionReturn);
			this.currentBreaks.push(conditBreak);
			loopSystem.concat(conditBreak);
		}	// Otherwise this directly proceeds
		this.releaseTempVariable();
		loopSystem.concat(bodyLoop);
		let finalize = new Instruction();
		if (node.init) {
			finalize.concat(initSystem);
		}
		this.currentContinues.forEach(conts => {
			continueIns.concat(new InstructionReferrer(conts, 'loop_continue'));
		})
		finalize.concat(loopSystem);
		this.currentBreaks.forEach(breaks => {
			finalize.concat(new InstructionReferrer(breaks, 'loop_break'));
		});
		this.exitLoop();
		return finalize;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 */
	visitBreakStatement(node) {
		const jumper = InstructionBuilder.jump('{loop_break}', 'always');
		this.currentBreaks.push(jumper);
		return jumper;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 */
	visitContinueStatement(node) {
		const jumper = InstructionBuilder.jump('{loop_continue}', 'always');
		this.currentContinues.push(jumper);
		return jumper;
	}

	/**
	 * 
	 * @param {VariableDeclarationNode} node 
	 */
	/**
	 * Names that the OTHER processor may ask for, but that nothing in this
	 * program ever writes -- so no instruction of ours would ever declare them.
	 *
	 * In mlog a name only becomes a variable once some instruction uses it, and
	 * `read` / `write` on a processor refuse names that were never declared.
	 * These are therefore declared explicitly:
	 *
	 *   - `extern` variables (they are this program's exports);
	 *   - the elements of an array that was given no initial values, when the
	 *     array lives in registers (a memory array is written by its own
	 *     initialisation, or is genuinely uninitialised anyway).
	 *
	 * `remote` variables are skipped: they are imports, not exports.
	 *
	 * @returns {string[]}
	 */
	collectRemoteExportedNames() {
		const names = [];
		const seen = new Set();
		const push = name => {
			if (!name || seen.has(name)) return;
			seen.add(name);
			names.push(name);
		};
		const scope = this.semantic?.globalScope ?? null;
		if (!scope) return names;
		for (const symbol of scope.recursivelyGetAllSymbols()) {
			if (symbol.kind !== 'variable') continue;
			if (symbol.isRemote) continue;			// an import
			/*
			A runtime handle has no stable elements or address to export; its
			packed get/set entry points are local line numbers.
			*/
			if (symbol.isUnboundHandle === true) continue;
			const type = symbol.myType?.() ?? null;
			const isArray = !!type && type.kind === 'array';
			/*
			An `extern` array is exported ELEMENT BY ELEMENT -- the other
			processor names its elements one by one, so those are the registers
			that have to exist, not the array's own name (a register array has
			no register of its own at all).
			*/
			if (symbol.isExtern && !isArray) {
				/*
				An exported POINTER is TWO registers over there (`qq_block` and
				`qq_pos`) -- that pair is exactly what `int *remote` reads back,
				so those two names are the ones that have to be declared. The
				pointer's own name alone would leave the other processor reading
				registers that do not exist.
				*/
				if (type && type.kind === 'pointer') {
					push(`${symbol.getAssemblySymbol()}_block`);
					push(`${symbol.getAssemblySymbol()}_pos`);
				} else {
					push(symbol.getAssemblySymbol());
				}
				continue;
			}
			if (!isArray) continue;
			/*
			A `remote` array is only a binding: what has to be declared are the
			registers on the OTHER side, and those are declared by the program
			that owns them (or, for `remote(@this, x)`, by the `extern` entry of
			`x` itself).
			*/
			if (symbol.isRemote) continue;
			/*
			Compile-time aliases (`int w[] = s;`) have no storage or names of
			their own; export the root array's real representation. A runtime
			handle was skipped above.
			*/
			const root = this.semantic?.arrayRootOf?.(symbol) ?? symbol;
			if (root?.isUnboundHandle === true) continue;
			const rootType = root.myType?.() ?? type;
			const exported = symbol.isExtern === true || root.isExtern === true;
			if (!exported && root.arrayInitialValues && root.arrayInitialValues.length) continue;
			const style = this.arrayStyleFor?.(root) ?? null;
			if (!exported && (!style || style.type === 'traditional')) continue;
			const length = this.arrayLengthOf?.(root) ?? arrayLengthOfType(rootType);
			const assembly = root.getAssemblySymbol();
			/*
			A memory array has no element names of its own; export the address
			pair that actually exists. This works for any element type and any
			number of dimensions (the owner and the reader have to agree on the
			row-major stride).
			*/
			if (style && style.type === 'traditional') {
				push(`${assembly}_block`);
				push(`${assembly}_pos`);
				continue;
			}
			/*
			An encoded array is a read-only table: there is no writable element
			register to export.
			*/
			if (style && style.type === 'encoded') continue;
			if (style && style.implement === 'lookup') {
				/*
				The elements are not named after the array at all -- they are named
				after CONTENT constants (`copper`, `lead`, ...), which is exactly
				what the other processor reads. Those are the names that have to be
				declared, and the array's own name says nothing about them.
				*/
				for (const name of this.lookupNamesOf(length, {}, root).names) push(name);
				continue;
			}
			/*
			One name per element only describes a single-cell element. A pointer
			needs a block/pos pair, and a struct has several member registers;
			those representations need a memory descriptor instead.
			*/
			const elementType = this.semantic?.innermostArrayElementOf
				? this.semantic.innermostArrayElementOf(rootType)
				: (rootType?.pointerTo ?? null);
			const elementLayout = elementType ? registerElementLayoutOf(elementType) : null;
			if (!elementLayout) continue;
			/*
			A struct element has one register per storage leaf. Export every
			leaf name; visible bitfields are represented by their `__bitsN`
			storage cell, and nested structs recurse.
			*/
			if (elementLayout.kind === 'struct') {
				const paths = structStorageLeafPathsOf(elementType);
				for (let i = 0; i < length; i++) {
					for (const path of paths) {
						push(`${assembly}_${i}${path.map(part => `.${part}`).join('')}`);
					}
				}
				continue;
			}
			if (elementLayout.kind !== 'cell') continue;
			for (let i = 0; i < length; i++) push(`${assembly}_${i}`);
		}
		return names;
	}

	/**
	 * Declare the exported names with `draw triangle` (six at a time) and throw
	 * the drawing away with `drawflush null`.
	 *
	 * @returns {Instruction}
	 */
	emitRemoteDeclarations() {
		const result = new Instruction();
		const names = this.collectRemoteExportedNames();
		if (names.length === 0) return result;
		const skip = InstructionBuilder.jump('{decl_end}', 'equal', '__remdeclared', '1');
		result.concat(skip);
		for (let i = 0; i < names.length; i += 6) {
			result.concat(InstructionBuilder.drawTriangle(names.slice(i, i + 6)));
		}
		result.concat(InstructionBuilder.set('__remdeclared', '1'));
		result.concat(new InstructionReferrer(skip, 'decl_end'));
		result.concat(InstructionBuilder.drawflush('null'));
		return result;
	}

	/**
	 * Emit `X__rdev = <processor>` and `X__rnm = "<name>"`, the two registers
	 * that every access to a `remote` variable goes through.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {Instruction}
	 */
	emitRemoteBinding(symbol, node = null) {
		const result = new Instruction();
		const key = symbol.getAssemblySymbol();
		const already = this._remoteBindings ?? (this._remoteBindings = new Set());
		if (already.has(key)) return result;
		already.add(key);
		const deviceReg = remoteDeviceRegOf(key);
		const nameReg = remoteNameRegOf(key);
		const remoteName = symbol.remoteName
			?? (symbol.remoteTarget ? symbol.remoteTarget.getAssemblySymbol() : null);
		/*
		`remote int *p = &rs;` and `remote int rs2 = remote(p, c);` may have no
		device of their own: then the binding is copied from the other side
		later, and all that is needed here is that the registers exist.
		*/
		if (symbol.remoteDevice) {
			const device = this.visitAndRead(symbol.remoteDevice);
			result.concat(device);
			result.concat(InstructionBuilder.set(deviceReg, device.instructionReturn));
			if (remoteName) {
				result.concat(InstructionBuilder.set(nameReg, `"${remoteName}"`));
			}
			/*
			A pointer to a struct carries the NAME OF EVERY MEMBER, not one name
			for the whole struct: `p->x` reads `<device> p.x`, and `p.x` has to
			hold "<target>.x". There is no run time string concatenation, so the
			full member names have to be built here, at compile time.
			*/
			const pointee = symbol.myType?.()?.pointerTo ?? null;
			if (pointee && ['struct', 'union'].includes(pointee.kind)
				&& this.structNamePointerAllowed(pointee) && remoteName) {
				for (const m of (pointee.members ?? [])) {
					const mname = m.name ?? m.memberName;
					result.concat(InstructionBuilder.set(`${key}.${mname}`, `"${remoteName}.${mname}"`));
				}
			}
			return result;
		}
		/*
		No processor of its own: the binding is copied from something else.
		  `remote int *p2 = &rs;`    -- another remote binding
		  `remote int *pself = ss;`  -- a name pointer, which means THIS processor
		*/
		if (node && node.initializer) {
			const value = this.visitAndRead(node.initializer);
			if (value instanceof RemotePointerRet) {
				result.concat(value.instructions);
				result.concat(InstructionBuilder.set(deviceReg, value.deviceReg));
				result.concat(InstructionBuilder.set(nameReg, value.nameReg));
			} else if (value instanceof NamePointerRet) {
				result.concat(value.instructions);
				result.concat(InstructionBuilder.set(deviceReg, '@this'));
				result.concat(InstructionBuilder.set(nameReg, value.targetName
					? `"${value.targetName}"` : value.name));
			}
		}
		return result;
	}

	visitVariableDeclaration(node) {
		let instruction = new Instruction();
		node.declarators.forEach(stmt => {
			instruction.concat(this.visit(stmt));
			this.releaseTempVariable();
		});
		return instruction;
	}

	/**
	 * The literal an instruction consists of, when it is nothing but
	 * `set <temp> <literal>` and the temp is not used again.
	 *
	 * @param {any} inst
	 * @returns {string?} null when it is not that shape
	 */
	immediateValueOf(inst) {
		const list = inst?.instructions;
		if (!Array.isArray(list) || list.length !== 1) return null;
		const only = list[0];
		if (!only || only.isInstructionGroup || !only.content) return null;
		const match = /^set\s+\S+\s+(-?\d+(?:\.\d+)?|true|false|null|@[A-Za-z0-9_-]+)\s*$/
			.exec(String(only.content));
		return match ? match[1] : null;
	}

	/**
	 * Fill in the elements of an array that lives in registers.
	 *
	 * @param {SymbolEntry} symbol
	 * @param {{type: string, implement: string?}} style
	 * @param {ASTNode} initializer An InitializerList
	 * @returns {Instruction}
	 */
	/**
	 * Does a type contain a pointer anywhere?
	 *
	 * Static/persistent storage is not zeroed for pointers: Mindustry has no
	 * meaningful "null address", so writing 0 to a pointer (or to one half of
	 * a two-word pointer) is not an initialization. A member or array that
	 * contains one is skipped by the zeroing helpers.
	 */
	containsPointerType(type, seen = new Set()) {
		if (!type || typeof type !== 'object' || seen.has(type)) return false;
		seen.add(type);
		if (type.kind === 'pointer') return true;
		if (type.kind === 'array') return this.containsPointerType(type.pointerTo, seen);
		if (type.kind === 'struct' || type.kind === 'union') {
			return (type.members ?? []).some(member => this.containsPointerType(member.type, seen));
		}
		return false;
	}

	zeroMemoryCells(base, offset, cells) {
		const result = new Instruction();
		const count = Math.max(0, Number(cells) || 0);
		for (let i = 0; i < count; i++) {
			result.concat(this.memory.outputStorageOf(
				base.duplicate().forwarding(offset + i), '0'));
		}
		return result;
	}

	zeroMemoryAggregate(base, type, offset = 0) {
		const result = new Instruction();
		if (!type) return result;
		for (const member of type.members ?? []) {
			const memberType = member.type;
			if (!memberType) continue;
			const memberOffset = offset + (member.offset ?? 0);
			if (memberType.kind === 'struct' || memberType.kind === 'union') {
				result.concat(this.zeroMemoryAggregate(base, memberType, memberOffset));
				continue;
			}
			if (this.containsPointerType(memberType)) continue;
			if (memberType.kind === 'array') {
				result.concat(this.zeroMemoryCells(base, memberOffset,
					memberType.size ?? 0));
			} else {
				result.concat(this.zeroMemoryCells(base, memberOffset,
					memberType.size || 1));
			}
		}
		return result;
	}

	/**
	 * Zero every element of a static/persistent array.
	 *
	 * The array can be in memory or in registers; `arrayViewOf` chooses the
	 * same representation a subscript would use. Encoded/remote/lookup
	 * layouts are skipped: an encoded array is immutable, and a remote or
	 * lookup table has no local cells to zero.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {Instruction}
	 */
	zeroLifetimeArray(symbol) {
		// An unbound handle is one register waiting for `a = b;`; it has no
		// elements to zero.
		if (symbol.isUnboundHandle) return new Instruction();
		const style = this.arrayStyleFor(symbol);
		if (!style || style.type === 'encoded'
			|| style.implement === 'lookup' || symbol.isRemote) {
			return new Instruction();
		}
		const type = symbol.myType();
		const elementType = this.semantic?.innermostArrayElementOf?.(type)
			?? type?.pointerTo ?? null;
		// A pointer has no meaningful all-zero value; do not initialize it.
		if (this.containsPointerType(elementType)) return new Instruction();
		const length = this.arrayLengthOf(symbol);
		if (!Number.isFinite(length) || length <= 0) return new Instruction();
		if (style.type === 'traditional') {
			/*
			The DATA starts at `memoryLocation`; `memoryRef()` answers the
			`.__pointer` slot for an address-taken aggregate. Zeroing through
			that slot overwrote the live address with 0 right after the
			declarator wrote it.
			*/
			const base = symbol.memoryLocation ?? symbol.extraMemoryLocation
				?? symbol.memoryRef?.();
			if (!base) return new Instruction();
			const cells = Math.max(1, Number(type?.size) || length);
			return this.zeroMemoryCells(base, 0, cells);
		}
		const view = this.arrayViewOf(symbol);
		if (!view) return new Instruction();
		const result = new Instruction();
		/*
		A struct element is several registers. `element.set(0)` would go
		through `copyStruct` and read members off the literal `0`
		(`set x.__bits0 0.__bits0`). Zero its storage leaves directly instead.
		*/
		const structureLayout = elementType ? registerElementLayoutOf(elementType) : null;
		if (structureLayout?.kind === 'struct') {
			for (let i = 0; i < length; i++) {
				const element = view.element(i);
				const reference = element.get();
				result.concat(this.zeroRegisterMember(reference.instructionReturn, elementType));
			}
			return result;
		}
		for (let i = 0; i < length; i++) {
			const element = view.element(i);
			result.concat(element.set(new ImmediateRet(this.glob, '0', element.type ?? null)));
		}
		return result;
	}

	zeroLifetimeAggregate(symbol) {
		const type = symbol.myType();
		if (!type) return new Instruction();
		/*
		As in `zeroLifetimeArray`: the cells to clear begin at the DATA, not at
		the extra `.__pointer` slot that `memoryRef()` reports for an
		address-taken aggregate.
		*/
		const base = symbol.memoryLocation ?? symbol.extraMemoryLocation
			?? symbol.memoryRef?.();
		if (base && (symbol.needMemoryAllocation || symbol.accessThroughPointer
			|| type.isPointerImpl?.())) {
			return this.zeroMemoryAggregate(base, type, 0);
		}
		const result = new Instruction();
		const zeroMembers = (prefix, structType) => {
			for (const member of structType.members ?? []) {
				const name = `${prefix}.${member.name}`;
				const memberType = member.type;
				if (!memberType) continue;
				if (member.isBitfield === true) continue;
				const kind = memberType.kind;
				if (kind === 'struct' || kind === 'union') {
					zeroMembers(name, memberType);
					continue;
				}
				// A pointer has no meaningful all-zero value; arrays that
				// contain one are left alone as a whole (walking into an
				// arbitrary pointer shape would be worse than leaving it).
				if (this.containsPointerType(memberType)) continue;
				if (kind !== 'array') {
					result.concat(InstructionBuilder.set(name, '0'));
				}
			}
		};
		zeroMembers(symbol.getAssemblySymbol(), type);
		return result;
	}

	/**
	 * Flatten a (possibly nested) array initializer into row-major elements.
	 *
	 * `{{1,2,3},{4,5,6}}` and `{1,2,3,4,5,6}` both describe the same flat
	 * sequence. A nested list at an outer array level is descended; at the
	 * innermost array level every child is one element.
	 *
	 * @param {ASTNode?} initializer
	 * @param {number} dimensionCount
	 * @returns {ASTNode[]}
	 */
	flatInitializerItems(initializer, dimensionCount) {
		const items = initializer?.values ?? initializer?.children ?? null;
		if (!Array.isArray(items)) return [];
		if (dimensionCount <= 1) return items;
		const result = [];
		const walk = (list, level) => {
			const children = list?.values ?? list?.children ?? null;
			if (!Array.isArray(children)) return;
			if (level >= dimensionCount - 1) {
				result.push(...children);
				return;
			}
			for (const child of children) {
				if (child?.type === 'InitializerList') walk(child, level + 1);
				else result.push(child);
			}
		};
		walk(initializer, 0);
		return result;
	}

	/**
	 * A scalar member may be written with extra braces (`{3}`, `{{byname(&x)}}`).
	 * Walk through single-element lists so the value underneath is used.
	 *
	 * @param {ASTNode?} node
	 * @param {any} type
	 * @returns {ASTNode?}
	 */
	unwrapScalarInitializer(node, type) {
		let current = node;
		while (current?.type === 'InitializerList'
			&& (current.children?.length ?? 0) === 1
			&& !['struct', 'union', 'array'].includes(type?.kind)) {
			current = current.children[0];
		}
		return current;
	}

	/**
	 * Write one struct/union element into memory at `space`.
	 *
	 * The generic initializer walker lays members out by adding their sizes,
	 * which is wrong for bitfields: several fields share one storage cell. It
	 * also treats a `byname` pointer as a block/pos pair, while the memory
	 * representation stores just the target name in the first cell.
	 *
	 * @param {any} space
	 * @param {any} type
	 * @param {ASTNode} initializer
	 * @returns {Instruction}
	 */
	initializeMemoryStructAt(space, type, initializer) {
		const result = new Instruction();
		const size = Number(type?.size) || 0;
		// Omitted members must be zero, not whatever a previous pass left.
		for (let i = 0; i < size; i++) {
			result.concat(this.memory.outputStorageOf(space.duplicate().forwarding(i), '0'));
		}

		const children = initializer?.children ?? [];
		const intType = this.semantic.getTypeInfo('int');
		const storages = new Map();
		for (const storage of type?.bitfieldStorages ?? []) {
			const temp = this.getTempSymbol(intType);
			const name = temp.getAssemblySymbol();
			result.concat(InstructionBuilder.set(name, '0'));
			storages.set(storage.name, name);
		}

		const visible = (type?.members ?? []).filter(member => member.isBitfieldStorage !== true);
		for (let i = 0; i < visible.length; i++) {
			const member = visible[i];
			const child = children[i];
			if (!child) continue;
			const memberType = member.type ?? member.memberType;

			if (member.isBitfield === true) {
				const storageName = storages.get(member.storageName);
				if (!storageName) continue;
				const value = this.visitAndRead(
					this.unwrapScalarInitializer(child, memberType));
				result.concat(value);
				const storage = new BasicRet(this.glob, [], storageName, intType, true);
				const bitfield = new BitfieldRet(this.glob, storage, memberType,
					member.bitOffset, member.bitWidth, member.isSigned);
				result.concat(bitfield.set(ExportRet(this.glob, value,
					child.dataType ?? memberType)));
				continue;
			}

			const target = space.duplicate().forwarding(member.offset ?? 0);
			if ((memberType?.kind === 'struct' || memberType?.kind === 'union')
				&& child.type === 'InitializerList') {
				result.concat(this.initializeMemoryStructAt(target, memberType, child));
				continue;
			}
			if (memberType?.kind === 'array' && child.type === 'InitializerList') {
				result.concat(this.initializeMemoryArrayAt(target, memberType, child));
				continue;
			}
			let value = this.visitAndRead(
				this.unwrapScalarInitializer(child, memberType));
			if (this.isBoolType(memberType) && value.type?.name !== 'bool') {
				value = this.normalizeBoolValue(value, child.dataType ?? memberType);
			}
			result.concat(value);
			const isNamePointer = isNamePointerType(memberType)
				|| isNamePointerType(value.type)
				|| value.getAttribute?.('isNamePointer') === true;
			if (isNamePointer) {
				// The memory representation is the name itself, one cell.
				result.concat(this.memory.outputStorageOf(target,
					value.instructionReturn ?? 'null'));
			} else if (value.getAttribute?.('isPointer') || memberType?.isPointerImpl?.()) {
				result.concat(this.memory.outputStorageOf(target,
					`${value.instructionReturn}_block`));
				result.concat(this.memory.outputStorageOf(target.duplicate().forwarding(1),
					`${value.instructionReturn}_pos`));
			} else {
				result.concat(this.memory.outputStorageOf(target,
					value.instructionReturn ?? '0'));
			}
		}

		for (const storage of type?.bitfieldStorages ?? []) {
			const name = storages.get(storage.name);
			if (name) {
				result.concat(this.memory.outputStorageOf(
					space.duplicate().forwarding(storage.offset ?? 0), name));
			}
		}
		return result;
	}

	/**
	 * Write an array member (inside a memory struct) element by element.
	 *
	 * @param {any} space
	 * @param {any} type
	 * @param {ASTNode} initializer
	 * @returns {Instruction}
	 */
	initializeMemoryArrayAt(space, type, initializer) {
		const result = new Instruction();
		const elementType = type?.pointerTo ?? type?.elementType ?? null;
		const stride = Number(elementType?.size) || 1;
		const children = initializer?.children ?? [];
		for (let i = 0; i < children.length; i++) {
			const target = space.duplicate().forwarding(i * stride);
			const child = children[i];
			if ((elementType?.kind === 'struct' || elementType?.kind === 'union')
				&& child.type === 'InitializerList') {
				result.concat(this.initializeMemoryStructAt(target, elementType, child));
				continue;
			}
			if (elementType?.kind === 'array' && child.type === 'InitializerList') {
				result.concat(this.initializeMemoryArrayAt(target, elementType, child));
				continue;
			}
			let value = this.visitAndRead(
				this.unwrapScalarInitializer(child, elementType));
			if (this.isBoolType(elementType) && value.type?.name !== 'bool') {
				value = this.normalizeBoolValue(value, child.dataType ?? elementType);
			}
			result.concat(value);
			if (isNamePointerType(elementType) || isNamePointerType(value.type)
				|| value.getAttribute?.('isNamePointer') === true) {
				result.concat(this.memory.outputStorageOf(target,
					value.instructionReturn ?? 'null'));
			} else if (value.getAttribute?.('isPointer') || elementType?.isPointerImpl?.()) {
				result.concat(this.memory.outputStorageOf(target,
					`${value.instructionReturn}_block`));
				result.concat(this.memory.outputStorageOf(target.duplicate().forwarding(1),
					`${value.instructionReturn}_pos`));
			} else {
				result.concat(this.memory.outputStorageOf(target,
					value.instructionReturn ?? '0'));
			}
		}
		return result;
	}

	/**
	 * Initialize one registry-struct array element (`<base>.x`, `<base>.y`, ...).
	 * Every storage leaf is one register. Bitfield fields are packed into their
	 * shared `__bitsN` cell; a `byname` member stores a target name in one
	 * register. Pointer/array/union members are rejected by the layout check.
	 */
	initializeRegisterStructTarget(baseName, type, initializer) {
		const result = new Instruction();
		if (initializer && initializer.type !== 'InitializerList') {
			const value = this.visitAndRead(initializer);
			result.concat(value);
			/*
			A value delivered by ADDRESS (`P w = arr[2]`, `P w = ps->p`) has
			no `<value>.x` registers: the copy has to read the element's cells
			through the address, exactly like the declaration path does.
			*/
			const sourceByPointer = this.generatingBootInitializer !== true
				&& (value instanceof PointerRet
					|| value.getAttribute?.('isPointerAccess') === true
					|| value.getAttribute?.('isPointer') === true);
			result.concat(this.copyStruct(baseName, value.instructionReturn ?? 'null', type, type,
				sourceByPointer));
			return result;
		}
		const intType = this.semantic.getTypeInfo('int');
		/*
		Bitfield storage cells are not visible members, so the visible-member
		loop never reaches them. Zero them first; fields that are omitted stay
		zero, and supplied fields OR their bits into the cell.
		*/
		for (const storage of type.bitfieldStorages ?? []) {
			result.concat(InstructionBuilder.set(`${baseName}.${storage.name}`, '0'));
		}
		const members = (type.members ?? []).filter(member => member.isBitfieldStorage !== true);
		const children = initializer?.children ?? [];
		for (let i = 0; i < members.length; i++) {
			const member = members[i];
			const child = children[i];
			if (member.isBitfield === true) {
				if (!child) continue;
				const storage = new BasicRet(this.glob, [],
					`${baseName}.${member.storageName}`, intType, true);
				const bitfield = new BitfieldRet(this.glob, storage, member.type,
					member.bitOffset, member.bitWidth, member.isSigned);
				const value = this.visitAndRead(
					this.unwrapScalarInitializer(child, member.type));
				result.concat(value);
				result.concat(bitfield.set(ExportRet(this.glob, value,
					child.dataType ?? member.type)));
				continue;
			}
			const target = `${baseName}.${member.name}`;
			if (!child) {
				result.concat(this.zeroRegisterMember(target, member.type));
				continue;
			}
			if (member.type?.kind === 'struct' && child.type === 'InitializerList') {
				result.concat(this.initializeRegisterStructTarget(target, member.type, child));
				continue;
			}
			const value = this.visitAndRead(
				this.unwrapScalarInitializer(child, member.type));
			if (this.isBoolType(member.type)) {
				/*
				Normalise a bool member. `BoolRet.set` writes the `notEqual`
				straight into `target`, replacing the plain `set` below.
				*/
				const targetRef = new BoolRet(this.glob, [], target, member.type, true);
				result.concat(targetRef.set(ExportRet(this.glob, value,
					child.dataType ?? member.type)));
				continue;
			}
			result.concat(value);
			if (member.type?.kind === 'struct') {
				/*
				The member is an aggregate assigned from an lvalue; when that
				value is an address (`{ arr[2], 7 }`), its cells have to be
				read through it rather than from `<source>.<member>` names.
				*/
				const sourceByPointer = this.generatingBootInitializer !== true
					&& (value instanceof PointerRet
						|| value.getAttribute?.('isPointerAccess') === true
						|| value.getAttribute?.('isPointer') === true);
				result.concat(this.copyStruct(target, value.instructionReturn ?? 'null',
					member.type, member.type, sourceByPointer));
			} else if (member.type?.kind === 'pointer' && !isNamePointerType(member.type)) {
				/*
				A pointer member is a block/position pair. Writing only
				`<member>` left `<member>_block` / `<member>_pos` at zero.
				*/
				result.concat(this.copyObject(target, value.instructionReturn ?? 'null',
					member.type, child.dataType ?? member.type));
			} else {
				result.concat(InstructionBuilder.set(target,
					value.instructionReturn !== null && value.instructionReturn !== undefined
						? value.instructionReturn : '0'));
			}
		}
		return result;
	}

	zeroRegisterMember(target, type) {
		const result = new Instruction();
		if (type?.kind === 'struct') {
			// Visible bitfields are slices of a storage cell; zero the storage.
			for (const member of (type.members ?? []).filter(m => m.isBitfield !== true)) {
				result.concat(this.zeroRegisterMember(`${target}.${member.name}`, member.type));
			}
			return result;
		}
		result.concat(InstructionBuilder.set(target, '0'));
		return result;
	}

	/**
	 * Initialize a lookup element whose struct is packed into one register.
	 * The content-name register itself is the storage cell; there is no
	 * `.__bits0` suffix.
	 */
	initializePackedStructTarget(register, type, initializer, clear = true) {
		const result = new Instruction();
		const intType = this.semantic.getTypeInfo('int');
		if (clear) result.concat(InstructionBuilder.set(register, '0'));
		if (!initializer || initializer.type !== 'InitializerList') return result;
		const visible = (type.members ?? []).filter(m => m.isBitfieldStorage !== true);
		const children = initializer.children ?? [];
		for (let i = 0; i < visible.length; i++) {
			const member = visible[i];
			const child = children[i];
			if (!child) continue;
			if (member.isBitfield === true) {
				const storage = new BasicRet(this.glob, [], register, intType, true);
				const bitfield = new BitfieldRet(this.glob, storage, member.type,
					member.bitOffset, member.bitWidth, member.isSigned);
				const value = this.visitAndRead(
					this.unwrapScalarInitializer(child, member.type));
				result.concat(value);
				result.concat(bitfield.set(ExportRet(this.glob, value,
					child.dataType ?? member.type)));
				continue;
			}
			if (member.type?.kind === 'struct' && child.type === 'InitializerList') {
				result.concat(this.initializePackedStructTarget(register, member.type,
					child, false));
				continue;
			}
			const value = this.visitAndRead(
				this.unwrapScalarInitializer(child, member.type));
			if (this.isBoolType(member.type)) {
				const targetRef = new BoolRet(this.glob, [], register, member.type, true);
				result.concat(targetRef.set(ExportRet(this.glob, value,
					child.dataType ?? member.type)));
				continue;
			}
			result.concat(value);
			result.concat(InstructionBuilder.set(register,
				value.instructionReturn ?? '0'));
		}
		return result;
	}

	initializeEmbeddedArray(symbol, style, initializer) {
		const dimensions = this.semantic?.arrayDimensionsOf
			? this.semantic.arrayDimensionsOf(symbol.myType?.() ?? null)
			: [];
		const elementType = this.semantic?.innermostArrayElementOf
			? this.semantic.innermostArrayElementOf(symbol.myType?.() ?? null)
			: null;
		if (elementType && !registerElementLayoutOf(elementType)) {
			this.addError(
				`A register/lookup array needs single-cell elements: `
				+ `'${symbol.name}' has element type '${this.semantic.typeToString(elementType)}'`,
				symbol.location ?? null);
			return new Instruction();
		}
		const elementLayout = elementType ? registerElementLayoutOf(elementType) : null;
		const items = this.flatInitializerItems(initializer, dimensions.length || 1);
		if (!Array.isArray(items) || items.length === 0) return new Instruction();
		const length = this.arrayLengthOf(symbol);
		const names = style.type === 'embedded' && style.implement === 'lookup'
			? this.lookupNamesOf(length).names : null;
		const result = new Instruction();
		for (let i = 0; i < items.length && i < length; i++) {
			const register = names ? names[i] : `${symbol.getAssemblySymbol()}_${i}`;
			if (!register) break;
			const item = items[i];
			const packedLookup = names !== null && packedStructLookupCompatible(elementType);
			if (packedLookup) {
				result.concat(this.initializePackedStructTarget(register, elementType, item));
				this.releaseTempVariable?.();
				continue;
			}
			if (elementLayout?.kind === 'struct') {
				result.concat(this.initializeRegisterStructTarget(register, elementType, item));
				this.releaseTempVariable?.();
				continue;
			}
			if (this.isBoolType(elementType)) {
				/*
				`bool a[] = {...}` in a register/embedded layout: normalise
				into the element register instead of copying the raw value.
				*/
				const value = this.visitAndRead(item);
				const targetRef = new BoolRet(this.glob, [], register, elementType, true);
				result.concat(targetRef.set(ExportRet(this.glob, value,
					item.dataType ?? elementType)));
				this.releaseTempVariable?.();
				continue;
			}
			/*
			A content constant (@lead) initialising a NUMERIC array must become
			its id: the register would otherwise hold the content itself and
			print as `@lead` instead of `1`. A `content_t` element is the
			opposite: it is a handle, so keep the content name.
			*/
			const isContent = item && item.type === 'Identifier'
				&& typeof item.name === 'string' && item.name[0] === '@';
			if (isContent && elementType?.name !== 'content_t') {
				const id = this.semantic?.numberOfInitializerItem?.(item) ?? null;
				if (id !== null) {
					result.concat(InstructionBuilder.set(register, String(id)));
					continue;
				}
			}
			const value = this.visitAndRead(item);
			result.concat(value);
			result.concat(InstructionBuilder.set(register,
				value.instructionReturn !== null && value.instructionReturn !== undefined
					? value.instructionReturn : '0'));
			this.releaseTempVariable?.();
		}
		return result;
	}

	/**
	 * Record the literal contents of every global array.
	 *
	 * @param {ASTNode} ast The ProgramNode
	 * @returns {void}
	 */
	collectGlobalArrayValues(ast) {
		const previous = this.currentScope;
		this.currentScope = this.semantic.globalScope ?? previous;
		for (const declaration of ast.globalDeclarations ?? []) {
			for (const declarator of declaration.declarators ?? []) {
				const symbol = this.currentScope?.lookup?.(declarator.name);
				if (!symbol || symbol.arrayInitialValues) continue;
				if (!this.arraySymbolOfIdentifier(symbol)) continue;
				const literals = this.numericElementsOf(declarator.initializer, symbol.myType());
				if (literals) symbol.arrayInitialValues = literals;
			}
		}
		this.currentScope = previous;
	}

	/**
	 * The contents of an initializer list, when every one of them is a number.
	 *
	 * @param {ASTNode?} initializer
	 * @returns {number[]?} null when it is missing or not purely numeric
	 */
	numericElementsOf(initializer, type = null) {
		if (!initializer) return null;
		const dimensions = type && this.semantic?.arrayDimensionsOf
			? this.semantic.arrayDimensionsOf(type) : [];
		const items = dimensions.length > 1
			? this.flatInitializerItems(initializer, dimensions.length)
			: (initializer.values ?? initializer.children ?? null);
		if (!Array.isArray(items) || items.length === 0) return null;
		const numbers = [];
		const elementType = type && this.semantic?.innermostArrayElementOf
			? this.semantic.innermostArrayElementOf(type) : null;
		const boolElements = elementType?.name === 'bool';
		for (const item of items) {
			// Numbers and content constants (`@lead`) both have a compile time id
			const value = this.semantic?.numberOfInitializerItem?.(item) ?? null;
			if (value === null || !Number.isFinite(value)) return null;
			// A bool array's constant table holds 0/1, never the raw initializer.
			numbers.push(boolElements ? (value !== 0 ? 1 : 0) : value);
		}
		return numbers;
	}

	/**
	 * 
	 * @param {VariableDeclaratorNode} node 
	 * @remark This has to do with many operations...
	 */
	/**
	 * Allocate a local VLA at its declaration.
	 *
	 * The hidden length cells are initialized first, then the array's pair is
	 * bound to the current frame top and `__stackframe_forward` reserves the
	 * runtime number of cells. The frame total cell is increased so the
	 * function's epilogue can roll the whole dynamic frame back.
	 *
	 * @param {SymbolEntry} symbol
	 * @param {any} node The VariableDeclarator
	 * @returns {Instruction}
	 */
	emitLocalVlaDeclaration(symbol, node) {
		if (symbol.isVlaAllocated === true) return new Instruction();
		symbol.isVlaAllocated = true;
		const type = symbol.myType?.() ?? null;
		const setup = new Instruction();
		let current = type;
		while (current && current.isTypeInfo && current.kind === 'array') {
			const desc = current.vlaDimension ?? null;
			if (desc?.expr && desc.symbol && desc.preEvaluated !== true) {
				const value = this.visitAndRead(desc.expr);
				setup.concat(value);
				setup.concat(this.writeSymbol(desc.symbol, value.instructionReturn));
			}
			current = current.pointerTo ?? null;
		}
		const cells = this.arrayCellCountOperand(type, setup);
		if (cells === null) {
			this.addError(`Cannot determine the size of VLA '${symbol.name}'`, node?.location ?? null);
			return setup;
		}
		const base = symbol.getAssemblySymbol();
		setup.concat(InstructionBuilder.set(`${base}_block`, '__stackframe_block'));
		setup.concat(InstructionBuilder.set(`${base}_pos`, '__stackframe_pos'));
		setup.concat(this.functionManagement.getFunctionCall('__stackframe_forward',
			new Map([['__step', String(cells)]]), this.memory));
		/*
		Every dynamic allocation leaves a frame-total marker at the new top.
		The marker at `vla_start - 1` is the previous one; the new total is
		that value plus the VLA cells and the new marker cell.
		*/
		setup.concat(InstructionBuilder.set('__vla_marker_block', `${base}_block`));
		setup.concat(InstructionBuilder.set('__vla_marker_pos', `${base}_pos`));
		setup.concat(this.memory.outputPointerBackwardCall(1, '__vla_marker',
			this.functionManagement, true));
		setup.concat(this.memory.outputPointerFetchOf('__vla_marker',
			'__vla_marker_total'));
		setup.concat(InstructionBuilder.op('add', '__vla_marker_total',
			'__vla_marker_total', String(cells)));
		setup.concat(InstructionBuilder.op('add', '__vla_marker_total',
			'__vla_marker_total', '1'));
		setup.concat(this.memory.outputPointerStorageOf('__stackframe',
			'__vla_marker_total'));
		setup.concat(this.functionManagement.getFunctionCall('__stackframe_forward',
			new Map([['__step', '1']]), this.memory));
		return setup;
	}

	visitVariableDeclarator(node) {
		// Simple symbols can have direct lookup in scope
		const special = ['item_t', 'liquid_t', 'unit_t', 'block_t'];
		const referrer = typeName => typeName.slice(0, typeName.length - 2);

		const symbol = this.currentScope.lookup(node.name);
		if (!symbol) {
			throw new InternalGenerationFailure(`Could not get symbol ${node.name}`, node);
		}
		if (symbol.isAutoDevice) {
			return new Instruction();
		}
		/*
		A local VLA has runtime storage. It is not part of the compile-time
		frame layout; allocate it at the declaration point and add its size to
		the function's runtime frame total.
		*/
		if (symbol.isVLA === true && symbol.kind !== 'parameter'
			&& symbol.myType?.()?.isVLA === true) {
			return this.emitLocalVlaDeclaration(symbol, node);
		}
		/*
		A `remote` variable is only a binding: which processor, and which
		variable in it. Nothing is stored locally, so no memory is needed -- the
		two registers below are all there is.
		*/
		if (symbol.isRemote) {
			return this.emitRemoteBinding(symbol, node);
		}
		let finalize = new Instruction();
		/*
		A runtime handle cell (`int h[];`) has no elements and no address of its
		own. Its initializer -- another handle, or a conditional choosing one --
		is a packed value written into that one cell.
		*/
		if (symbol.isUnboundHandle === true && node.initializer) {
			return finalize.concat(this.emitArrayHandleBind(symbol, node.initializer));
		}
		/*
		The address assignment is emitted once per symbol: some paths reach this
		declarator twice, and writing `X_block` / `X_pos` again only repeats the
		very same two instructions.
		*/
		const alreadyAddressed = this._addressedSymbols ?? (this._addressedSymbols = new Set());
		const freshAddress = !alreadyAddressed.has(symbol);
		if (freshAddress) alreadyAddressed.add(symbol);
		const nativeArrayBlock = symbol.myType()?.kind === 'array'
			&& !!this.arrayNativeBlockOf(symbol);
		if (symbol.memoryLocation && freshAddress) {
			if (symbol.extraMemoryLocation) {
				finalize.concat(this.memory.outputStorageOf(symbol.extraMemoryLocation, `${this.memory.memoryBlocks[symbol.memoryLocation.block].name}_id`));
				finalize.concat(this.memory.outputStorageOf(symbol.extraMemoryLocation.duplicate().forwarding(1), symbol.memoryLocation.position));
				/*
				A statically allocated access-through-pointer container
				(array / struct / union) keeps its LIVE address in
				`X_block` / `X_pos`: the pair `&arr[1]` steps, that
				`arr[i] = v` writes through, and that the initializer-list
				copy writes through. Local containers get the pair from the
				function-stack machinery at function entry; an allocated one
				has no such step, and the lines above only wrote the
				`X.__pointer` SLOT -- the live pair stayed an uninitialised
				register, so `&arr[2]` read the first linked block at a
				garbage offset (trap) and a global-with-initializer struct
				walked that same garbage forever (step limit). Writing the
				pair from the container's own memory location is exactly what
				the not-access-through-pointer branch below does, and matches
				what the initializer path repeats.
				*/
				const containerKind = symbol.myType()?.kind ?? null;
				if (containerKind === 'array' || containerKind === 'struct' || containerKind === 'union') {
					finalize.concat(symbol.memoryLocation.getAssignmentInstruction(
						symbol.getAssemblySymbol(), nativeArrayBlock));
				}
			} else {
				if (symbol.accessThroughPointer) {
					finalize.concat(symbol.memoryLocation.getAssignmentInstruction(`${symbol.getAssemblySymbol()}.__pointer`));
				} else {
					finalize.concat(symbol.memoryLocation.getAssignmentInstruction(
						symbol.getAssemblySymbol(), nativeArrayBlock));
				}
			}
		}
		if (symbol.extraMemoryLocation && freshAddress) {
			// This is a little bit weird, I think
			// Usually for those access-through-pointer but no memory location ones
			finalize.concat(symbol.extraMemoryLocation.getAssignmentInstruction(`${symbol.getAssemblySymbol()}.__pointer`));
		}
		/*
		An array that is NOT laid out in memory (its elements are registers, or a
		single encoded string) carries its initial values in that representation
		already. Building a memory image and copying it in would be pointless --
		and would write to memory the array does not have.
		*/
		/*
		An `encoded` array IS nothing but a table of its own contents, so those
		constants must be known. Record them from the initializer list: the
		optimizer only does that for arrays it tracked itself, so a plain
		`const int a[4] = {...}` used to arrive with every element taken as 0.
		*/
		if (this.arraySymbolOfIdentifier(symbol) && !symbol.arrayInitialValues) {
			const literals = this.numericElementsOf(node.initializer, symbol.myType());
			if (literals) symbol.arrayInitialValues = literals;
		}
		const arrayStyle = this.arraySymbolOfIdentifier(symbol)
			? this.arrayStyleFor(symbol) : null;
		/*
		`static` is run-local and `persistent` lives for the processor
		lifetime, but both need their initializer to run only once per
		lifetime. The tag is reset at run start for `static` only; see the
		generated prologue.
		*/
		/*
		`= noinit` suppresses every startup write, including the lifetime tag:
		there is no initialization for the tag to guard.
		*/
		const noInit = symbol.isNoInit === true;
		const hasLifetimeTag = !noInit && (symbol.isStatic || symbol.isPersistent);
		const endTag = `${symbol.getAssemblySymbol()}:_static_tag`;
		/*
		Ordinary globals are per-run in this dialect. Their initializer (if
		any) already runs every pass; an uninitialized one needs an explicit
		zero because registers/memory may retain a previous run's value.
		`extern`/`remote` are owned elsewhere, and `persistent` is the opt-in
		exception.
		*/
		const runGlobalReset = !noInit && !hasLifetimeTag && symbol.isGlobal
			&& !symbol.isExtern && !symbol.isRemote && !node.initializer;
		let endJumper = null;
		if (hasLifetimeTag) {
			endJumper = InstructionBuilder.jump('{skip_init}', 'notEqual', endTag, 'false');
			finalize.concat(endJumper);
		}
		/*
		FILE-SCOPE declarations are emitted into the boot block, which runs
		BEFORE the chunks that publish the helper addresses
		(`set @counter ___pointerForward` then jumps to 0, i.e. the start of
		the program, until those chunks have run). A struct copy FROM AN
		ADDRESS needs that walker, so it cannot run there. The flag makes the
		copy paths fall back to their pre-existing boot behaviour (member
		names / no copy) instead of looping.
		*/
		const previousBootInitializer = this.generatingBootInitializer;
		this.generatingBootInitializer = symbol.scope === this.semantic?.globalScope;
		/*
		An array held in registers still needs its elements FILLED IN: the
		layout only decides where they live, not what they contain. Only an
		`encoded` array is genuinely nothing but its own contents (they are the
		string itself), and only it may skip initialisation.
		*/
		if (node.initializer && arrayStyle && arrayStyle.type !== 'traditional') {
			node.initializer.setAttribute('embeddedInRepresentation', true);
			if (arrayStyle.type !== 'encoded') {
				finalize.concat(this.initializeEmbeddedArray(symbol, arrayStyle, node.initializer));
			}
			if (hasLifetimeTag) {
				finalize.concat(InstructionBuilder.set(endTag, 'true'));
				finalize.concat(new InstructionReferrer(endJumper, 'skip_init', 0));
			}
			this.generatingBootInitializer = previousBootInitializer;
			return finalize;
		}
		if (!symbol.memoryLocation || node.initializer || hasLifetimeTag || runGlobalReset) {
			// This is reserved
			let evaluation = node.initializer ? this.visitAndRead(node.initializer) : new Instruction();
			
			if (node.initializer) {
				// Necessary implicit converts that is not supported by the Mindustry VM
				if (node.initializer.dataType) {
					if (this.semantic.isSameType(symbol.myType(), this.semantic.getTypeInfo('content_t')) && special.includes(node.initializer.dataType.name)) {
						evaluation = this.implicitToContentRaw(evaluation, referrer(node.initializer.dataType.name));
					} else if (special.includes(symbol.myType().name) && !this.semantic.isSameType(symbol.type.type, node.initializer.dataType)) {
						evaluation = this.implicitContentToNumericRaw(evaluation);
					} else if (this.semantic.isTypeCompatible(symbol.myType(), 'int', true) && this.semantic.isTypeCompatible(node.initializer.dataType, 'float', true)
						&& !this.isProvablyIntegralExpression(node.initializer)) {
						evaluation = this.implicitFloorRaw(evaluation);
					}
				}
				
				// Oh no, this was wrong. YOU CAN'T ASSUME THAT THE RIGHT SIDE IS SIMILAR THING AS WELL!
				// 'isStructRet' is used only for initializer list
				/*
				`replace_variable` below works by renaming the variable inside the
				instructions that produced the value. That only works when there
				ARE instructions: `int *p = &x;` yields the address of x with no
				code at all, and renaming nothing leaves p uninitialised. In that
				case the value has to be copied explicitly.
				*/
				const noCodeToRename = !(evaluation.instructions && evaluation.instructions.length > 0);
				/*
				`&st` yields no instructions at all: the names are constants.
				Renaming inside nothing leaves the pointer uninitialised, so the
				value has to be written explicitly -- `p.x = "st.x"` and so on.
				*/
				const isNamePacket = evaluation instanceof NameStructPointerRet
					|| evaluation.getAttribute?.('isNameStructPointer') === true;
				/*
				`&rs`: the binding is (processor, name). Handing over the bare
				register name would keep only one half of it, so the value has
				to be passed as a whole.
				*/
				const isRemotePointer = evaluation instanceof RemotePointerRet;
				/*
				A file-scope aggregate initialised from an ADDRESS cannot be
				copied at boot (see `generatingBootInitializer` above). Keep the
				old rename instead of walking with an unpublished helper.
				*/
				const bootAggregateCopy = this.generatingBootInitializer === true
					&& (node.initializer.dataType?.kind === 'struct'
						|| node.initializer.dataType?.kind === 'union');
				if (symbol.accessThroughPointer || noCodeToRename || isNamePacket
					|| isSharedPointerType(symbol.myType?.())
					|| (evaluation.getAttribute('disallowReplacement')
						&& !bootAggregateCopy)) {
					finalize.concat(evaluation);
					/*
					`&st` is handed over as a set of names, not as a struct
					value to copy member by member -- that would need memory.
					*/
					if (!isNamePacket && !isSharedPointerType(symbol.myType?.())
						&& node.initializer.dataType && (
						node.initializer.dataType.kind === 'struct' || node.initializer.dataType.kind === 'union' || evaluation.getAttribute('isStructRet')
					)) {
						const structValued = node.initializer.dataType.kind === 'struct'
							|| node.initializer.dataType.kind === 'union';
						/*
						A GLOBAL access-through-pointer struct / union is assembled
						at boot, BEFORE the function machinery has run -- and the
						member walk of `copyStruct` calls `__pointerForward`, whose
						register is only initialised by that machinery. The call
						reads 0 and jumps back to the start of the program (step
						limit). The struct's data cells are known at compile time
						(the live `X_block` / `X_pos` pair), so each member of a
						registry-valued list (`isStructRet`) is written straight to
						its cell, the same way the array initializer list writes
						its elements.
						*/
						const isGlobalStruct = structValued
							&& symbol.scope === this.semantic?.globalScope
							&& !!symbol.extraMemoryLocation
							&& evaluation.getAttribute('isStructRet');
						if (isGlobalStruct) {
							/*
							Only the members the list actually initialised hold a
							value: a UNION's members all sit at offset 0, and
							`union u = {7}` assigns just the first one -- storing
							the rest would overwrite it with an unassigned
							register.
							*/
							const memberLimit = Math.min((symbol.myType()?.members ?? []).length,
								Array.isArray(node.initializer.children)
									? node.initializer.children.length : Infinity);
							finalize.concat(this.staticStructStores(symbol, evaluation.instructionReturn ?? 'null', memberLimit));
						} else {
							/*
							An access-through-pointer struct / union reads its data
							through the live address pair. An allocated object keeps
							that pair in `X_block` / `X_pos`; a local one keeps it in
							`X.__pointer`. The walk must start from that pair, not
							from an address that is uninitialised at this point.
							*/
							const structTarget = structValued && symbol.accessThroughPointer
								? (symbol.memoryLocation
									? symbol.getAssemblySymbol()
									: `${symbol.getAssemblySymbol()}.__pointer`)
								: symbol.getAssemblySymbol();
							/*
							A source reached through a pointer (`struct S s = *p;`)
							is an ADDRESS, not a group of member registers: the
							member walk has to read through it. Without this flag
							`copyStruct` looked for `p.a`, which does not exist.
							*/
							const sourceByPointer = evaluation instanceof PointerRet
								|| evaluation.getAttribute?.('isPointerAccess') === true
								|| evaluation.getAttribute?.('isPointer') === true;
							finalize.concat(this.copyStruct(structTarget, evaluation.instructionReturn ?? 'null',
								symbol.myType(), node.initializer.dataType, sourceByPointer));
						}
					} else {
						/*
						Hand the pointer VALUE itself over when it carries names:
						the bare register name would lose which struct the names
						were built from.
						*/
						const sharedTarget = isSharedPointerType(symbol.myType?.());
						/*
						A POINTER symbol living in memory (a recursive local, a
						volatile pointer) stores through `MemPointerRet.set`.
						The bare register name has lost the value's
						`buildingAlias`, so a building-backed `&a[i]` would be
						written as the BUILDING instead of `a_id` -- memory
						holds numbers, and the slot then reads back as block 0.
						Keep the Ret object for pointers so the serialization
						still knows which building it is.
						*/
						const keepsPointerValue = symbol.myType?.()?.kind === 'pointer'
							&& evaluation instanceof PointerRet
							&& evaluation.blockIsBuilding === true;
						const boolTarget = this.isBoolType(symbol.myType?.());
						finalize.concat(this.writeSymbol(symbol,
							(isNamePacket || isRemotePointer || sharedTarget || keepsPointerValue
								|| (boolTarget && evaluation instanceof VariableRet))
								? evaluation
								: (boolTarget
									? ExportRet(this.glob, evaluation,
										node.initializer.dataType ?? this.semantic.getTypeInfo('int'))
									: (evaluation.instructionReturn ?? 'null')),
							node.initializer));
					}
				} else if (evaluation instanceof PointerRet && evaluation.blockIsBuilding) {
					/*
					The pointer's source is a building-backed array. Store it
					through the normal pointer assignment path, which serializes
					`_block` to the numeric id used by pointer variables.
					*/
					finalize.concat(this.writeSymbol(symbol, evaluation, node.initializer));
				} else if (this.isBoolType(symbol.myType?.())
					&& (evaluation.type?.name ?? node.initializer.dataType?.name) !== 'bool') {
					/*
					`bool b = i;` (and `= i + 1`, `= c ? i : j`, ...): the
					declaration path used to rename `b` onto the int value,
					which kept a non-0/1 value in a bool variable. Normalise
					here; the value is written directly by `notEqual`, so no
					separate `set` is needed.
					*/
					finalize.concat(evaluation);
					finalize.concat(InstructionBuilder.op('notEqual',
						symbol.getAssemblySymbol(), evaluation.instructionReturn, 0));
				} else {
					finalize.concat(evaluation.replace_variable(symbol.getAssemblySymbol(), evaluation.instructionReturn));
				}
			} else if (!node.initializer && (hasLifetimeTag || runGlobalReset)) {
				/*
				C leaves static storage zero-initialized. Do it explicitly:
				memory cells and registers may otherwise contain values from a
				previous run or a previous use of the block.
				*/
				const kind = symbol.myType()?.kind;
				if (kind === 'basic' || kind === 'device' || kind === 'null') {
					finalize.concat(this.writeSymbol(symbol, 0));
				} else if (kind === 'array') {
					finalize.concat(this.zeroLifetimeArray(symbol));
				} else if (kind === 'struct' || kind === 'union') {
					finalize.concat(this.zeroLifetimeAggregate(symbol));
				}
			}
			
			if (hasLifetimeTag) {
				finalize.concat(InstructionBuilder.set(endTag, 'true'));
				finalize.concat(new InstructionReferrer(endJumper, 'skip_init', 0));
			}
			this.releaseTempVariable();
		}
		this.generatingBootInitializer = previousBootInitializer;
		return finalize;
	}

	/**
	 * 
	 * @param {DeclaratorNode} node 
	 * @returns 
	 */
	visitDeclarator(node) {
		return this.visitVariableDeclarator(node);
	}

	/**
	 * 
	 * @param {string} pointer 
	 * @returns {Instruction}
	 */
	castPointerToValue(pointer) {
		const tempVar = this.getTempVariable();
		this.operates(new Instruction([
			InstructionBuilder.reads(tempVar, `${pointer}_block`, 4),
			InstructionBuilder.op('add', tempVar, `${pointer}_pos`)
		]), tempVar);
	}
	

	/**
	 * 
	 * @param {InitializerListNode} node 
	 * @remark This function fetchs parent information...
	 * - If its parent is a declarator (or variable declarator), it directly sets values
	 * - Otherwise, it creates a new memory space and copies it
	 */
	visitInitializerList(node) {
		const declaratorTypes = ['VariableDeclarator', 'Declarator'];
		const realiableTypes = [...declaratorTypes, 'AssignmentExpression', 'CastExpression'];
		let assignedSpace = node.symbol ? node.symbol.memoryLocation : null, result = new Instruction();
		/*
		Set when the parent declarator will hand the initializer VALUE off by
		register copy instead of renaming its instructions into the symbol (see
		the `spaceIsOwned` comment below): an `accessThroughPointer` declarator
		reads the value out of the evaluation temp, so that temp must really
		hold the address even when the space is the variable's own.
		*/
		let valueHandedOff = false;
		let nativeAssignedSpace = false;
		
		/**
		 * @type {TypeInfo}
		 */
		let knownType = null;
		if (node.parent) {
			if (declaratorTypes.includes(node.parent.type)) {
				const manualSymbol = this.currentScope.lookup(node.parent.name);
				const manualSpace = manualSymbol ? manualSymbol.memoryLocation : null;
				valueHandedOff = manualSpace != null && manualSymbol.accessThroughPointer === true;
				nativeAssignedSpace = manualSymbol ? !!this.arrayNativeBlockOf(manualSymbol) : false;
				assignedSpace = manualSpace ?? assignedSpace;
				if (manualSpace) {
					// Actually, the preprocessing has been done in the variable declarator visitor.
					result.setAttribute('noCopy', true);
				}
			}
			if (realiableTypes.includes(node.parent.type)) {
				knownType = node.parent.dataType;
			}
		}
		knownType = knownType ?? node.dataType;
		/*
		A flat multidimensional initializer describes a row-major sequence.
		Its stride is the innermost element size, not the size of one inner
		row; use the flat 1D view when walking it.
		*/
		if (knownType?.kind === 'array'
			&& node.getAttribute?.('flatMultiDimInitializer') === true) {
			knownType = this.flatArrayViewTypeOf(knownType) ?? knownType;
		}
		let tmpVar = this.getTempSymbol(knownType ?? node.dataType);
		result.setAttribute('isTemporary', true);
		if (knownType && knownType.isRegStruct()) {
			// Structure demands special processor
			let result = new Instruction();
			/*
			Bitfield storage cells are internal members. User initializers map to
			the visible members (including bitfields), not to `__bitsN`.
			*/
			const visibleMembers = knownType.members.filter(m => m.isBitfieldStorage !== true);
			if (knownType.bitfieldStorages?.length) {
				const base = tmpVar.getAssemblySymbol();
				knownType.bitfieldStorages.forEach(storage => {
					result.concat(InstructionBuilder.set(`${base}.${storage.name}`, '0'));
				});
			}
			for (let i = 0; i < visibleMembers.length && i < node.children.length; i++) {
				const current = visibleMembers[i];
				if (node.children[i].type === 'InitializerList') {
					node.children[i].dataType = current.type;
				}
				const ret = this.visitAndRead(node.children[i]);
				const base = tmpVar.getAssemblySymbol();
				if (current.isBitfield === true) {
					const storage = new BasicRet(this.glob, [],
						`${base}.${current.storageName}`, this.semantic.getTypeInfo('int'), true);
					const bitfield = new BitfieldRet(this.glob, storage, current.type,
						current.bitOffset, current.bitWidth, current.isSigned);
					result.concat(bitfield.set(ExportRet(this.glob, ret,
						node.children[i].dataType ?? current.type)));
					continue;
				}
				const currentTarget = `${base}.${current.name}`;
				if (this.isBoolType(current.type)) {
					/*
					A bool member in a register struct: normalise through the
					destination register. `BoolRet.set` writes the `notEqual`
					directly, so this replaces the plain `set` this path used
					to emit.
					*/
					const target = new BoolRet(this.glob, [], currentTarget, current.type, true);
					result.concat(target.set(ExportRet(this.glob, ret,
						node.children[i].dataType ?? current.type)));
				} else if (current.type?.kind === 'pointer' && !isNamePointerType(current.type)) {
					/*
					A register struct keeps a normal pointer member as TWO
					registers (`<member>_block` / `<member>_pos`), exactly like a
					pointer variable. Renaming the value's single register into
					`<member>` left both halves unset, so `s.p` read 0.
					*/
					result.concat(ret);
					result.concat(this.copyObject(currentTarget, ret.instructionReturn,
						current.type, node.children[i].dataType));
				} else if (ret.canRename && ret.getAttribute('disallowReplacement') !== true) {
					/*
					The value is a fresh temporary: renaming it into the member is
					a pure alias and costs nothing.
					`disallowReplacement` excludes a reference to existing storage
					(memory element, `&st`): its instructions may mention the name,
					but renaming would rewrite the REFERENCE, not define the member.
					*/
					result.concat(ret.replace_variable(currentTarget, ret.instructionReturn));
				} else {
					/*
					Everything else has to be copied explicitly. That covers
					  - a value delivered by ADDRESS (`arr[2]`, `ps->p`), which has
					    no `<value>.x` registers to read,
					  - a STORAGE register with no code of its own (`arr[2].x` of a
					    register array, a member of a register struct), whose name
					    `replace_variable` would never find -- the old code emitted
					    nothing at all and the member stayed unset,
					  - a constant.
					*/
					result.concat(ret);
					const sourceByPointer = this.generatingBootInitializer !== true
						&& (ret instanceof PointerRet
							|| ret.getAttribute?.('isPointerAccess') === true
							|| ret.getAttribute?.('isPointer') === true);
					result.concat(this.copyObject(currentTarget,
						ret.instructionReturn, current.type, node.children[i].dataType,
						true, sourceByPointer));
				}
			}
			result.set_returns(tmpVar);
			result.setAttribute('isStructRet', true);
			result.setAttribute('isTemporary', true);
			return result;
		} else {
			if (knownType?.bitfieldStorages?.length) {
				this.addError(
					'Initializer lists for memory-backed structs with bitfields are not supported yet; '
					+ 'assign the fields individually',
					node.location);
				return result;
			}
			//let currentPointer = 0;
			/**
			 * 
			 * @param {ASTNode} obj 
			 * @param {TypeInfo} typeLayer
			 */
			const spaceIsOwned = assignedSpace != null;
			if (!spaceIsOwned) {
				try {
					assignedSpace = this.memory.assign(this.getTempSpace(),
						Math.max(node.dataType.size, node.getAttribute('requiredSize') ?? 0));
				} catch (e) {
					/*
					A value built out of a list needs somewhere to be assembled.
					With no memory at all there is nowhere, and this is a normal
					user error rather than an internal failure.
					*/
					this.addError(`Cannot hold an initializer list in memory: this program` +
						` needs a memory block for its array / pointer initializers`);
					return result;
				}
			}
			/*
			When the space is the variable's own memory location the declarator
			has already written its address out; doing it again here only repeats
			the same two instructions -- UNLESS the value is handed off by
			register copy (`valueHandedOff` above), where the temp both needs
			the address and is the only place one is ever given to it.
			*/
			if (!spaceIsOwned || valueHandedOff) {
				result.concat(assignedSpace.getAssignmentInstruction(
					tmpVar.getAssemblySymbol(), nativeAssignedSpace));
			}
			result.instructionReturn = tmpVar.getAssemblySymbol();
			result.setAttribute('isPointer', true);
			const initializerProcessor = (obj, typeLayer) => {
				const warnedTypes = ['device', 'null_t'];
				typeLayer = typeLayer ?? obj.dataType;
				
				const step = (typeLayer && (typeLayer.size != null)) ? typeLayer.size 
					: (obj.dataType.size ?? 0);
				let processed = 0;

				if (obj.type === 'InitializerList') {
					/*
					A bitfield member shares its storage cell with its neighbours,
					so walking the list by member sizes would write the second
					field over the next cell. Use the layout-aware writer for any
					struct that has bitfield storage.
					*/
					if (typeLayer?.kind === 'struct'
						&& (typeLayer.bitfieldStorages?.length ?? 0) > 0) {
						const size = Number(typeLayer.size) || 0;
						result.concat(this.initializeMemoryStructAt(assignedSpace,
							typeLayer, obj));
						assignedSpace.forwarding(size);
						return size;
					}
					/*
					The generic walker lays elements out by size, but a struct
					member's type is not `pointerTo`: hand each child the
					declared member type so a `bool` member is recognised (and
					normalised) instead of being treated as its argument's int
					type.
					*/
					const visibleMembers = (typeLayer?.kind === 'struct'
						|| typeLayer?.kind === 'union')
						? (typeLayer.members ?? []).filter(m => m.isBitfieldStorage !== true)
						: null;
					obj.children.forEach((child, index) => {
						const childType = visibleMembers
							? (visibleMembers[index]?.type ?? null)
							: (typeLayer ? typeLayer.pointerTo : null);
						processed += initializerProcessor(child, childType);
					});
					// Might be sth greater:
					if (processed < step) assignedSpace.forwarding(step - processed);
				} else {
					if (obj.dataType && warnedTypes.includes(obj.dataType.name)) {
						this.addWarning(`Initializing object of type ${obj.dataType.toString()} in initializer list is an undefined behavior`, node.location);
					}
					let valueFetch;
					if (obj.dataType && obj.dataType.name === 'content_t') {
						valueFetch = this.implicitContentToNumericRaw(this.visitAndRead(obj));
					} else {
						valueFetch = this.visitAndRead(obj);
					}
					/*
					A bool slot in memory still has to hold 0/1: a `write` cannot
					carry the `op notEqual` operand, so the conversion goes
					through a temporary (or folds to true/false).
					*/
					const boolSink = this.isBoolType(typeLayer) || this.isBoolType(obj.dataType);
					if (boolSink && valueFetch.type?.name !== 'bool') {
						valueFetch = this.normalizeBoolValue(valueFetch, obj.dataType ?? typeLayer);
					}
					/*
					A value that is only `set <temp> <literal>` can go straight
					into memory: the temp is not read anywhere else, so keeping
					it costs one instruction per element for nothing.
					*/
					const immediate = this.immediateValueOf(valueFetch);
					if (immediate !== null) {
						result.concat(this.memory.outputStorageOf(assignedSpace, immediate));
					} else {
					result.concat(valueFetch);
					// Process assignment-like
					const namePointerValue = isNamePointerType(valueFetch.type)
						|| valueFetch.getAttribute?.('isNamePointer') === true
						|| isNamePointerType(obj.dataType);
					if ((typeLayer?.kind === 'struct' || typeLayer?.kind === 'union')
						&& this.generatingBootInitializer !== true
						&& (valueFetch instanceof PointerRet
							|| valueFetch.getAttribute?.('isPointerAccess') === true
							|| valueFetch.getAttribute?.('isPointer') === true)) {
						/*
						An aggregate written from an ADDRESS (`P ws[2] = { arr[0],
						... }`, `S s = { arr[2] }`): there are no
						`<source>.<member>` cells to read, so materialise the
						destination address and copy the cells through it.
						*/
						const structTarget = this.glob.tmp(typeLayer, 'pointer');
						const targetName = `${structTarget}`;
						result.concat(assignedSpace.getAssignmentInstruction(targetName,
							nativeAssignedSpace));
						const shared = (assignedSpace.role ?? 'private') === 'shared'
							|| isSharedStorageType(typeLayer);
						result.concat(this.copyStructToPointer(targetName, valueFetch,
							typeLayer, obj.dataType ?? typeLayer, shared,
							nativeAssignedSpace));
					} else if (namePointerValue) {
						/*
						A `byname` pointer's memory form is the target NAME in
						one cell. Writing its `_block` / `_pos` (both null for a
						name pointer) loses the name and the later dereference
						reads 0.
						*/
						result.concat(this.memory.outputStorageOf(assignedSpace,
							valueFetch.instructionReturn ?? 'null'));
					} else if (valueFetch.getAttribute('isPointer') || obj.dataType.isPointerImpl()) {
						// They are implemented as pointer...
						result.concat(new Instruction([
							this.memory.outputStorageOf(assignedSpace, `${valueFetch.instructionReturn}_block`),
							this.memory.outputStorageOf(assignedSpace.duplicate().forwarding(1), `${valueFetch.instructionReturn}_pos`)
						]));
					} else {
						result.concat(this.memory.outputStorageOf(assignedSpace, valueFetch.instructionReturn));
					}
					}
					processed = step;
					assignedSpace.forwarding(step);
				}
				return processed;
			};
			initializerProcessor(node, knownType);
		}

		
		
		return result;
	}

	implicitContentToNumericRaw(inst) {
		/*
		`item_t x = @copper;` -- the id of `@copper` is a compile time constant,
		so write it out rather than asking the processor with a `sensor`. Only
		a name whose id is declared as `null` needs the runtime lookup.
		*/
		const known = knownContentIdOf(this.glob, inst.instructionReturn);
		/*
		`@lead` on its own produces no code at all, so the id can simply BE the
		value: no temp symbol, and `write 1 cell1 8` instead of two statements.
		Anything that needs a register copies it explicitly (the attribute says
		the literal may not be renamed in place).
		*/
		if (known !== null && !(inst.instructions && inst.instructions.length > 0)) {
			return new Instruction([], String(known),
				new Map([['disallowReplacement', true]]));
		}
		const temporary = this.getTempSymbol(this.semantic.getTypeInfo('int'));
		if (known !== null) {
			const holder = temporary.getAssemblySymbol();
			const result = new Instruction([inst,
				InstructionBuilder.set(holder, String(known))]);
			result.instructionReturn = holder;
			return result;
		}
		let result = new Instruction([inst]);
		result.concat_returns(this.operates(
			this.operatesWith(InstructionBuilder.sensor('{op}', '{opw}', '@id'), inst), temporary));
		return result;
	}

	/**
	 * 
	 * @param {Instruction} inst 
	 */
	implicitFloorRaw(inst) {
		const result = inst;
		const temporary = this.getTempSymbol(this.semantic.getTypeInfo('int'));
		result.concat_returns(this.operates(this.operatesWith(
			InstructionBuilder.op('floor', '{op}', '{opw}'),
			result
		), temporary));
		return result;
	}

	/**
	 * Whether an expression's value is guaranteed to be an integer, so an
	 * implicit conversion to `int` needs no `op floor`.
	 *
	 * This is the generator's small integral lattice. Types settle the easy
	 * cases; the rest follows arithmetic and bitwise operators, comparisons,
	 * conditionals and casts. `sqrt`, `pow`, `rand`, `sin` and ordinary
	 * division are deliberately absent.
	 *
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	isProvablyIntegralExpression(node) {
		return this.isIntegralExpression(node, new Set());
	}

	/**
	 * @param {ASTNode} node
	 * @param {Set<any>} seen
	 * @returns {boolean}
	 */
	isIntegralExpression(node, seen) {
		if (!node || typeof node !== 'object' || seen.has(node)) return false;
		seen.add(node);
		/*
		`a / b` is an INT in C, but the VM's `div` is floating point. Trusting
		the static type here would delete the floor and turn `7 / 2` into 3.5.
		Only division by ±1 is exact; every other division is left alone.
		*/
		if (node.type === 'BinaryExpression' && node.operator === '/') {
			const left = node.left ?? node.children?.[0] ?? null;
			const right = node.right ?? node.children?.[1] ?? null;
			return this.isIntegralExpression(left, seen)
				&& this.isIntegralLiteral(right)
				&& Math.abs(Number(right.value ?? right.raw)) === 1;
		}
		const type = node.dataType;
		if (type && type.isTypeInfo
			&& (this.semantic.isIntegerType(type.name) || type.name === 'bool')) {
			return true;
		}
		if (node.type === 'NumericLiteral') {
			const value = node.value ?? node.raw ?? node.name;
			return Number.isInteger(Number(value));
		}
		if (node.type === 'CharacterLiteral') return true;
		switch (node.type) {
			case 'UnaryExpression':
				if (node.operator === '!') return true;
				if (['+', '-', '~'].includes(node.operator)) {
					return this.isIntegralExpression(node.argument, seen);
				}
				return false;
			case 'BinaryExpression': {
				const left = node.left ?? node.children?.[0] ?? null;
				const right = node.right ?? node.children?.[1] ?? null;
				if (['+', '-', '*', '%', '&', '|', '^', '<<', '>>'].includes(node.operator)) {
					return this.isIntegralExpression(left, seen)
						&& this.isIntegralExpression(right, seen);
				}
				// Integer division by ±1 is exact; any other divisor can cut.
				if (node.operator === '/' && this.isIntegralExpression(left, seen)
					&& this.isIntegralLiteral(right) && Math.abs(Number(right.value ?? right.raw)) === 1) {
					return true;
				}
				if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(node.operator)) {
					return true;
				}
				return false;
			}
			case 'ConditionalExpression':
				return this.isIntegralExpression(node.consequent, seen)
					&& this.isIntegralExpression(node.alternate, seen);
			case 'CastExpression':
				return this.isIntegralExpression(node.expression, seen);
			case 'FunctionCall':
			case 'BuiltinCall': {
				const name = node.functionName ?? node.callee?.name ?? null;
				if (!name) return false;
				if (['floor', 'ceil', 'round'].includes(name)) return true;
				if (!['abs', 'min', 'max'].includes(name)) return false;
				const args = node.arguments ?? [];
				if (args.length === 0) return false;
				return args.every(arg => this.isIntegralExpression(arg, seen));
			}
			default:
				return false;
		}
	}

	/**
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	isIntegralLiteral(node) {
		if (!node || node.type !== 'NumericLiteral') return false;
		return Number.isInteger(Number(node.value ?? node.raw ?? node.name));
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @returns {Instruction} Return something with implicit conversion to int
	 */
	implicitToNumeric(node) {
		let result, temporary;
		if (node.dataType) {
			switch (node.dataType.name) {
				case 'bool':
					result = this.visitAndRead(node);
					temporary = this.getTempSymbol(this.semantic.getTypeInfo('int'));//this.getTempVariable();
					result.concat(this.writeSymbol(temporary, 0));
					let jumper = this.operatesWith(
						InstructionBuilder.jump('{notequal_end}', 'equal', 'false', '{opw}'),
						result
					);
					result.concat(jumper);
					result.concat(this.writeSymbol(temporary, 1));
					result.concat(new InstructionReferrer(jumper, 'notequal_end', 0));
					result.set_returns(temporary);
					return result;
					break;
				case 'float': case 'double':
					/*
					`abs(int)` / `min(int,int)` / `floor(x)` already produce an
					integer value; inserting another `op floor` is pure waste.
					*/
					if (this.isProvablyIntegralExpression(node)) {
						return this.visitAndRead(node);
					}
					return this.implicitFloorRaw(this.visitAndRead(node));
					break;
				case 'content_t':
					return this.implicitContentToNumericRaw(this.visitAndRead(node));
					break;
			}
		}
		return this.visitAndRead(node);
	}

	/**
	 * 
	 * @param {Instruction} inst 
	 * @param {string} contentType 
	 * @returns SYMBOLIC CONTENT
	 */
	implicitToContentRaw(inst, contentType) {
		let result = inst;
		if (inst.instructionReturn.startsWith('@')) {
			return inst;		// Already the constant
		}
		const temporary = this.getTempSymbol(this.semantic.getTypeInfo('content_t'));//this.getTempVariable();
		result.concat_returns(this.operates(
			this.operatesWith(InstructionBuilder.lookup(contentType, '{op}', '{opw}'), result), temporary
		));
		return result;
	}

	/**
	 * Find the link index of one `auto device` and keep it in a register, so
	 * that `memsp(cell2, pos)` needs no search at run time.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {Instruction}
	 */
	outputDeviceLinkScan(symbol) {
		const result = new Instruction();
		const loop = InstructionBuilder.jump('{devloop}', 'lessThan', '__devscan', '@links');
		const found = InstructionBuilder.jump('{devfound}', 'notEqual', '__devhit', 'false');
		const name = symbol.getAssemblySymbol();
		result.concat(InstructionBuilder.set('__devscan', 0));
		result.concat(new InstructionReferrer(loop, 'devloop'));
		result.concat(InstructionBuilder.getlink('__devcur', '__devscan'));
		result.concat(InstructionBuilder.op('strictEqual', '__devhit', '__devcur', name));
		result.concat(found);
		result.concat(InstructionBuilder.op('add', '__devscan', '__devscan', 1));
		result.concat(loop);
		result.concat(new InstructionReferrer(found, 'devfound'));
		result.concat(InstructionBuilder.set(`${name}__linkid`, '__devscan'));
		return result;
	}

	/**
	 * Which `auto device` names are handed to `memsp_near` as a plain name.
	 *
	 * Their link index can be found ONCE while the memory blocks are being
	 * bound at the start of the program, instead of on every single call.
	 *
	 * @param {ASTNode} node
	 * @returns {Set<string>}
	 */
	collectMemspDevices(node) {
		const found = new Set();
		const seen = new Set();
		const walk = n => {
			if (!n || typeof n !== 'object' || seen.has(n)) return;
			seen.add(n);
			if (['FunctionCall', 'BuiltinCall'].includes(n.type)
				&& n.functionName === 'memsp_near'
				&& n.arguments && n.arguments[0]
				&& n.arguments[0].type === 'Identifier') {
				found.add(n.arguments[0].name);
			}
			for (const key of Object.keys(n)) {
				if (key === 'parent') continue;	// back edge
				const child = n[key];
				if (Array.isArray(child)) child.forEach(walk);
				else if (child && typeof child === 'object' && child.type) walk(child);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * The register holding the link index of an `auto device`, or null when the
	 * building is not known at compile time (a parameter, a `getlink` result...).
	 *
	 * @param {ASTNode} node
	 * @returns {string | null}
	 */
	staticDeviceLinkId(node) {
		if (!node || node.type !== 'Identifier') return null;
		if (!(this._memspDevices instanceof Set)) return null;
		if (!this._memspDevices.has(node.name)) return null;
		const symbol = this.currentScope?.lookup?.(node.name) ?? null;
		if (!symbol || !symbol.isAutoDevice) return null;
		/*
		Only the GLOBAL declaration is scanned at start-up. A function-local
		`auto device` resolves to the same link at run time, but it has no
		`__linkid` register: returning one here used to hand `memsp_near` an
		uninitialised block number, and the write landed in an unrelated
		building. The runtime helper handles the local case correctly.
		*/
		if (this.semantic.globalScope?.lookup?.(node.name) !== symbol) return null;
		return `${symbol.getAssemblySymbol()}__linkid`;
	}

	/**
	 * The global `auto device` symbol `node` names, or null.
	 *
	 * @param {ASTNode} node
	 * @returns {SymbolEntry?}
	 */
	staticAutoDeviceOf(node) {
		if (!node || node.type !== 'Identifier') return null;
		const symbol = this.currentScope?.lookup?.(node.name) ?? null;
		if (!symbol || symbol.isAutoDevice !== true) return null;
		if (this.semantic.globalScope?.lookup?.(node.name) !== symbol) return null;
		return symbol;
	}

	/**
	 * The configured memory block `node` names, or null.
	 *
	 * @param {ASTNode} node
	 * @returns {{index: number, block: {name: string, size: number}}?}
	 */
	configuredMemoryBlockOf(node) {
		const symbol = this.staticAutoDeviceOf(node);
		if (!symbol) return null;
		const blocks = this.memory?.memoryBlocks ?? [];
		const index = blocks.findIndex(block => block.name === node.name);
		return index < 0 ? null : { index, block: blocks[index] };
	}

	/**
	 * `memsp_near(cell, pos)`: a pointer into ONE linked building at its raw
	 * slot `pos`.
	 *
	 * The value is a near pointer, so `p[i]` / `p++` only add to the offset.
	 * Without that flag they would go through `__pointerForward`, which reads
	 * slots 1 and 2 as the block chain -- and an ordinary linked cell holds
	 * user data there, not metadata.
	 *
	 * @param {ASTNode} ast
	 * @returns {Instruction}
	 */
	emitMemspNear(ast) {
		if (!ast.arguments || ast.arguments.length !== 2) {
			throw new InternalGenerationFailure('memsp_near() needs a device and a position', ast);
		}
		const result = new Instruction();
		const returner = this.getTempVariable();
		const returningSymbol = this.getTempSymbol(this.semantic.getTypeInfo('near* void'));
		returningSymbol.isNearPointer = true;
		/*
		A pointer is `X_block` / `X_pos` and `_block` must be a NUMBER: pointers
		are stored in memory, which only holds numbers. The building itself is
		an object, so it is turned into its link index first.
		*/
		const direct = this.staticDeviceLinkId(ast.arguments[0]);
		if (direct) {
			result.concat(InstructionBuilder.set(`${returner}_block`, direct));
		} else {
			const blockRef = this.visitAndRead(ast.arguments[0]);
			result.concat(blockRef);
			const helper = ensureMemspHelper(this.glob);
			if (!helper) throw new InternalGenerationFailure('memsp_near(): no memory helper', ast);
			result.concat(this.functionManagement.getFunctionCall(helper,
				new Map([['__memsp_dev', blockRef.instructionReturn]]), this.memory));
			result.concat(InstructionBuilder.set(`${returner}_block`, '__memsp_ret'));
		}
		// After the call, so that the helper cannot clobber it
		const posRef = this.visitAndRead(ast.arguments[1]);
		result.concat(posRef);
		const literalPos = this.literalAddressOf(posRef);
		if (literalPos !== null && literalPos < 0) {
			this.addError(`memsp_near(): the slot must not be negative (got ${literalPos})`,
				ast.arguments[1]?.location ?? ast.location);
			return new Instruction();
		}
		result.concat(InstructionBuilder.set(`${returner}_pos`, posRef.instructionReturn));
		result.concat(this.writeSymbol(returningSymbol, returner));
		result.instructionReturn = returningSymbol.getAssemblySymbol();
		result.setAttribute('isPointer', true);
		result.setAttribute('isNearPointer', true);
		return result;
	}

	/**
	 * A compile-time literal argument, or null.
	 *
	 * Only a literal (and a negated literal) is folded here; turning an
	 * arbitrary expression into a constant is the AST optimizer's job.
	 * @param {ASTNode?} node
	 * @returns {number|null}
	 */
	literalNumericArgument(node) {
		if (!node) return null;
		if (node.type === 'NumericLiteral') {
			const value = Number(node.value);
			return Number.isFinite(value) ? value : null;
		}
		if (node.type === 'UnaryExpression' && node.operator === '-'
			&& node.argument?.type === 'NumericLiteral') {
			const value = Number(node.argument.value);
			return Number.isFinite(value) ? -value : null;
		}
		return null;
	}

	/**
	 * `(shared T*)memsp(bank, literal)`.
	 *
	 * Unlike an ordinary cast, this can be resolved completely at compile
	 * time: `memsp` already computed the landing block and slot, and a literal
	 * address makes both static. The result is a normal shared pointer with a
	 * BUILDING in `_block` (not a bare stable id), so every later use keeps the
	 * same representation; serialization to memory still writes the stable id.
	 *
	 * The landing block must be shared. A private landing is rejected here:
	 * letting it through would hand another processor an address it must not
	 * reach.
	 *
	 * @param {ASTNode} sourceNode
	 * @param {TypeInfo} target
	 * @param {VariableRet} value
	 * @returns {VariableRet|null} null when the node is not memsp/memsp_near
	 */
	sharedMemspValue(sourceNode, target, value) {
		if (!['FunctionCall', 'BuiltinCall'].includes(sourceNode?.type)) return null;
		const name = sourceNode.functionName;
		if (name !== 'memsp' && name !== 'memsp_near') return null;
		const location = sourceNode.location ?? null;
		if (name === 'memsp_near') {
			this.addError('memsp_near() returns a near pointer tied to one '
				+ 'building, so it cannot become a shared pointer. Use memsp() '
				+ 'with a shared memory block instead',
				location, { code: 'E_SHARED_POINTER_NEAR' });
			return value.get();
		}
		const blocks = this.memory?.memoryBlocks ?? [];
		const configured = this.configuredMemoryBlockOf(sourceNode.arguments?.[0]);
		if (!configured) {
			this.addError('a shared memsp() must start from a configured memory '
				+ 'block: only those have a program-level stable id',
				location, { code: 'E_SHARED_POINTER_DYNAMIC_TARGET' });
			return value.get();
		}
		const literal = this.literalNumericArgument(sourceNode.arguments?.[1]);
		if (literal === null) {
			this.addError('a shared memsp() needs a literal address: a run-time '
				+ 'address may land in a private block, so its stable id is not '
				+ 'known while compiling',
				location, { code: 'E_SHARED_POINTER_DYNAMIC_TARGET' });
			return value.get();
		}
		const landing = this.flatMemspLanding(configured.index, literal, blocks);
		if (!landing) {
			// The memsp() call itself has already reported the out-of-range
			// address; do not pile a second diagnostic on it.
			return value.get();
		}
		const block = blocks[landing.index];
		if (block.role !== 'shared') {
			this.addError(`a shared pointer cannot land in the private memory `
				+ `block '${block.name}': mark that block shared, or start from `
				+ `a shared block with a smaller address`,
				location, { code: 'E_SHARED_POINTER_PRIVATE_BLOCK' });
			return value.get();
		}
		const result = this.glob.tmp(target, 'pointer');
		return new RefPointerRet(this.glob, [
			value.instructions,
			InstructionBuilder.set(`${result}_block`, block.name),
			InstructionBuilder.set(`${result}_pos`, String(landing.pos))
		], result, target, true, block.name, true);
	}

	/**
	 * `memsp(bank, addr)`: a FAR pointer into the compiler's flat memory space,
	 * starting at the configured block `bank`. `addr = 0` is that block's first
	 * usable slot; later addresses continue into the following blocks.
	 *
	 * @param {ASTNode} ast
	 * @returns {Instruction}
	 */
	emitMemspFar(ast) {
		if (!ast.arguments || ast.arguments.length !== 2) {
			throw new InternalGenerationFailure('memsp() needs a memory block and an address', ast);
		}
		const blocks = this.memory?.memoryBlocks ?? [];
		if (blocks.length === 0) {
			this.addError('memsp() needs at least one configured memory block: link a '
				+ 'memory cell, or use memsp_near() for a building of its own', ast.location);
			return new Instruction();
		}
		const result = new Instruction();
		const returner = this.getTempVariable();
		const returningSymbol = this.getTempSymbol(this.semantic.getTypeInfo('void*'));
		/*
		`memsp` no longer walks the block chain. Mark the value near-like so
		pointer arithmetic only moves the offset; the TYPE stays `void*` so
		`(shared T*)memsp(...)` and ordinary conversions keep working.
		*/
		returningSymbol.isNearPointer = true;
		result.setAttribute('isNearPointer', true);
		result.setAttribute('relevantSymbol', returningSymbol);
		result.setAttribute('relevantSymbolRead', returningSymbol);
		const configured = this.configuredMemoryBlockOf(ast.arguments[0]);
		if (!configured && this.staticAutoDeviceOf(ast.arguments[0])) {
			this.addError(`memsp() starts from a configured memory block, but `
				+ `'${ast.arguments[0].name}' is not one of: ${blocks.map(block => block.name).join(', ')}. `
				+ `Use memsp_near() for a raw slot in an arbitrary linked building.`,
				ast.arguments[0].location ?? ast.location);
			return new Instruction();
		}

		let blockOperand = null;
		if (configured) {
			blockOperand = `${configured.block.name}_id`;
		} else {
			const blockRef = this.visitAndRead(ast.arguments[0]);
			result.concat(blockRef);
			const helper = ensureMemspHelper(this.glob);
			if (!helper) throw new InternalGenerationFailure('memsp(): no memory helper', ast);
			result.concat(this.functionManagement.getFunctionCall(helper,
				new Map([['__memsp_dev', blockRef.instructionReturn]]), this.memory));
			/*
			The chain metadata only exists for configured blocks, so anything
			else must be refused before the walk reads slot 1/2 of a user cell.
			*/
			result.concat(InstructionBuilder.set(`${returner}_block`, '__memsp_ret'));
			blockOperand = `${returner}_block`;
			result.concat(this.emitMemspBlockCheck(blockOperand, blocks));
		}

		// After any helper call, so that it cannot clobber the address.
		const addrRef = this.visitAndRead(ast.arguments[1]);
		result.concat(addrRef);
		const literal = this.literalAddressOf(addrRef);
		if (literal !== null) {
			if (literal < 0) {
				this.addError(`memsp(): the address must not be negative (got ${literal})`,
					ast.arguments[1]?.location ?? ast.location);
				return new Instruction();
			}
			if (configured) {
				const landing = this.flatMemspLanding(configured.index, literal, blocks);
				if (!landing) {
					const usable = Number(configured.block.size) - this.memory.reservedSize;
					this.addError(`memsp(): address ${literal} is past the end of block `
						+ `'${configured.block.name}' (${Math.max(0, usable)} usable cells); `
						+ `use the next block explicitly`,
						ast.arguments[1]?.location ?? ast.location);
					return new Instruction();
				}
				const target = blocks[landing.index];
				result.concat(InstructionBuilder.set(`${returner}_block`, `${target.name}_id`));
				result.concat(InstructionBuilder.set(`${returner}_pos`, String(landing.pos)));
				result.concat(this.writeSymbol(returningSymbol, returner));
				result.instructionReturn = returningSymbol.getAssemblySymbol();
				result.setAttribute('isPointer', true);
				return result;
			}
			/*
			A dynamic starting block is still one block: the address is its
			usable-area offset, not a walk across the chain.
			*/
			result.concat(InstructionBuilder.set(`${returner}_block`, blockOperand));
			result.concat(InstructionBuilder.set(`${returner}_pos`,
				String(this.memory.reservedSize + literal)));
		} else {
			/*
			`__pointerForward` treats a negative step as "do nothing", which
			would silently turn `memsp(bank, i - 1)` into `memsp(bank, 0)`.
			*/
			const ok = InstructionBuilder.jump('{memsp_addr_ok}', 'greaterThanEq',
				addrRef.instructionReturn, 0);
			result.concat(ok);
			result.concat(InstructionBuilder.set('__error', '"memsp: negative address"'));
			result.concat(InstructionBuilder.stop());
			result.concat(new InstructionReferrer(ok, 'memsp_addr_ok'));
			result.concat(InstructionBuilder.set(`${returner}_block`, blockOperand));
			result.concat(InstructionBuilder.set(`${returner}_pos`,
				String(this.memory.reservedSize)));
			/*
			No range check at run time: like C pointer arithmetic, an address
			that leaves the starting block is undefined. The value simply
			advances the offset.
			*/
			result.concat(InstructionBuilder.op('add', `${returner}_pos`,
				`${returner}_pos`, addrRef.instructionReturn));
		}
		result.concat(this.writeSymbol(returningSymbol, returner));
		result.instructionReturn = returningSymbol.getAssemblySymbol();
		result.setAttribute('isPointer', true);
		return result;
	}

	/**
	 * Emit `jump ok equal <operand> bankN_id` for every configured block, with
	 * an `__error` path when none matches.
	 *
	 * @param {string} operand
	 * @param {{name: string}[]} blocks
	 * @returns {Instruction}
	 */
	emitMemspBlockCheck(operand, blocks) {
		const result = new Instruction();
		const jumps = blocks.map(block =>
			InstructionBuilder.jump('{memsp_block_ok}', 'equal', operand, `${block.name}_id`));
		jumps.forEach(jump => result.concat(jump));
		result.concat(InstructionBuilder.set('__error', '"memsp: not a configured memory block"'));
		result.concat(InstructionBuilder.stop());
		jumps.forEach(jump => result.concat(new InstructionReferrer(jump, 'memsp_block_ok')));
		return result;
	}

	/**
	 * Map a single-block `memsp` address onto its starting block and a raw
	 * slot inside it.
	 *
	 * @param {number} startIndex
	 * @param {number} address
	 * @param {{name: string, size: number}[]} blocks
	 * @returns {{index: number, pos: number}?}
	 */
	flatMemspLanding(startIndex, address, blocks) {
		const reserved = this.memory?.reservedSize ?? 4;
		const block = blocks?.[startIndex] ?? null;
		if (!block) return null;
		const usable = Number(block.size) - reserved;
		if (!Number.isFinite(usable) || usable <= 0) return null;
		/*
		`memsp` is a single-block raw address: it does not walk into the next
		block. Addresses are relative to the starting block's usable area, so
		the landing block is always the starting block.
		*/
		if (!Number.isFinite(address) || address < 0 || address >= usable) return null;
		return { index: startIndex, pos: address + reserved };
	}

	/**
	 * The numeric value an already-generated operand carries, when it is a
	 * literal with no instructions behind it.
	 *
	 * @param {Instruction|import('./mindcInfrastructure.js').VariableRet} value
	 * @returns {number?}
	 */
	literalAddressOf(value) {
		if (!value) return null;
		if ((value.instructions?.length ?? 0) > 0) return null;
		const text = String(value.instructionReturn ?? value.name ?? '').trim();
		if (!/^-?\d+(?:\.0+)?$/.test(text)) return null;
		return Number(text);
	}

	/**
	 * Whether a `memcpy`-style argument is a near pointer.
	 *
	 * @param {ASTNode?} node
	 * @param {any} [value]
	 * @returns {boolean}
	 */
	isNearPointerExpression(node, value = null) {
		const type = node?.dataType ?? null;
		if (type && type.isTypeInfo && type.kind === 'pointer'
			&& type.isNear?.() === true) {
			return true;
		}
		return value?.getAttribute?.('isNearPointer') === true;
	}

	/**
	 * The `(block operand, position register)` pair `memcpy` has to hand its
	 * helper, together with the address space the helper must walk.
	 *
	 * A building-backed pointer (`&arr[i]` on a fixed array) keeps the
	 * BUILDING in `_block`; the ordinary helper starts with `getlink`, so
	 * handing it the building would ask `getlink` for a link index it never
	 * had. The pointer's own storage name converts it (`bank1` -> `bank1_id`),
	 * exactly as storing the pointer into memory does.
	 *
	 * A SHARED pointer is serialized as a program-level stable id. A
	 * building-backed shared pointer becomes a constant when its block is
	 * statically known, or a run-time `buildingToStableId` conversion
	 * otherwise; a pointer already stored in shared memory already holds the
	 * stable id. The shared helper maps it back to this processor's building.
	 *
	 * @param {any} value
	 * @param {ASTNode?} node
	 * @returns {{block: string, pos: string, kind: 'ordinary'|'near'|'shared', prefix?: Instruction}}
	 */
	memcpyPointerOperand(value, node) {
		const type = node?.dataType ?? value?.type ?? null;
		const kind = this.memcpyPointerKind(node, value);
		const pointer = ExportRet(this.glob, value, type);
		if (pointer instanceof PointerRet) {
			const pos = `${pointer.name}_pos`;
			if (kind === 'shared') {
				if (pointer.blockIsBuilding) {
					if (pointer.buildingAlias) {
						const id = stableIdOfBlock(this.glob, pointer.buildingAlias);
						if (id > 0) return { block: String(id), pos, kind };
					}
					const temp = this.getTempSymbol(this.semantic.getTypeInfo('int'));
					const target = temp.getAssemblySymbol();
					return {
						block: target, pos, kind,
						prefix: buildingToStableId(this.glob,
							`${pointer.name}_block`, target)
					};
				}
				if (type && ['array', 'struct', 'union'].includes(type.kind)) {
					return this.memcpyStorageOperand(pointer.name, type);
				}
				/*
				Not building-backed: a shared pointer stored in a slot holds
				the stable id itself, so it needs no conversion here.
				*/
				return { block: `${pointer.name}_block`, pos, kind };
			}
			return { block: pointer.storageBlockName(), pos, kind };
		}
		const name = value?.instructionReturn ?? value?.name ?? 'null';
		if (kind === 'shared' && type
			&& ['array', 'struct', 'union'].includes(type.kind)) {
			return this.memcpyStorageOperand(name, type);
		}
		return { block: `${name}_block`, pos: `${name}_pos`, kind };
	}

	/**
	 * The address space of a `memcpy` operand.
	 *
	 * `near` is checked first because a near pointer is also a numeric local
	 * address; its defining property is that it must not follow a chain.
	 *
	 * @param {ASTNode?} node
	 * @param {any} [value]
	 * @returns {'ordinary'|'near'|'shared'}
	 */
	memcpyPointerKind(node, value = null) {
		if (this.isNearPointerExpression(node, value)) return 'near';
		const type = node?.dataType ?? value?.type ?? null;
		if ((value?.sharedAddress === true) || isSharedPointerType(type)
			|| isSharedStorageType(type)) {
			return 'shared';
		}
		return 'ordinary';
	}

	/**
	 * A `memcpy` operand for an OBJECT's storage (a struct or array symbol).
	 * Its `_block` is a local link id even when the object lives in a shared
	 * block, so a shared operand has to be converted to a stable id before the
	 * helper sees it.
	 *
	 * @param {string} name
	 * @param {any} type
	 * @returns {{block: string, pos: string, kind: 'ordinary'|'shared', prefix?: Instruction}}
	 */
	memcpyStorageOperand(name, type) {
		const kind = isSharedStorageType(type) ? 'shared' : 'ordinary';
		if (kind !== 'shared') {
			return { block: `${name}_block`, pos: `${name}_pos`, kind };
		}
		const temp = this.getTempSymbol(this.semantic.getTypeInfo('int'));
		const target = temp.getAssemblySymbol();
		return {
			block: target, pos: `${name}_pos`, kind,
			prefix: localIdToStableId(this.glob, `${name}_block`, target)
		};
	}

	/**
	 * A `memcpy` operand for an address pair that is already in a register
	 * (`X_block` / `X_pos`) rather than an object's storage.
	 *
	 * @param {string} name
	 * @param {'ordinary'|'near'|'shared'} kind
	 * @param {boolean} [blockIsBuilding=true]
	 * @param {string?} [buildingAlias=null]
	 * @returns {{block: string, pos: string, kind: string, prefix?: Instruction}}
	 */
	memcpyAddressOperand(name, kind, blockIsBuilding = true, buildingAlias = null) {
		const pos = `${name}_pos`;
		if (kind !== 'shared') {
			if (!blockIsBuilding) return { block: `${name}_block`, pos, kind };
			return {
				block: buildingAlias ? `${buildingAlias}_id` : `${name}_block`,
				pos, kind
			};
		}
		if (!blockIsBuilding) {
			/*
			A shared pointer read from a slot already holds the stable id;
			there is nothing to convert.
			*/
			return { block: `${name}_block`, pos, kind };
		}
		if (buildingAlias) {
			const id = stableIdOfBlock(this.glob, buildingAlias);
			if (id > 0) return { block: String(id), pos, kind };
		}
		const temp = this.getTempSymbol(this.semantic.getTypeInfo('int'));
		const target = temp.getAssemblySymbol();
		return {
			block: target, pos, kind,
			prefix: buildingToStableId(this.glob, `${name}_block`, target)
		};
	}


	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {string | null} [contentTypeGiven=null]
	 * @param {boolean} [strict=false] 
	 * @return {Instruction}
	 */
	implicitToContent(node, contentTypeGiven = null, strict = false) {
		let result, temporary;
		let contentType = contentTypeGiven;
		const special = ['item_t', 'liquid_t', 'unit_t', 'block_t'];
		const referrer = typeName => typeName.slice(0, typeName.length - 2);
		if (node.type === 'Identifier' && node.name[0] === '@') {
			return new Instruction([], node.name, new Map([['disallowReplacement', true]]));
		}
		if (node.dataType) {
			if (!contentType && special.includes(node.dataType.name)) {
				contentType = referrer(node.dataType.name);
			}
			switch (node.dataType.name) {
				// These types are actually stored in integral form
				case 'int':
					if (strict) break;
					// Otherwise passthrough!
				case 'item_t': case 'liquid_t': case 'unit_t': case 'block_t':
					return this.implicitToContentRaw(this.visitAndRead(node), contentType);
					break;
			}
		}
		return this.visitAndRead(node);
	}

	implicitToBoolean(node) {
		if (!node.dataType || node.dataType.name !== 'bool') {
			let result = this.visitAndRead(node);
			let temporary = this.getTempSymbol(this.semantic.getTypeInfo('bool'));
			if (this.targetVersion >= 152) {
				result.concat(this.operatesWrite(
					InstructionBuilder.select('{op_write}', 'equal', result.instructionReturn, '0', 'false', 'true'),
					temporary
				));
			} else {
				result.concat(this.writeSymbol(temporary, 'false'));
				let jumper = this.operatesWith(
					InstructionBuilder.jump('{equal_end}', 'equal', '0', '{opw}'),
					result
				);
				result.concat(jumper);
				result.concat(this.writeSymbol(temporary, 'true'));
				result.concat(new InstructionReferrer(jumper, 'equal_end', 0));
			}
			result.set_returns(temporary);
			return result;
		} else {
			return this.visitAndRead(node);
		}
	}

	/**
	 * Whether a type is the compiler's `bool`.
	 * @param {TypeInfo?} type
	 * @returns {boolean}
	 */
	isBoolType(type) {
		return !!type && type.name === 'bool';
	}

	/**
	 * The truth value of a compile-time immediate operand, or `null` when it
	 * is not known (`@copper` and other handles fall into that group).
	 * @param {any} text
	 * @returns {boolean?}
	 */
	booleanLiteralOf(text) {
		const value = String(text ?? '');
		if (value === 'true') return true;
		if (value === 'false' || value === 'null') return false;
		if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value) !== 0;
		return null;
	}

	/**
	 * Turn a value into the 0/1 form a `bool` slot must hold.
	 *
	 * Used where the destination is memory or where the caller only has a
	 * `VariableRet` operand: the result is a value whose own instructions
	 * produce 0/1. A bool-typed source is already normalised and comes back
	 * unchanged; a numeric immediate is folded at compile time; everything
	 * else becomes `op notEqual <temp> <value> 0`.
	 *
	 * Register destinations should prefer `BoolRet.set`, which writes the
	 * `notEqual` directly into the destination instead of a temporary.
	 *
	 * @param {VariableRet} value
	 * @param {TypeInfo?} [sourceType]
	 * @returns {VariableRet}
	 */
	normalizeBoolValue(value, sourceType = null) {
		const boolType = this.semantic.getTypeInfo('bool');
		const type = sourceType ?? value?.type ?? null;
		if (!value || (type && type.name === 'bool')) return value;
		const source = value instanceof VariableRet
			? value
			: ExportRet(this.glob, value, type ?? this.semantic.getTypeInfo('int'));
		if (source instanceof ImmediateRet) {
			const truth = this.booleanLiteralOf(source.instructionReturn);
			if (truth !== null) {
				return new ImmediateRet(this.glob, truth ? 'true' : 'false', boolType);
			}
		}
		return source.convertTo(boolType);
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {boolean} requireOpposite Whether the result is 'opposed'
	 * @returns {Instruction}
	 * @remarks This returns a **segment** (like `equal a b`).
	 */
	visitToCondition(node, requireOpposite) {
		const comparerTranslation = new Map([['==', 'equal'], ['!=', 'notEqual'], ['<', 'lessThan'], ['>', 'greaterThan'], ['<=', 'lessThanEq'], ['>=', 'greaterThanEq']]);
		const oppositeTranslation = new Map([['==', 'notEqual'], ['!=', 'equal'], ['<', 'greaterThanEq'], ['>', 'lessThanEq'], ['<=', 'greaterThan'], ['>=', 'lessThan']]);
		if (node.type === 'BinaryExpression' && comparerTranslation.has(node.operator)) {
			const evaluatingKinds = ['pointer', 'array'];
			const leftIsPointer = node.left.dataType && evaluatingKinds.includes(node.left.dataType.kind);
			const rightIsPointer = node.right.dataType && evaluatingKinds.includes(node.right.dataType.kind);
			if (!(leftIsPointer || rightIsPointer)) {
				return this.operatesReads(
					[this.visit(node.left), this.visit(node.right)],
					new Instruction([], `${requireOpposite ? oppositeTranslation.get(node.operator) : comparerTranslation.get(node.operator)} {op_r0} {op_r1}`,
					new Map([['disallowReplacement', true]]))
				);
			}
		}
		let result = this.implicitToBoolean(node);
		result.instructionReturn = `${requireOpposite ? 'equal' : 'notEqual'} ${result.instructionReturn} false`;
		return result;
	}

	/**
	 * The text a string valued expression stands for, when it is known here.
	 *
	 * @param {ASTNode?} node
	 * @returns {string?} null when it is not a compile time string
	 */
	staticStringOf(node) {
		if (!node) return null;
		if (node.type === 'StringLiteral') return String(node.value ?? '');
		return null;
	}

	/**
	 * Joining two strings that are not both compile time constants.
	 *
	 * This is the entry point for a run time concatenation: the machine
	 * language has no instruction for it today, so for now it is reported as
	 * an error. Keeping it separate means the rest of the generator never has
	 * to know how (or whether) strings can be joined.
	 *
	 * @param {ASTNode} node The `+` expression
	 * @returns {Instruction}
	 */
	emitRuntimeStringConcat(node) {
		/*
		The position is given to addError on its own, the way the rest of the
		compiler does it, so that the front end can place the marker instead of
		having to read the coordinates out of the text.
		*/
		this.addError(
			`Cannot concatenate these strings: only string literals can be joined, ` +
			`because the target language has no run time concatenation`,
			node?.location ?? null);
		return new Instruction();
	}

	/**
	 * Whether an operand can be evaluated unconditionally.
	 *
	 * Only used to decide between `op land` / `op or` and a real branch: when
	 * both sides are this, evaluating both is harmless and shorter.
	 *
	 * @param {ASTNode?} node
	 * @returns {boolean}
	 */
	isCheapAndPure(node) {
		const seen = new Set();
		/*
		Whitelist, not blacklist: an INLINED function body is often a
		compound/statement-expression whose assignments live in `statements`,
		which the old walk did not visit. Anything not known pure is treated as
		impure, so a call that was inlined still short-circuits correctly.
		*/
		const pureTypes = new Set([
			'NumericLiteral', 'StringLiteral', 'CharacterLiteral', 'NullLiteral',
			'Identifier', 'BinaryExpression', 'LogicalExpression', 'UnaryExpression',
			'ConditionalExpression', 'CastExpression'
		]);
		const walk = n => {
			if (!n || typeof n !== 'object' || seen.has(n)) return true;
			seen.add(n);
			if (!pureTypes.has(n.type)) return false;
			// A call may do anything, including something that must be skipped
			if (n.type === 'FunctionCall' || n.type === 'BuiltinCall') return false;
			if (n.type === 'AssignmentExpression') return false;
			if (n.type === 'UnaryExpression'
				&& ['++', '--', '&', '*'].includes(n.operator)) return false;
			if (n.type === 'Identifier') {
				if (typeof n.name === 'string' && n.name[0] === '@') return false;
				if (n.symbol && (n.symbol.isVolatile || n.symbol.isRemote
					|| n.symbol.accessThroughPointer)) return false;
			}
			if (n.symbol && (n.symbol.isVolatile || n.symbol.isRemote)) return false;
			const keys = ['children', 'left', 'right', 'argument', 'expression', 'operand',
				'test', 'consequent', 'alternate', 'arguments', 'callee', 'object', 'property'];
			for (const key of keys) {
				const child = n[key];
				if (Array.isArray(child)) {
					if (!child.every(walk)) return false;
				} else if (child && typeof child === 'object') {
					if (!walk(child)) return false;
				}
			}
			return true;
		};
		return walk(node);
	}

	/**
	 * `a && b` / `a || b` with the right hand side evaluated only if needed.
	 *
	 * The result goes into a temporary SYMBOL, not a register: the two sides
	 * may themselves contain calls, and a register would not survive them.
	 *
	 * @param {BinaryExpressionNode} node
	 * @returns {Instruction}
	 */
	emitShortCircuitLogical(node) {
		const type = node.dataType ?? this.semantic.getTypeInfo('bool');
		const temp = this.getTempSymbol(type);
		const target = temp.getAssemblySymbol();
		/*
		`visitAndRead` is required here: `visit` hands back a value-class object
		for a member/subscript, and writing that into the temporary emitted
		`set ... [object Object]`.
		*/
		const assigns = value => this.writeSymbol(temp,
			ExportRet(this.glob, this.visitAndRead(value), value.dataType));
		/*
		`&&`: when the left side is false the answer is false, so skip.
		`||`: when the left side is true the answer is true, so skip.
		Either way the value left in `target` is normalised to 0/1 below.
		*/
		const jumper = InstructionBuilder.jump('{logical_end}',
			node.operator === '&&' ? 'equal' : 'notEqual', target, 'false');
		const result = new Instruction([
			assigns(node.left),
			jumper,
			assigns(node.right),
			// C's `&&`/`||` yield 0 or 1, not the operand's own value
			InstructionBuilder.op('notEqual', target, target, 'false'),
			new InstructionReferrer(jumper, 'logical_end')
		]);
		result.instructionReturn = target;
		return result;
	}

	/**
	 * 
	 * @param {BinaryExpressionNode} node 
	 * @remark MUST CONSIDER: Clear up temporary staff in general expression processor
	 * @bug Notice: pointer access for recursive functions might result in errors
	 */
	visitBinaryExpression(node) {
		const glob = this.glob;
		if (node.getAttribute('disposeReturn')) {
			return new Instruction([
				this.visit(node.left),
				this.visit(node.right)
			]);
		}

		const operatorTranslation = new Map([['+', 'add'], ['-', 'sub'], ['*', 'mul'], ['/', 'div'], ['%', 'mod'], ['|', 'or'], ['||', 'or'], ['&', 'and'], ['&&', 'land'], ['^', 'xor'], ['<<', 'shl'], ['>>', 'shr'], ['==', 'equal'], ['!=', 'notEqual'], ['<', 'lessThan'], ['>', 'greaterThan'], ['<=', 'lessThanEq'], ['>=', 'greaterThanEq']]);
		if (!operatorTranslation.has(node.operator)) {
			this.addWarning('Going to assignment through binary expression:', node);
			return this.visitAssignmentExpression(node);
		}
		const op = operatorTranslation.get(node.operator);

		/*
		`char` is a STRING here, so `+` joins texts. There is no instruction
		that joins two strings while running, so only two literals can be
		joined -- at compile time. Anything else goes to
		`emitRuntimeStringConcat`, which is where a future run time version
		belongs.
		*/
		const isStringType = t => !!t && t.name === 'string_t';
		if (node.operator === '+' && (isStringType(node.left?.dataType) || isStringType(node.right?.dataType))) {
			const leftText = this.staticStringOf(node.left);
			const rightText = this.staticStringOf(node.right);
			if (leftText !== null && rightText !== null) {
				return new Instruction([], `"${leftText}${rightText}"`,
					new Map([['disallowReplacement', true]]));
			}
			return this.emitRuntimeStringConcat(node);
		}

		/*
		`&&` and `||` must NOT evaluate the right hand side when the left one
		already decides the answer. Both sides are evaluated anyway when both
		are plain and free of side effects -- then短路与否 is the same thing,
		and one instruction is cheaper than the branch.

		`||` is special: its one-instruction form is the BITWISE `or`, which
		only implements logical OR when both operands are 0/1 (bool). Integer
		operands are normalised below. A FLOAT operand would be truncated by
		`or` first (`0.5 | 0.5` is 0), so it takes the branch form instead.
		*/
		const cheapLogical = this.isCheapAndPure(node.left) && this.isCheapAndPure(node.right);
		const floatLike = t => !!t && (t.name === 'float' || t.name === 'double');
		const floatOr = node.operator === '||'
			&& (floatLike(node.left.dataType) || floatLike(node.right.dataType));
		if ((node.operator === '&&' || node.operator === '||')
			&& (!cheapLogical || floatOr)) {
			return this.emitShortCircuitLogical(node);
		}
		// Evaluate both sides (they may well contain calls, so every operand ends up
		// in its own temporary symbol -- see `arithmetic()`).
		let left = ExportRet(glob, this.visit(node.left), node.left.dataType);
		let right = ExportRet(glob, this.visit(node.right), node.right.dataType);

		/*
		item_t / liquid_t / unit_t / block_t and content_t can be mixed, but the VM
		cannot compare them directly: the "typed" side has to be looked up into a
		content first.
		*/
		const contentCategory = t => (t && SPECIAL_CONTENT_TYPES.includes(t.name))
			? contentTypeOf(t.name) : null;
		const lcat = node.left.dataType ? (node.left.dataType.name === 'content_t' ? 2
			: (SPECIAL_CONTENT_TYPES.includes(node.left.dataType.name) ? 1 : 0)) : 0;
		const rcat = node.right.dataType ? (node.right.dataType.name === 'content_t' ? 2
			: (SPECIAL_CONTENT_TYPES.includes(node.right.dataType.name) ? 1 : 0)) : 0;
		if (lcat !== rcat && lcat !== 0 && rcat !== 0) {
			const contentType = this.semantic.getTypeInfo('content_t');
			if (lcat === 1) {
				left = left.convertTo(contentType, contentCategory(node.left.dataType));
			} else {
				right = right.convertTo(contentType, contentCategory(node.right.dataType));
			}
		}

		let result = arithmetic(glob, op, left, right, node.dataType);

		/*
		`&&` uses `land`, which always answers 0/1. `||` uses the bitwise
		`or`: for two `bool` operands (already 0/1) that is the answer, but
		for integers it returns the raw OR -- `1 || 2` became 3, while C
		requires 1. Normalise the non-bool case. The operands are cheap and
		pure here, so no short-circuit semantics are lost.
		*/
		if (node.operator === '||'
			&& !(this.isBoolType(node.left.dataType) && this.isBoolType(node.right.dataType))) {
			result = new BoolRet(glob, [
				result.instructions,
				InstructionBuilder.op('notEqual', result.instructionReturn,
					result.instructionReturn, 0)
			], result.instructionReturn, node.dataType ?? this.semantic.getTypeInfo('bool'), true);
		}

		// The VM's `div` is a floating point division: integers need an explicit floor.
		if (node.operator === '/' && node.dataType
			&& this.semantic.isTypeCompatibleForAny(node.dataType, ['int', 'long', 'signed', 'unsigned', 'bool'], true)) {
			result = this.applyFloor(result, node.dataType, node);
		}
		return result;
	}

	/**
	 * 
	 * @param {CastExpression} node 
	 * @todo
	 */
	/**
	 * 
	 * @param {CastExpression} node 
	 * @returns {VariableRet}
	 * @remark Only conversions the Mindustry VM cannot do on its own are emitted;
	 *         everything else is a no-op that just changes the static type.
	 */
	visitCastExpression(node) {
		if (node.getAttribute?.('isCompoundLiteral') === true) {
			return this.visitCompoundLiteral(node);
		}
		const glob = this.glob;
		if (node.getAttribute('disposeReturn')) {
			return this.visit(node.expression);
		}
		const target = node.dataType;
		const source = node.expression;
		const sourceType = source ? source.dataType : null;

		/*
		`(volatile T)x` converts nothing: it only demands that the result lives in
		memory. For an identifier that means "use the variable itself" (its in-memory
		reference), so that later reads and writes really go through the memory cell.
		*/
		if (target && (target.qualifiers ?? []).indexOf('volatile') !== -1) {
			if (source && source.type === 'Identifier') {
				if (source.name.length > 0 && source.name[0] === '@') {
					return new ImmediateRet(glob, source.name, target, true);
				}
				const symbol = this.currentScope.lookup(source.name);
				if (!symbol) {
					throw new InternalGenerationFailure(`Unknown identifier ${source.name}`, source);
				}
				return symbolRef(glob, symbol);
			}
			// Not an identifier: whatever the expression produced has to stay in memory,
			// so do not convert it either.
			return ExportRet(glob, this.visit(source), sourceType);
		}

		let value = ExportRet(glob, this.visit(source), sourceType);
		return this.convertCastValue(value, sourceType, target, source);
	}

	/**
	 * Conversions the Mindustry VM cannot do implicitly. Shared by ordinary
	 * casts and scalar compound literals.
	 *
	 * @param {import('./mindcInfrastructure.js').VariableRet} value
	 * @param {import('./mindcSemantic.js').TypeInfo?} sourceType
	 * @param {import('./mindcSemantic.js').TypeInfo?} target
	 * @param {ASTNode?} sourceNode The expression being converted
	 * @returns {import('./mindcInfrastructure.js').VariableRet}
	 */
	convertCastValue(value, sourceType, target, sourceNode = null) {
		if (!target || !sourceType || this.semantic.isSameType(target, sourceType)) {
			return value.get();
		}

		const intType = this.semantic.getTypeInfo('int');
		const contentType = this.semantic.getTypeInfo('content_t');
		// pointer <-> int : the linear address has to be computed explicitly
		if (sourceType.kind === 'pointer' && target.name === 'int') {
			return value.convertTo(target);
		}
		if (this.semantic.isSameType(sourceType, intType) && target.kind === 'pointer') {
			return value.convertTo(target);
		}
		/*
		Pointer -> pointer across address spaces. `convertTo` used to return
		the same value whenever the two types had the same width, which
		quietly dropped the shared representation. The same-width fast path
		now leaves this conversion to the address-space branch.
		*/
		const sourceSpace = pointerAddressSpaceOf(sourceType);
		const targetSpace = pointerAddressSpaceOf(target);
		if (targetSpace === 'shared' && sourceNode) {
			const memspValue = this.sharedMemspValue(sourceNode, target, value);
			if (memspValue !== null) return memspValue;
		}
		if (sourceSpace && targetSpace && sourceSpace !== targetSpace) {
			try {
				return value.convertTo(target);
			} catch (error) {
				if (error instanceof InfrastructureNotImplementedExpection
					&& /private memory block/i.test(String(error.message))) {
					const match = String(error.message).match(/private memory block '([^']+)'/);
					this.reportSharedPointerPrivateBlock(sourceNode, match?.[1] ?? '?');
					return value.get();
				}
				if (error instanceof InfrastructureNotImplementedExpection
					&& isSharedPointerType(target)) {
					this.reportSharedPointerTarget(sourceNode);
					return value.get();
				}
				throw error;
			}
		}
		// float -> integer : truncate, unless the value is already integral
		if (['float', 'double'].includes(sourceType.name)) {
			if (this.semantic.isIntegerType(target.name)
				&& this.isProvablyIntegralExpression(sourceNode)) {
				return value.get();
			}
			return value.convertTo(target);
		}
		// -> bool
		if (this.semantic.isSameType(target, this.semantic.getTypeInfo('bool'))) {
			return value.convertTo(target);
		}
		// content types <-> numeric ids
		if (this.semantic.isTypeCompatibleForAny(sourceType, [...SPECIAL_CONTENT_TYPES, 'content_t'], true)
			&& this.semantic.isTypeCompatibleForAny(target, [...SPECIAL_CONTENT_TYPES, 'int'], true)) {
			return value.convertTo(target);
		}
		if (this.semantic.isTypeCompatibleForAny(sourceType, [...SPECIAL_CONTENT_TYPES, 'int'], true)
			&& this.semantic.isSameType(contentType, target)) {
			return value.convertTo(target, contentTypeOf(sourceType.name));
		}
		return value.get();
	}

	/**
	 * Standard compound literal `(type){...}`.
	 *
	 * Scalar literals are converted like any cast and need no object unless their
	 * address is taken. Aggregates have a hidden `__compound_N` symbol; this
	 * method emits its initialization and returns a reference to that symbol, so
	 * member access, subscripting, assignment and calls all see a real object.
	 *
	 * @param {CastExpression} node
	 * @returns {import('./mindcInfrastructure.js').VariableRet}
	 */
	visitCompoundLiteral(node) {
		const glob = this.glob;
		const target = node.dataType;
		const list = node.expression;
		const symbol = node.compoundSymbol ?? null;

		if (!symbol) {
			const child = list?.children?.[0] ?? null;
			if (!child) return new ImmediateRet(glob, '0', target);
			const sourceType = child.dataType ?? this.semantic.getExpressionType(child);
			const value = ExportRet(glob, this.visit(child), sourceType);
			return this.convertCastValue(value, sourceType, target, child);
		}

		const initialization = new Instruction();
		const kind = target?.kind ?? null;
		/*
		A file-scope compound literal object has no function prologue to give
		it an address. Emit the block/offset setup the way a global declarator
		does, before anything reads the object.
		*/
		if (symbol.isGlobal && symbol.memoryLocation) {
			/*
			The live data address goes in `X_block` / `X_pos`; only an
			unallocated local keeps its address in `X.__pointer`.
			*/
			const addressTarget = symbol.getAssemblySymbol();
			initialization.concat(symbol.memoryLocation.getAssignmentInstruction(
				addressTarget, kind === 'array' && !!this.arrayNativeBlockOf(symbol)));
		}
		/*
		A local object is given a stack slot by the function prologue, but an
		initializer list assembles its value in a scratch space because that is
		how declaration initializers work. Copy the finished value into the
		object's own slot. A file-scope object already wrote directly into its
		allocation (`memoryLocation`), so there is nothing to copy.
		*/
		const ownsStorage = list?.symbol?.memoryLocation != null;
		if (kind === 'struct' || kind === 'union') {
			const initialized = this.visitInitializerList(list);
			initialization.concat(initialized);
			if (target.isRegStruct()) {
				// Registry structs keep one register per member; copy them over.
				initialization.concat(this.copyStruct(symbol.getAssemblySymbol(),
					initialized.instructionReturn ?? 'null', target, target));
			} else if (!ownsStorage && initialized.instructionReturn) {
				const copyTarget = symbol.accessThroughPointer
					? `${symbol.getAssemblySymbol()}.__pointer`
					: symbol.getAssemblySymbol();
				initialization.concat(this.copyStruct(copyTarget,
					initialized.instructionReturn, target, target));
			}
		} else if (kind === 'array') {
			const style = this.arrayStyleFor(symbol);
			if (style && style.type !== 'traditional' && !symbol.memoryLocation) {
				list.setAttribute('embeddedInRepresentation', true);
				if (style.type !== 'encoded') {
					initialization.concat(this.initializeEmbeddedArray(symbol, style, list));
				}
			} else {
				const initialized = this.visitInitializerList(list);
				initialization.concat(initialized);
				if (!ownsStorage && initialized.instructionReturn && target.size > 0) {
					const targetOperand = this.memcpyStorageOperand(
						symbol.getAssemblySymbol(), target);
					initialization.concat(this.memory.outputMemcpyCall(
						targetOperand, initialized.instructionReturn,
						target.size, this.functionManagement));
				}
			}
		} else {
			const child = list?.children?.[0] ?? null;
			const sourceType = child?.dataType ?? null;
			let value = child
				? ExportRet(glob, this.visit(child), sourceType)
				: new ImmediateRet(glob, '0', target);
			value = this.convertCastValue(value, sourceType, target, child);
			initialization.concat(this.writeSymbol(symbol, value));
		}

		const reference = symbolRef(glob, symbol);
		/*
		The initialization belongs to the OBJECT, not to whatever temporary
		the surrounding expression puts it in. Without this, a declarator's
		`replace_variable` optimisation renames the copy target to the new
		variable and leaves the object uninitialised.
		*/
		reference.setAttribute('disallowReplacement', true);
		reference.setAttribute('isSymbolic', true);
		reference.setAttribute('compoundLiteralReference', true);
		reference.setAttribute('relevantSymbol', symbol);
		reference.setAttribute('relevantSymbolRead', symbol);
		if (initialization.instructions.length > 0) {
			reference.instructions = [
				...(reference.instructions ?? []),
				...initialization.instructions
			];
		}
		return reference;
	}

	/**
	 * 
	 * @param {AssignmentExpressionNode} node 
	 * @todo Make simple numeric operations simplified (direct operation through op, etc.)
	 * @todo Consider some "invaded operations." (e.g. Especially for arrays and structs:
	 * don't let the right side assign to a temporary symbol first.)
	 */
	/**
	 * 
	 * @param {AssignmentExpressionNode} node 
	 * @returns {VariableRet}
	 * @remark The LValue is evaluated exactly ONCE. That matters for code size and,
	 *         more importantly, for expressions with side effects such as `a[i()] += 1`.
	 * @remark Pointers are assigned by reference; ARRAYS are copied element by
	 *         element (the same loop `veccpy` emits); structs and unions
	 *         are copied (member-wise for registry structs, by memcpy otherwise).
	 */
	visitAssignmentExpression(node) {
		const glob = this.glob;
		const leftType = node.left.dataType ?? null;
		const rightType = node.right.dataType ?? null;

		/* ---------------- compound assignment: read / compute / write ---------------- */
		if (node.operator !== '=') {
			const operatorTranslation = new Map([['+=', 'add'], ['-=', 'sub'], ['*=', 'mul'], ['/=', 'div'], ['%=', 'mod'],
				['&=', 'and'], ['|=', 'or'], ['^=', 'xor'], ['<<=', 'shl'], ['>>=', 'shr']]);
			const op = operatorTranslation.get(node.operator);
			if (!op) {
				this.addWarning(`Unsupported compound assignment: ${node.operator}`, node);
				return this.processAssignment(node.left, this.visitBinaryExpression(
					ASTBuilder.binaryExpression(node.operator.slice(0, -1), node.left, node.right)), node.dataType);
			}
			const { setup, ref } = this.splitLValue(this.getLValue(node.left));
			// Both operands are materialized: the right one may contain calls.
			const left = ref.get();
			const right = ExportRet(glob, this.visit(node.right), rightType);
			let result = arithmetic(glob, op, left, right, node.dataType ?? leftType);
			if (node.operator === '/=' && leftType
				&& this.semantic.isTypeCompatibleForAny(leftType, ['int', 'long', 'signed', 'unsigned', 'bool'], true)) {
				result = this.applyFloor(result, leftType);
			}
			return this.mergeSetup(setup, ref.set(result));
		}

		/* ---------------- plain assignment ---------------- */
		/*
		`a = b;` where `a` is an UNBOUND handle (`int a[];` declared with no
		initializer) BINDS a to b: b's packed handle is written into a's cell.
		That must not fall through to the ordinary lvalue machinery, which
		would read a's block/offset pair -- an unbound handle has neither.
		*/
		const leftSymbol = (node.left.type === 'Identifier')
			? (this.currentScope.lookup(node.left.name) ?? null) : null;
		if (node.operator === '=' && leftSymbol?.isUnboundHandle === true) {
			return this.emitArrayHandleBind(leftSymbol, node.right);
		}
		/*
		`q.data = devs;` on a handle MEMBER: the member's one cell holds the
		packed handle, so this BINDS it -- the same operation as `h = devs;`
		for a declared handle, with the member's cell as the destination.
		*/
		if (node.operator === '=' && node.left.type === 'MemberExpression'
			&& node.left.memberInfo?.isHandleMember === true) {
			return this.emitMemberHandleBind(node.left, node.right);
		}
		/*
		`*p = src;` where `p` is `int (*p)[]`: p points at the ONE cell that
		holds a packed handle, so this rebinds it. Reusing the handle-binding
		path (pack into a temporary, `write temp @this p`) keeps every source
		shape working, and must sit before the array-array element-copy branch
		below, which would otherwise copy elements instead of rebinding.
		A fixed pointer (`int (*p)[N]`) is a memory array and does copy.
		*/
		if (node.operator === '=' && node.left.type === 'UnaryExpression'
			&& node.left.operator === '*' && isHandleArrayType(node.left.dataType ?? null)) {
			return this.emitHandlePointerBind(node.left, node.right);
		}
		const lval = this.getLValue(node.left);

		// Structs and unions are copied (never "by reference")
		if (rightType && ['struct', 'union'].includes(rightType.kind)) {
			return lval.set(ExportRet(glob, this.visit(node.right), rightType));
		}

		// Initializer lists build the data first, then copy it into the target
		if (node.right.type === 'InitializerList') {
			return this.assignInitializerList(node, lval);
		}

		/*
		`a = b;` when both sides are arrays is an element copy -- the same loop
		`veccpy(a, b)` emits -- not the assignment-by-reference the generic
		lvalue write below would do, which copied nothing at all. The two sides
		go through the same `element(i)` machinery a subscript uses, so the
		copy is correct whatever layouts the two arrays settled on; the bound
		is the smaller of the two lengths, exactly as in `emitElementCopy`.
		*/
		if (leftType?.kind === 'array' && rightType?.kind === 'array') {
			const destination = this.arrayViewForArgument(node.left);
			const source = this.arrayViewForArgument(node.right);
			if (destination && source) {
				return this.emitElementCopy(destination, source);
			}
		}

		let value = ExportRet(glob, this.visit(node.right), rightType);
		if (leftType && rightType && !this.semantic.isSameType(leftType, rightType)) {
			const intType = this.semantic.getTypeInfo('int');
			if (SPECIAL_CONTENT_TYPES.includes(rightType.name) && leftType.name === 'content_t') {
				value = value.convertTo(this.semantic.getTypeInfo('content_t'), contentTypeOf(rightType.name));
			} else if (SPECIAL_CONTENT_TYPES.includes(leftType.name)) {
				// item_t & friends are plain numeric ids underneath
				value = value.convertTo(intType);
			} else if (['float', 'double'].includes(rightType.name)
				&& !this.semantic.isTypeCompatibleForAny(leftType, ['float', 'double'], true)) {
				value = value.convertTo(intType);
			}
		}
		return this.storeValue(lval, value, node.right);
	}

	/**
	 * Describe `g[i]` / `g[i][j]` / `&a[i]` / `a + i` as a flat slice of a
	 * MEMORY array.
	 *
	 * The handle cannot carry a block/offset of its own, so the slice is
	 * reached through the ROOT array's helper; the packed value carries the
	 * element it starts at. The length is the dimensions left after the
	 * subscripts (a row of `int[2][3]` is 3), or the rest of the array for a
	 * pointer tail (`&a[i]`).
	 *
	 * @param {ASTNode?} node
	 * @returns {{rootSymbol: SymbolEntry, rootView: any, offset: number|string,
	 *            length: number|string, setup: Instruction}?}
	 */
	sliceInfoOf(node) {
		if (!node) return null;
		/*
		`slice(x, start[, end])` is a VIEW of an element sequence, not an
		address: it may re-slice a handle, whose packed value is all that is
		left of the root.
		*/
		if (node.type === 'BuiltinCall' && node.functionName === 'slice') {
			return this.sliceCallInfoOf(node);
		}
		/*
		Only an array value or a pointer can be a slice. A scalar sum such as
		`a[0] + 1` must not be read as pointer arithmetic on `a`.
		*/
		const nodeType = node.dataType ?? null;
		if (!nodeType || (nodeType.kind !== 'array' && nodeType.kind !== 'pointer')) {
			return null;
		}
		const glob = this.glob;
		let cursor = node;
		let pointerForm = false;
		let pointerIndex = null;
		if (cursor.type === 'UnaryExpression' && cursor.operator === '&') {
			pointerForm = true;
			cursor = cursor.argument;
		} else if (cursor.type === 'BinaryExpression' && cursor.operator === '+') {
			pointerForm = true;
			const left = cursor.left, right = cursor.right;
			const leftIsArray = left?.type === 'Identifier'
				|| left?.type === 'MemberExpression';
			cursor = leftIsArray ? left : right;
			pointerIndex = leftIsArray ? right : left;
		}
		const indices = [];
		while (cursor?.type === 'MemberExpression'
			&& cursor.getAttribute?.('computed') === true) {
			indices.unshift(cursor.children?.[1] ?? null);
			cursor = cursor.children?.[0] ?? null;
		}
		/*
		The storage root is either a NAME or a fixed-size array MEMBER. A
		member view carries the enclosing object's address already, so the
		rest of the slice machinery (offset, length, helper) is identical.
		*/
		const root = cursor;
		let rootSymbol = null;
		let rootType = null;
		let memberView = null;
		if (root?.type === 'Identifier') {
			rootSymbol = this.currentScope?.lookup?.(root.name)
				?? this.semantic?.globalScope?.lookup?.(root.name) ?? null;
			rootType = rootSymbol?.myType?.() ?? null;
			if (!rootSymbol || rootType?.kind !== 'array') return null;
		} else {
			memberView = this.memberArrayViewOf(root);
			if (!memberView) return null;
			rootType = memberView.type ?? root.dataType ?? null;
			if (!rootType || rootType.kind !== 'array') return null;
		}
		/*
		A register layout has no block / position pair for the helper to name,
		but it does have an INDEX -> element description (`select`, or lookup),
		which is exactly what a handle is. The slice offset is added to the
		index at the call site, so `e[i]` works for an embedded array too.
		*/
		const traditionalRoot = !memberView
			&& this.arrayStyleFor(rootSymbol)?.type === 'traditional';
		const dims = this.semantic?.arrayDimensionsOf?.(rootType) ?? [];
		if (dims.length === 0
			|| dims.some(value => !(Number(value) > 0) || !Number.isFinite(Number(value)))) {
			return null;
		}
		const depth = indices.length;
		if (!pointerForm) {
			if (depth === 0 || depth >= dims.length) return null;
		} else if (depth > dims.length) {
			return null;
		}
		const total = dims.reduce((product, value) => product * Number(value), 1);
		const strideAt = k => dims.slice(k + 1)
			.reduce((product, value) => product * Number(value), 1);

		const setup = new Instruction();
		let constant = 0;
		let runtime = null;
		const addTerm = (indexNode, stride) => {
			if (!indexNode) return;
			if (indexNode.type === 'NumericLiteral') {
				constant += Number(indexNode.value) * stride;
				return;
			}
			const operand = this.visitAndRead(indexNode);
			setup.concat(operand);
			let register = operand.instructionReturn;
			if (stride !== 1) {
				const scaled = this.getTempVariable();
				setup.concat(InstructionBuilder.op('mul', scaled, register, String(stride)));
				register = scaled;
			}
			if (runtime === null) {
				runtime = register;
				return;
			}
			const summed = this.getTempVariable();
			setup.concat(InstructionBuilder.op('add', summed, runtime, register));
			runtime = summed;
		};
		indices.forEach((indexNode, k) => addTerm(indexNode, strideAt(k)));
		if (pointerForm && depth === 0) addTerm(pointerIndex, strideAt(0));

		let offset = runtime;
		if (runtime !== null && constant !== 0) {
			const summed = this.getTempVariable();
			setup.concat(InstructionBuilder.op('add', summed, runtime, String(constant)));
			offset = summed;
		} else if (runtime === null) {
			offset = constant;
		}
		/*
		The start offset is 12 bits (the old element-size field). A slice that
		starts further in cannot be described, and `handleTailOf` would throw.
		*/
		if (typeof offset === 'number' && offset > HANDLE_OFFSET_MASK) {
			this.addError(
				`Cannot slice at element ${offset}: a handle can start at most `
				+ `${HANDLE_OFFSET_MASK} elements into an array`, node.location);
			return null;
		}

		let length;
		if (pointerForm) {			length = (runtime === null) ? total - constant : null;
			if (runtime !== null) {
				const rest = this.getTempVariable();
				setup.concat(InstructionBuilder.op('sub', rest, String(total), runtime));
				length = rest;
			}
			if (typeof length === 'number' && length < 0) return null;
		} else {
			length = dims.slice(depth)
				.reduce((product, value) => product * Number(value), 1);
		}

		let rootView;
		if (memberView) {
			rootView = memberView;
		} else if (traditionalRoot) {
			const rootValue = ExportRet(glob, this.visit(root), rootType);
			if (!(rootValue instanceof PointerRet)) return null;
			const flatType = this.flatArrayViewTypeOf(rootType) ?? rootType;
			rootView = new TraditionalArrayRet(glob, rootValue, flatType, total);
		} else {
			rootView = this.arrayViewOf(rootSymbol);
			if (!rootView) return null;
		}
		return { kind: 'array', rootSymbol, rootView, offset, length, setup };
	}

	/**
	 * Describe `slice(x, start[, end])` for the packers below.
	 *
	 * Two shapes come out of here:
	 *
	 *   - `{kind: 'array', rootView, offset, length}` for a named array. The
	 *     bounds are numbers when they were written as literals, registers
	 *     otherwise.
	 *   - `{kind: 'handle', name, instructions}` for a source that is already
	 *     a packed handle. The get / set entry points cannot be recovered, so
	 *     the two range fields are rewritten in place (`resliceHandle`).
	 *
	 * @param {ASTNode} node A `slice` BuiltinCall
	 * @returns {any?}
	 */
	sliceCallInfoOf(node) {
		const info = node.getAttribute?.('sliceCall') ?? null;
		if (!info) return null;
		const glob = this.glob;
		const setup = new Instruction();
		const bound = boundNode => {
			if (!boundNode) return null;
			if (boundNode.type === 'NumericLiteral'
				&& Number.isFinite(Number(boundNode.value))) {
				return Number(boundNode.value);
			}
			const read = this.visitAndRead(boundNode);
			setup.concat(read);
			return read.instructionReturn;
		};
		const args = node.arguments ?? [];
		const start = bound(args[1]);
		const end = bound(args[2]);
		if (start === null) return null;
		if (typeof start === 'number' && start > HANDLE_OFFSET_MASK) {
			this.addError(
				`Cannot slice at element ${start}: a handle can start at most `
				+ `${HANDLE_OFFSET_MASK} elements into an array`, node.location);
			return null;
		}
		const source = info.source;
		const memberRoot = info.memberArray ?? null;
		if (!info.isHandle) {
			const rootView = memberRoot
				? this.memberArrayViewOf(memberRoot)
				: (this.arrayStyleFor(source)?.type === 'traditional')
					? (() => {
						const value = ExportRet(glob, this.visit(args[0]),
							source.myType?.());
						if (!(value instanceof PointerRet)) return null;
						const length = this.arrayLengthOf(source);
						const type = this.flatArrayViewTypeOf(source.myType?.())
							?? source.myType?.();
						return new TraditionalArrayRet(glob, value, type, length);
					})()
					: this.arrayViewOf(source);
			if (!rootView) return null;
			const total = memberRoot
				? arrayLengthOfType(memberRoot.dataType ?? memberRoot.memberInfo?.type)
				: this.arrayLengthOf(source);
			let length;
			if (end !== null) {
				if (typeof start === 'number' && typeof end === 'number') {
					length = end - start;
				} else {
					const rest = this.getTempVariable();
					setup.concat(InstructionBuilder.op('sub', rest,
						String(end), String(start)));
					length = rest;
				}
			} else if (typeof start === 'number') {
				length = total - start;
			} else {
				const rest = this.getTempVariable();
				setup.concat(InstructionBuilder.op('sub', rest,
					String(total), String(start)));
				length = rest;
			}
			return { kind: 'array', rootSymbol: source, rootView, offset: start, length, setup };
		}
		/*
		Resolve the source expression itself: a PARAMETER may not be visible in
		the generator's current scope while an initializer is generated, and
		`arrayViewForArgument` also packs a nested slice (its offset included)
		that `arrayViewOf` would drop.
		*/
		const view = this.arrayViewForArgument(args[0])
			?? (source ? this.arrayViewOf(source) : null);
		if (!(view instanceof ArrayHandleRet)) {
			/*
			A handle symbol that the generator resolved to an ordinary array
			view can still be sliced; only the packed form needs re-slicing.
			*/
			if (view instanceof ArrayRet) {
				const total = Number(view.length)
					|| arrayLengthOfType(args[0]?.dataType)
					|| this.arrayLengthOf(source);
				let length;
				if (end !== null) {
					if (typeof start === 'number' && typeof end === 'number') {
						length = end - start;
					} else {
						const rest = this.getTempVariable();
						setup.concat(InstructionBuilder.op('sub', rest,
							String(end), String(start)));
						length = rest;
					}
				} else if (typeof start === 'number') {
					length = total - start;
				} else {
					const rest = this.getTempVariable();
					setup.concat(InstructionBuilder.op('sub', rest,
						String(total), String(start)));
					length = rest;
				}
				return {
					kind: 'array', rootSymbol: source, rootView: view,
					offset: start, length, setup
				};
			}
			return null;
		}
		setup.concat(view.instructions ?? []);
		const temp = this.getTempVariable();
		const unchanged = typeof start === 'number' && start === 0
			&& end === null && view.hasOffset !== true;
		if (unchanged) {
			// `slice(h, 0)` of a whole-array handle is the handle itself.
			setup.concat(InstructionBuilder.set(temp, view.name));
		} else {
			setup.concat(resliceHandle(glob, temp, view.name, start, end));
		}
		const length = (typeof start === 'number' && typeof end === 'number')
			? end - start : null;
		return {
			kind: 'handle', name: temp, instructions: setup, length,
			hasOffset: !unchanged
		};
	}

	/**
	 * Pack a slice into `target`: either the root's helper plus the range, or
	 * a re-sliced handle copied in.
	 *
	 * @param {string} target
	 * @param {any} slice
	 * @param {any} [location=null]
	 * @returns {Instruction?}
	 */
	packSliceInto(target, slice, location = null) {
		if (!slice) return null;
		const glob = this.glob;
		if (slice.kind === 'handle') {
			return new Instruction([
				slice.instructions,
				InstructionBuilder.set(target, slice.name)
			], target, new Map([['disallowReplacement', true]]));
		}
		const handle = ensureArrayHandle(glob, slice.rootView);
		if (!handle) return null;
		return new Instruction([
			slice.setup,
			...(handle.instructions ?? []),
			...packHandle(glob, target, {
				...handle,
				length: slice.length,
				offset: slice.offset
			})
		], target, new Map([['disallowReplacement', true]]));
	}

	/**
	 * `lenof(q.data)` on a handle MEMBER: the length is packed into the
	 * member's one cell, exactly like a bound handle variable. The cell is
	 * read first, then the length field is extracted.
	 *
	 * @param {ASTNode} node The `lenof` call
	 * @returns {IntRet?}
	 */
	emitMemberHandleLength(node) {
		const argNode = node.getAttribute?.('lenofOfMemberHandle') ?? null;
		if (!argNode) return null;
		const glob = this.glob;
		const intType = this.semantic.getTypeInfo('int') ?? null;
		const view = this.arrayViewForArgument(argNode);
		if (!(view instanceof ArrayHandleRet)) return null;
		const tmp = this.getTempVariable();
		return new IntRet(glob, [
			...(view.instructions ?? []),
			InstructionBuilder.op('shr', tmp, view.name, String(HANDLE_LENGTH_SHIFT)),
			InstructionBuilder.op('and', tmp, tmp, String(HANDLE_LENGTH_MASK))
		], tmp, intType, false);
	}

	/**
	 * `lenof(*p)` on a pointer to a handle cell: evaluate the dereference to
	 * the packed handle it reads, then extract bits 24..39.
	 *
	 * @param {ASTNode} argNode The dereference expression
	 * @returns {IntRet?}
	 */
	emitHandleExprLength(lenofNode) {
		const glob = this.glob;
		const intType = this.semantic.getTypeInfo('int') ?? null;
		/*
		Use the LIVE argument node, not the AST stashed in the attribute: the
		inliner rewrites identifiers inside the call's arguments but does not
		rewrite nodes referenced only from an attribute, so the dead copy would
		name the original (non-inlined) parameter register.
		*/
		const argNode = lenofNode?.arguments?.[0]
			?? lenofNode?.getAttribute?.('lenofOfDerefHandle') ?? null;
		if (!argNode) return null;
		const value = ExportRet(glob, this.visit(argNode), argNode.dataType ?? null);
		if (!(value instanceof ArrayHandleRet)) return null;
		const tmp = this.getTempVariable();
		const build = value.instructions;
		return new IntRet(glob, [
			...(Array.isArray(build) ? build : (build ? [build] : [])),
			InstructionBuilder.op('shr', tmp, value.name, String(HANDLE_LENGTH_SHIFT)),
			InstructionBuilder.op('and', tmp, tmp, String(HANDLE_LENGTH_MASK))
		], tmp, intType, false);
	}

	/**
	 * `lenof(slice(...))` when the semantic pass could not fold it: the
	 * length is a run-time number. A static length is answered directly; a
	 * packed handle is asked for the field; an array view already has the
	 * register the pack computed.
	 *
	 * @param {ASTNode} node A `slice` BuiltinCall
	 * @returns {IntRet?}
	 */
	emitSliceLength(node) {
		const glob = this.glob;
		const intType = this.semantic.getTypeInfo('int') ?? null;
		const slice = this.sliceInfoOf(node);
		if (!slice) return null;
		if (typeof slice.length === 'number') {
			return new IntRet(glob,
				slice.kind === 'handle' ? slice.instructions : slice.setup,
				String(slice.length), intType, false);
		}
		if (slice.kind === 'handle') {
			const tmp = this.getTempVariable();
			return new IntRet(glob, [
				slice.instructions,
				InstructionBuilder.op('shr', tmp, slice.name,
					String(HANDLE_LENGTH_SHIFT)),
				InstructionBuilder.op('and', tmp, tmp, String(HANDLE_LENGTH_MASK))
			], tmp, intType, false);
		}
		return new IntRet(glob, slice.setup, String(slice.length), intType, false);
	}

	/**
	 * `slice(x, start[, end])` evaluated as a value: a packed handle in a
	 * temporary, for the contexts that want the VALUE rather than the slice
	 * description (an element copy, or a call argument that is visited).
	 *
	 * @param {ASTNode} node A `slice` BuiltinCall
	 * @returns {Instruction|ArrayHandleRet}
	 */
	emitSliceValue(node) {
		const glob = this.glob;
		const slice = this.sliceCallInfoOf(node);
		if (!slice) {
			this.addError(`'slice' cannot describe this source as a handle`, node.location);
			return new Instruction();
		}
		const target = this.getTempVariable();
		const packed = this.packSliceInto(target, slice, node.location);
		if (!packed) return new Instruction();
		const length = Number(slice.length);
		return new ArrayHandleRet(glob, target, node.dataType ?? null,
			Number.isFinite(length) && length > 0 ? length : 0,
			packed.instructions, true);
	}

	/**
	 * `a = b;` where `a` is an unbound handle
	 * (`int a[];` declared with no initializer): BIND a to b.
	 *
	 * The binding writes b's PACKED HANDLE into a's ONE cell -- the get / set
	 * helper entry points plus the length, exactly what `packHandle` builds for
	 * a call site. That is what makes the feature cost one register plus
	 * packHandle and nothing else: after the binding, a and b reach the same
	 * array through the same helpers.
	 *
	 * The right side is materialised the way a function argument is: an array
	 * outside memory has an ArrayRet view, and a memory array's value IS its
	 * address, from which a traditional view is built. The result is packed
	 * straight into the cell, like a callee's slot.
	 *
	 * @param {SymbolEntry} leftSymbol
	 * @param {ASTNode} rightNode
	 * @returns {Instruction}
	 */
	emitArrayHandleBind(leftSymbol, rightNode) {
		const glob = this.glob;
		if (rightNode?.type === 'ConditionalExpression') {
			return this.emitConditionalArrayHandleBind(leftSymbol, rightNode);
		}
		/* The ONE cell this handle is: what `a = b;` writes into, and what
		`&a` names. */
		const cell = leftSymbol.getAssemblySymbol();
		/*
		A SLICE (`h = g[i];`, `h = &a[i];`) is reached through the ROOT's
		helper: the handler is shared by every slice of the array, and the
		element it starts at rides in the packed value.
		*/
		const slice = this.sliceInfoOf(rightNode);
		if (slice) {
			const packed = this.packSliceInto(cell, slice, rightNode.location);
			if (!packed) {
				this.addError(
					`Cannot bind '${leftSymbol.name}': '${rightNode.name ?? 'the slice'}' has `
					+ `no handle form`, rightNode.location);
				return new Instruction([], 'null',
					new Map([['disallowReplacement', true]]));
			}
			leftSymbol.hasSliceOffset = true;
			return packed;
		}
		const argSym = (rightNode.type === 'Identifier')
			? (this.currentScope?.lookup?.(rightNode.name)
				?? this.semantic?.globalScope?.lookup?.(rightNode.name) ?? null)
			: null;
		/*
		`arrayViewOf` cannot describe a MEMORY array (it builds the view from a
		pointer it is never given), so one is built from the value just
		materialised -- for a memory array that value IS its address. The same
		split as `deliverArgument`.
		*/
		let array = null;
		if (argSym && argSym.myType?.()?.kind === 'array'
			&& this.arrayStyleFor(argSym)?.type !== 'traditional') {
			array = this.arrayViewOf(argSym);
		}
		/*
		A HANDLE-backed source -- a handle parameter, or another unbound handle --
		has nothing to pack: its cell already holds a packed handle, length and
		all, so the binding is one store from one cell to the other.
		*/
		if (array instanceof ArrayHandleRet) {
			return new Instruction([InstructionBuilder.set(cell, array.name)],
				cell, new Map([['disallowReplacement', true]]));
		}
		if (!array) {
			const value = ExportRet(glob, this.visit(rightNode), rightNode.dataType);
			if (value instanceof PointerRet) {
				/*
				A handle indexes ONE sequence of the INNERMOST element. A
				multidimensional source (`int[2][3]`) is therefore bound
				through its flat view; using the row type made the helper
				step by 3 while `m.data[i][j]` had already been flattened to
				a single flat index.
				*/
				const flatType = this.flatArrayViewTypeOf(
					argSym?.myType?.() ?? rightNode.dataType)
					?? argSym?.myType?.() ?? rightNode.dataType;
				array = new TraditionalArrayRet(glob, value, flatType,
					arrayLengthOfType(argSym?.myType?.() ?? rightNode.dataType)
					|| this.arrayLengthOf(argSym) || 0);
			} else if (value instanceof ArrayHandleRet) {
				/*
				`h = q.data;` -- the right side is already a packed handle
				(a handle member, a `slice(...)`, or a nested handle
				expression). It travels as itself: one store of its cell. The
				check sits here because this value was produced AFTER the
				symbol-based path above.
				*/
				return new Instruction([
					...(value.instructions ?? []),
					InstructionBuilder.set(cell, value.name)
				], cell, new Map([['disallowReplacement', true]]));
			} else if (value instanceof ArrayRet) {
				array = value;
			}
		}
		if (!array) {
			this.addError(
				`Cannot bind '${leftSymbol.name}': '${rightNode.name ?? 'the right side'}' is ` +
				`not an array reachable here`, rightNode.location);
			return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
		}
		const handle = ensureArrayHandle(glob, array);
		if (!handle) {
			this.addError(`Cannot bind '${leftSymbol.name}': its target has no handle form`,
				rightNode.location);
			return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
		}
		/*
		The packed handle is built straight INTO the cell -- one register, no
		extra store. (Binding through `&a` costs exactly the same: packHandle is
		paid either way, only the store's destination differs.)
		*/
		const length = array.length || 0;
		const instrs = [handle.instructions, ...packHandle(glob, cell, { ...handle, length })];
		return new Instruction(instrs, cell, new Map());
	}

	/**
	 * `q.data = devs;` where `q.data` is a handle MEMBER.
	 *
	 * The member's cell holds a packed handle exactly like a declared handle
	 * variable, so the binding packs into that cell. A registry struct's
	 * member IS a register, so the pack writes it directly; a memory-backed
	 * member needs one final `write` of the packed word.
	 *
	 * @param {MemberExpressionNode} leftNode
	 * @param {ASTNode} rightNode
	 * @returns {Instruction}
	 */
	emitMemberHandleBind(leftNode, rightNode) {
		const glob = this.glob;
		const memberInfo = leftNode.memberInfo;
		const memberType = leftNode.dataType ?? memberInfo?.type ?? null;
		const cellRef = this.resolveMemberExpression(leftNode, true);
		const registerCell = cellRef?.getAttribute?.('isFromRegStruct') === true;
		const cell = registerCell ? cellRef.instructionReturn : this.getTempVariable();
		/*
		`emitArrayHandleBind` only asks the destination for a cell NAME, so a
		small adapter is enough: the packing logic is shared with `h = ...`.
		*/
		const target = {
			name: memberInfo?.name ?? 'the member',
			getAssemblySymbol: () => cell,
			hasSliceOffset: false
		};
		const packed = this.emitArrayHandleBind(target, rightNode);
		const parts = [packed];
		if (!registerCell) {
			parts.push(cellRef.set(new BasicRet(glob, [], cell, memberType, true)));
		}
		return new Instruction(parts, cell,
			new Map([['disallowReplacement', true]]));
	}

	/**
	 * `*p = src;` where `p` points at a handle cell (`int (*p)[]`).
	 *
	 * The cell is named by the pointer, so the binding packs the handle into a
	 * temporary and writes that one word through the name pointer -- the same
	 * shape `emitMemberHandleBind` uses for a memory-backed handle member.
	 *
	 * @param {UnaryExpressionNode} derefNode The `*p` left side
	 * @param {ASTNode} rightNode
	 * @returns {Instruction}
	 */
	emitHandlePointerBind(derefNode, rightNode) {
		const glob = this.glob;
		const pointerNode = derefNode.argument;
		const pointer = ExportRet(glob, this.visitAndRead(pointerNode),
			pointerNode?.dataType ?? null);
		const handleType = derefNode.dataType ?? null;
		const cell = this.getTempVariable();
		const target = {
			name: `*${pointerNode?.name ?? 'p'}`,
			getAssemblySymbol: () => cell,
			hasSliceOffset: false
		};
		const packed = this.emitArrayHandleBind(target, rightNode);
		if (!(pointer instanceof NamePointerRet)) {
			this.addError(
				`Cannot bind through '${target.name}': the pointer does not hold a cell name`,
				derefNode.location ?? null);
			return new Instruction([packed], cell, new Map([['disallowReplacement', true]]));
		}
		const value = new ArrayHandleRet(glob, cell, handleType, 0, [packed], false);
		const stored = pointer.pointedSet(value);
		return new Instruction([stored.instructions], cell,
			new Map([['disallowReplacement', true]]));
	}

	/**
	 * Pack one branch of a conditional array value into a fresh handle cell.
	 *
	 * A branch may be a handle (its cell travels as-is), a concrete array
	 * (packed with its own helper), or a slice (the root's helper plus the
	 * start offset). The caller selects between the two results.
	 *
	 * @param {ASTNode} branch
	 * @returns {{instructions: any[], name: string, hasOffset: boolean}?}
	 */
	packConditionalArrayBranch(branch) {
		const glob = this.glob;
		const slice = this.sliceInfoOf(branch);
		if (slice) {
			if (slice.kind === 'handle') {
				// The re-sliced handle already IS the branch value.
				return {
					instructions: slice.instructions,
					name: slice.name,
					hasOffset: slice.hasOffset !== false
				};
			}
			const sliceHandle = ensureArrayHandle(glob, slice.rootView);
			if (!sliceHandle) return null;
			const temp = this.getTempVariable();
			return {
				instructions: [
					slice.setup,
					...(sliceHandle.instructions ?? []),
					...packHandle(glob, temp, {
						...sliceHandle,
						length: slice.length,
						offset: slice.offset
					})
				],
				name: temp,
				hasOffset: true
			};
		}
		const view = this.arrayViewForArgument(branch);
		if (!view) return null;
		if (view instanceof ArrayHandleRet) {
			return {
				instructions: view.instructions ?? [],
				name: view.name,
				hasOffset: view.hasOffset === true
			};
		}
		const handle = ensureArrayHandle(glob, view);
		if (!handle) return null;
		const temp = this.getTempVariable();
		return {
			instructions: [
				...(handle.instructions ?? []),
				...packHandle(glob, temp, {
					...handle,
					length: view.length || handle.length || 0
				})
			],
			name: temp,
			hasOffset: view.hasOffset === true
		};
	}

	/**
	 * `int b[] = cond ? a : a2;` / `b = cond ? h1 : h2;`
	 *
	 * A handle is a VALUE, so the conditional is a runtime choice between two
	 * packed handles. A branch that is already a handle contributes its cell
	 * directly; a concrete array is packed into a temporary first.
	 *
	 * @param {SymbolEntry} leftSymbol
	 * @param {ConditionalExpressionNode} node
	 * @returns {Instruction}
	 */
	emitConditionalArrayHandleBind(leftSymbol, node) {
		const glob = this.glob;
		const cell = leftSymbol.getAssemblySymbol();
		const packBranch = branch => this.packConditionalArrayBranch(branch);
		const consequent = packBranch(node.consequent);
		const alternate = packBranch(node.alternate);
		if (!consequent || !alternate) {
			this.addError(
				`Cannot bind '${leftSymbol.name}': a conditional array handle must choose `
				+ `between arrays that have a handle form`,
				node.location);
			return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
		}
		if (consequent.hasOffset || alternate.hasOffset) {
			leftSymbol.hasSliceOffset = true;
		}
		const tester = this.visitToCondition(node.test, false);
		return new Instruction([
			tester,
			consequent.instructions,
			alternate.instructions,
			InstructionBuilder.selectx(cell, tester.instructionReturn,
				consequent.name, alternate.name)
		], cell, new Map([['disallowReplacement', true]]));
	}

	/**
	 * `vecalias(&a, b)`: the same binding as `a = b;`, reached through a NAME
	 * pointer instead of a symbol.
	 *
	 * The front end has already refused everything that is not a handle cell
	 * (see `checkVecAlias`), so what is left here is the ordinary array: turned
	 * into a view, packed, and stored into the register the pointer names. The
	 * `&` costs nothing over the plain form -- `packHandle` is paid either way,
	 * and only the destination of the store differs.
	 *
	 * @param {ASTNode} node A `vecalias` BuiltinCall
	 * @returns {Instruction}
	 */
	emitVecAlias(node) {
		const glob = this.glob;
		const args = node.arguments ?? [];
		const pointer = ExportRet(glob, this.visit(args[0]), args[0]?.dataType);
		/*
		`&a` on a width-1 array is a NAME pointer, which is exactly the case
		`NamePointerRet` was built for: it holds the NAME of the cell rather than
		a block/offset pair. `targetName` is that name -- known at compile time,
		which is the whole point of a name pointer -- while `name` is the register
		that HOLDS the name, and writing the handle there would bind nothing.
		The instructions that stored the name are dropped with it: the handle is
		written to the cell itself, and nothing ever reads that copy.
		*/
		const cell = (pointer instanceof NamePointerRet)
			? (pointer.targetName ?? null) : null;
		if (!cell) {
			this.addError(
				`vecalias: the first argument is not the name of a handle cell, so there is `
				+ `nowhere to put the handle`, node.location);
			return new Instruction();
		}
		const slice = this.sliceInfoOf(args[1]);
		if (slice) {
			const packed = this.packSliceInto(cell, slice, args[1]?.location ?? node.location);
			if (!packed) {
				this.addError(`vecalias: this slice's root has no handle form`,
					args[1]?.location ?? node.location);
				return new Instruction();
			}
			return packed;
		}
		const view = this.arrayViewForArgument(args[1]);
		if (!view) {
			this.addError(`vecalias: the second argument is not an array`, args[1]?.location ?? node.location);
			return new Instruction();
		}
		if (view instanceof ArrayHandleRet) {
			/*
			A handle as the source: the cell already holds a packed handle, length
			and all, so the alias is one store and there is nothing to pack.
			*/
			return new Instruction([InstructionBuilder.set(cell, view.name)], cell,
				new Map([['disallowReplacement', true]]));
		}
		const handle = ensureArrayHandle(glob, view);
		if (!handle) {
			this.addError(`vecalias: this array has no handle form`, args[1]?.location ?? node.location);
			return new Instruction();
		}
		return new Instruction([handle.instructions,
			...packHandle(glob, cell, { ...handle, length: view.length || 0 })], cell, new Map());
	}

	/**
	 * The `ArrayRet` an array-typed ARGUMENT denotes, with the same split the
	 * argument delivery uses: a layout that is not in memory describes itself,
	 * while a memory array's value IS its address, from which the traditional
	 * view is built.
	 *
	 * @param {ASTNode?} node
	 * @returns {import('./mindcInfrastructure.js').ArrayRet?}
	 */
	/**
	 * A fixed-size array MEMBER (`s.a`, `s.inner.a`, `p->a`) as a memory
	 * view.
	 *
	 * The member has no symbol of its own: its storage is the enclosing
	 * object's address plus the member offset. Building the view here is what
	 * lets a handle snapshot that address, so the member can be bound, sliced
	 * and passed exactly like a named array.
	 *
	 * @param {ASTNode?} node
	 * @returns {TraditionalArrayRet?}
	 */
	memberArrayViewOf(node) {
		if (!node || node.type !== 'MemberExpression') return null;
		if (node.getAttribute?.('computed') === true) return null;
		const member = node.memberInfo ?? null;
		if (!member || member.isHandleMember === true) return null;
		const type = node.dataType ?? member.type ?? null;
		if (!type || type.kind !== 'array') return null;
		const total = arrayLengthOfType(type);
		if (!(total > 0)) return null;
		const value = ExportRet(this.glob, this.visit(node), type);
		if (!(value instanceof PointerRet)) return null;
		const flatType = this.flatArrayViewTypeOf(type) ?? type;
		return new TraditionalArrayRet(this.glob, value, flatType, total);
	}

	arrayViewForArgument(node) {
		if (!node) return null;
		/*
		A slice is not an expression to evaluate: it is the root's helper plus
		the start offset. Packing it here is what makes an ELEMENT COPY from a
		slice (`int b[3] = g[1];`, `b = slice(a, 1, 4);`) read the elements the
		slice names instead of whatever the bare address meant.
		*/
		const slice = this.sliceInfoOf(node);
		if (slice) {
			const glob = this.glob;
			const temp = this.getTempVariable();
			const packed = this.packSliceInto(temp, slice, node.location ?? null);
			if (!packed) return null;
			const length = Number(slice.length);
			return new ArrayHandleRet(glob, temp, node.dataType ?? null,
				Number.isFinite(length) && length > 0 ? length : 0,
				packed.instructions, true);
		}
		/*
		`node.symbol` is what semantic analysis resolved. It matters here for
		a PARAMETER: the generator's scope stack does not always have the
		function's parameters when a declaration initializer is visited, and
		looking the name up again then threw "Unknown identifier".
		*/
		const symbol = node.symbol ?? ((node.type === 'Identifier')
			? (this.currentScope?.lookup?.(node.name)
				?? this.semantic?.globalScope?.lookup?.(node.name) ?? null)
			: null);
		if (symbol && symbol.myType?.()?.kind === 'array'
			&& this.arrayStyleFor(symbol)?.type !== 'traditional') {
			return this.arrayViewOf(symbol);
		}
		const value = ExportRet(this.glob, this.visit(node), node.dataType);
		/*
		A row of an array that is not in memory is itself an array view: no
		pointer exists to rebuild it from, but the view already knows its
		elements. A memory row arrives as a pointer and is rebuilt below.
		*/
		if (value instanceof ArrayRet) return value;
		if (value instanceof PointerRet) {
			const length = arrayLengthOfType(node.dataType)
				|| (symbol ? this.arrayLengthOf(symbol) : 0) || 0;
			/*
			One handle names one flat sequence of the innermost element, so a
			multidimensional source is viewed flat (see `emitArrayHandleBind`).
			*/
			const sourceType = node.dataType ?? symbol?.myType?.() ?? null;
			return new TraditionalArrayRet(this.glob, value,
				this.flatArrayViewTypeOf(sourceType) ?? sourceType, length);
		}
		return null;
	}

	/**
	 * `veccpy(a, b)`: copy the elements of `b` into `a`.
	 *
	 * Both sides go through `element(i)`, which is the same machinery `a[i]`
	 * uses, so the loop is short and works the same whatever the two layouts
	 * are -- a loop written per layout would be two loops to keep in step, and
	 * one of them would rot.
	 *
	 * The bound is the SMALLER of the two lengths. When both are written down
	 * the front end has already refused `M > N` (`checkVecCpy`), so it is a
	 * literal; when the count lives in a packed handle it is a run time
	 * question, and the destination's worth is the only bound that cannot run
	 * past the end.
	 *
	 * @param {ASTNode} node A `veccpy` BuiltinCall
	 * @returns {Instruction}
	 */
	emitVecCopy(node) {
		const glob = this.glob;
		const args = node.arguments ?? [];
		const destination = this.arrayViewForArgument(args[0]);
		const source = this.arrayViewForArgument(args[1]);
		if (!destination || !source) {
			this.addError(`veccpy: both arguments must be arrays`, node.location);
			return new Instruction();
		}
		return this.emitElementCopy(destination, source);
	}

	/**
	 * The element loop that `veccpy(a, b)` and `a = b;` share.
	 *
	 * Both sides go through `element(i)`, the same machinery `a[i]` uses, so
	 * the loop is short and works the same whatever the two layouts are -- a
	 * loop written per layout would be two loops to keep in step, and one of
	 * them would rot.
	 *
	 * The bound is the SMALLER of the two lengths. When both are written down
	 * it is a literal; when the count lives in a packed handle it is a run
	 * time question, and the destination's worth is the only bound that cannot
	 * run past the end.
	 *
	 * @param {import('./mindcInfrastructure.js').ArrayRet} destination
	 * @param {import('./mindcInfrastructure.js').ArrayRet} source
	 * @returns {Instruction}
	 */
	emitElementCopy(destination, source) {
		const index = this.getTempSymbol();
		const indexName = index.getAssemblySymbol();
		const lengthOf = view => {
			const value = Number(view.length);
			return Number.isFinite(value) && value > 0 ? value : 0;
		};
		const destinationLength = lengthOf(destination);
		const result = new Instruction();
		/*
		A handle VALUE (`veccpy(b, slice(a, 1, 4))`) must be packed before its
		length or its elements can be read. The instructions that build it live
		on the view; without this the loop measured an uninitialised register
		and copied nothing.
		*/
		const build = source?.instructions;
		if (source instanceof ArrayHandleRet && build
			&& (build.instructions ?? build).length > 0) {
			result.concat(build);
		}
		/*
		A HANDLE's length is whatever the binding put in it, so it is a run time
		question and the bound has to be a register. Every other layout carries a
		count that was written down in the program -- and the front end has
		refused `M > N` for those (`checkVecCpy`), so the smaller of the two is
		simply the source's. Taking the smaller either way is also what keeps a
		front end that MISSED that check from running the copy off the end of the
		destination.
		*/
		let bound = String(Math.min(destinationLength, lengthOf(source)));
		if (source instanceof ArrayHandleRet) {
			const limit = this.getTempSymbol();
			const limitName = limit.getAssemblySymbol();
			/*
			`lenof` of a handle: the count sits one field up, so it is shifted
			down and masked -- the same two instructions `lenof(handle)` emits.
			*/
			result.concat(InstructionBuilder.op('shr', limitName, source.name,
				String(HANDLE_LENGTH_SHIFT)));
			result.concat(InstructionBuilder.op('and', limitName, limitName, String(HANDLE_LENGTH_MASK)));
			result.concat(InstructionBuilder.op('min', limitName, limitName,
				String(destinationLength)));
			bound = limitName;
		}
		result.concat(InstructionBuilder.set(indexName, '0'));
		/*
		Forward test, then the body, then back to the test -- the same shape
		`visitForStatement` builds, with the same referrer names, so the
		instruction writer does not need a second kind of loop to understand.
		*/
		const testJumper = InstructionBuilder.jump('{goto_test}', 'always', null, null);
		const bodyLoop = new Instruction();
		bodyLoop.concat(destination.element(indexName).set(source.element(indexName).get()));
		bodyLoop.concat(InstructionBuilder.op('add', indexName, indexName, '1'));
		bodyLoop.concat(testJumper);
		const loopSystem = new Instruction();
		loopSystem.concat(new InstructionReferrer(testJumper, 'goto_test'));
		/*
		The test goes into a register of its own rather than into an `{op}`
		placeholder: the jump that follows reads the result, and a placeholder
		would be a different register on each side of it.
		*/
		const verdict = this.getTempSymbol();
		const verdictName = verdict.getAssemblySymbol();
		loopSystem.concat(InstructionBuilder.op('lessThan', verdictName, indexName, bound));
		/*
		A jump condition is a COMPARISON, not a bare register: `jump t x` is not
		a thing. The comparison is against `false` so that the branch fires on
		the negated verdict -- i.e. when the loop is done -- exactly the shape
		`visitToCondition` hands to `visitForStatement`.
		*/
		const conditBreak = InstructionBuilder.jumpx('{loop_break}', `equal ${verdictName} false`);
		loopSystem.concat(conditBreak);
		loopSystem.concat(bodyLoop);
		result.concat(loopSystem);
		result.concat(new InstructionReferrer(conditBreak, 'loop_break'));
		return result;
	}

	/**
	 * Split an LValue into the instructions that compute its address and a bare
	 * reference (carrying no instructions) that can be read and written afterwards.
	 * 
	 * @param {VariableRet} lval 
	 * @returns {{setup: Instruction, ref: VariableRet}}
	 */
	splitLValue(lval) {
		if (!lval.instructions || lval.instructions.length === 0) {
			return { setup: new Instruction(), ref: lval };
		}
		const setup = new Instruction([...lval.instructions]);
		const ref = lval.clone();
		ref.instructions = [];
		return { setup, ref };
	}

	/**
	 * Prepend `setup` to the instructions of `stored`, keeping everything else.
	 * 
	 * @param {Instruction} setup 
	 * @param {VariableRet} stored 
	 * @returns {VariableRet}
	 */
	mergeSetup(setup, stored) {
		if (!setup || !setup.instructions || setup.instructions.length === 0) return stored;
		const merged = stored.clone();
		merged.instructions = [...setup.instructions, ...stored.instructions];
		return merged;
	}

	/**
	 * Integer division in the VM is a floating point one: apply `floor` to `value`.
	 * 
	 * @param {VariableRet} value 
	 * @param {TypeInfo?} type 
	 * @param {ASTNode?} sourceNode The expression that produced `value`
	 * @returns {VariableRet}
	 */
	applyFloor(value, type = null, sourceNode = null) {
		// An integer-valued expression needs no truncation.
		if (sourceNode && this.isProvablyIntegralExpression(sourceNode)) return value;
		const glob = this.glob;
		const name = value.name;
		const resultType = type ?? value.type;
		return valueClassOf(glob, resultType).create(glob,
			[value.instructions, InstructionBuilder.op('floor', name, name)], name, resultType, true);
	}

	/**
	 * `T x = {...}` : the initializer list produces the data, which is then moved
	 * into the target (by reference for pointers, by memcpy otherwise).
	 * 
	 * @param {AssignmentExpressionNode} node 
	 * @param {VariableRet} lval 
	 * @returns {Instruction}
	 */
	assignInitializerList(node, lval) {
		const target = lval.instructionReturn;
		node.setAttribute('generatedLVal', lval);
		const listData = this.visitAndRead(node.right, { assignmentTarget: target });
		const result = new Instruction([lval.instructions, listData]);
		if (node.left.dataType && node.left.dataType.kind === 'pointer') {
			const rret = listData.instructionReturn;
			result.concat(new Instruction([
				InstructionBuilder.set(`${target}_block`, `${rret}_block`),
				InstructionBuilder.set(`${target}_pos`, `${rret}_pos`)
			]));
		} else {
			const targetOperand = (lval instanceof PointerRet && lval.sharedAddress)
				? this.memcpyPointerOperand(lval, node.left)
				: this.memcpyStorageOperand(target, node.left.dataType);
			result.concat(this.memory.outputMemcpyCall(targetOperand,
				listData.instructionReturn,
				node.right.dataType.size ?? 0, this.functionManagement));
		}
		result.setAttribute('isPointer', true);
		result.instructionReturn = target;
		return result;
	}

	/**
	 * 
	 * @param {UnaryExpressionNode} node 
	 * @returns {Instruction}
	 * @todo Similar to the simplifier of assignment expressions
	 */
	visitUnaryExpression(node) {
		const glob = this.glob;
		let result, collector, temp;
		let asPointer = false;

		const normalUnary = new Map([['-', 'sub'], ['~', 'not']]);

		switch (node.operator) {
			case '+':
				return this.visitAndRead(node.argument);
				break;
			case '-': case '~':
				if (node.argument.type === 'NumericLiteral') {
					return new Instruction([], -node.argument.value, new Map([['disallowReplacement', true]]));
				}
				result = this.visitAndRead(node.argument);
				temp = this.getTempSymbol(node.dataType);
				result.concat(this.operates(
					InstructionBuilder.op(normalUnary.get(node.operator), '{op}', 0, result.instructionReturn),
					temp
				));
				result.instructionReturn = temp.getAssemblySymbol();
				return result;
				break;
			case '++': case '--': {
				// Note: this does not have copy because it has actions on its own
				result = this.visitAndRead(node.argument);	// We have LVal getter there, so this is read-only.
					/*
					What `visitAndRead` gives back is the variable ITSELF only for a plain
					register. A `remote` variable (or one living in memory) is read into a
					temporary, so adding 1 to that temporary updates nothing at all: `++rc`
					quietly did nothing, and `rc++` stored the old value into a temporary
					that had no binding of its own.
					*/
					const target = this.getLValue(node.argument);
					const readIsTheVariable =
						String(result.instructionReturn) === String(target.instructionReturn);
				/*
				The OLD value of `x++` is saved in a temporary of its own. Its
				type must not carry `remote`: the temporary would then be a
				binding (device + name) whose halves nobody assigns, and reading
				it back hit an undefined device.
				*/
				let plainType = node.dataType;
				if (plainType && (plainType.qualifiers ?? []).includes('remote')
					&& typeof plainType.duplicate === 'function') {
					plainType = plainType.duplicate();
					plainType.qualifiers = (plainType.qualifiers ?? []).filter(q => q !== 'remote');
				}
				let duplicate = this.getTempSymbol(plainType);
				asPointer = node.argument.dataType && node.argument.dataType.isPointerImpl();
				const shouldDuplicate = (!node.prefix) && (!node.getAttribute('disposeReturn'));
				if (shouldDuplicate) {
					result.concat(this.writeSymbol(duplicate, result.instructionReturn));
				}
				if (asPointer) {
					const near = result.getAttribute('isNearPointer') === true;
					/*
					A shared pointer must walk the stable-id chain. Reading the
					ordinary chain would treat a stable id as a local link id
					and step into the wrong block.
					*/
					const sharedPointer = isSharedPointerType(result.type)
						|| isSharedStorageType(result.type)
						|| isSharedPointerType(target?.type)
						|| isSharedStorageType(target?.type);
					const building = result.blockIsBuilding === true
						|| target?.blockIsBuilding === true;
					if (node.operator === '++') {
						result.concat(sharedPointer
							? this.memory.outputSharedPointerForwardCall(1,
								result.instructionReturn, this.functionManagement,
								true, true, building, near)
							: this.memory.outputPointerForwardCall(1,
								result.instructionReturn, this.functionManagement,
								false, true, near));
					} else {
						result.concat(sharedPointer
							? this.memory.outputSharedPointerBackwardCall(1,
								result.instructionReturn, this.functionManagement,
								true, true, building, near)
							: this.memory.outputPointerBackwardCall(1,
								result.instructionReturn, this.functionManagement,
								true, near));
					}
					if (node.argument.type !== 'Identifier') {
						result.concat(this.processLValGetter(node.argument)
							.replace('pointer_block_entry', `${result.instructionReturn}_block`)
							.replace('pointer_ptr_entry', `${result.instructionReturn}_pos`));
					}	// Otherwise, already modified.
				} else {
					result.concat(InstructionBuilder.op(node.operator === '++' ? 'add' : 'sub', result.instructionReturn, result.instructionReturn, '1'));
						if (target instanceof BitfieldRet) {
							result.concat(target.set(ExportRet(this.glob, result, node.dataType)));
						} else if (node.argument.type !== 'Identifier' || !readIsTheVariable) {
						result.concat(this.processLValGetter(node.argument).replace('value_entry', result.instructionReturn));
					}
				}
				if (shouldDuplicate) {
					result.set_returns(duplicate);
				}
				return result;
				break;
					}
			case '&':
				const argAddr = node.argument;
				/*
				`&q.data`: a handle member of a register struct is the named
				register `X.data`, so its address is that NAME as a one-word
				name pointer (the same shape `&h` produces).
				*/
				if (node.getAttribute?.('handleMemberAddress') === true) {
					const cell = this.resolveMemberExpression(argAddr, true);
					if (cell?.getAttribute?.('isFromRegStruct') === true) {
						const view = new ArrayHandleRet(glob, cell.instructionReturn,
							argAddr.dataType ?? null, 0, [], false);
						return view.address();
					}
					this.addError(
						`Cannot take the address of the handle member: its object lives in memory`,
						node.location ?? null);
					return new ImmediateRet(glob, 'null', node.dataType ?? null);
				}
				/*
				An array's "address" belongs to its LAYOUT, not its symbol: a
				memory array is a block/offset pair (addressable as it stands), while
				a handle or remote array is ONE register holding the binding -- so
				&a for those is the NAME of that register (1 word). The layout
				machinery alone knows which is which, so width-1 arrays are routed
				through it. Everything else keeps the old lvalue path.
				*/
				if (argAddr && argAddr.dataType && argAddr.dataType.isTypeInfo
					&& argAddr.dataType.kind === 'array') {
					const arraySym = (argAddr.type === 'Identifier')
						? (this.currentScope.lookup(argAddr.name) ?? null)
						: (argAddr.type === 'MemberExpression')
							? (this.currentScope.lookup(argAddr.children?.[0]?.name ?? '') ?? null)
							: null;
					/*
					A handle cell is ONE register even when a static length was
					carried over from a slice (`int h[] = slice(m, 2, 4)` keeps
					the slice's length on the type). The symbol says which
					layout it really has.
					*/
					const isHandleCell = isHandleArrayType(argAddr.dataType)
						|| widthOfType(argAddr.dataType) === 1
						|| arraySym?.isUnboundHandle === true
						|| arraySym?.arrayParamRep === 'handle';
					if (arraySym && isHandleCell) {
						const view = this.arrayViewOf(arraySym) ?? this.arrayRetFor(arraySym, null);
						if (view) return view.address();
					}
				}
				return this.processLValGetter(node.argument, true);
				break;
			case '*': {
				// Get value from given address (variable address).
				// Assume that this is only about RValue (LValue is independently handled.)
				const pointer = ExportRet(this.glob, this.visitAndRead(node.argument), node.argument.dataType);
				if (pointer instanceof NamePointerRet) {
					// The pointer holds a NAME: `read @this <name>`
					return pointer.fetch(this.getTempSymbol(node.dataType));
				}
				if (pointer instanceof RemotePointerRet) {
					// The pointer holds (processor, name): `read <dev> <name>`
					return pointer.deref();
				}
				if (pointer instanceof RemoteStoredPointerRet) {
					return pointer.deref();
				}
				if (pointer instanceof NameStructPointerRet) {
					// The whole struct, member by member (see NameStructDerefRet)
					return pointer.deref();
				}
				if (pointer instanceof RemoteStructPointerRet) {
					return pointer.deref();
				}
				/*
				A struct/union dereference denotes the aggregate AT that
				address, not a word (or a pointer) stored there. In this
				compiler a memory-implemented aggregate value is its
				block/offset pair, so `*p` hands that pair back unchanged.
				The old code fell through to the `widthOfType` test below,
				where a memory struct's width of 2 looked like "the pointee is
				itself a two-word pointer"; it then READ the struct's leading
				members and called that a pointer. That is why `*q = *p` wrote
				one garbage word instead of copying the struct.
				*/
				if (node.dataType
					&& (node.dataType.kind === 'struct' || node.dataType.kind === 'union'
						|| (node.dataType.kind === 'array' && !isHandleArrayType(node.dataType)))) {
					const address = pointer.get();
					if (address instanceof PointerRet) {
						const aggregate = new RefPointerRet(glob, address.instructions,
							address.name, node.dataType, address.temporary,
							address.buildingAlias ?? null, address.blockIsBuilding === true);
						aggregate.setAttribute('isNearPointer', address.isNear === true
							|| node.dataType.isNear?.() === true);
						return aggregate;
					}
				}
				collector = this.getTempSymbol(node.dataType);
				if (widthOfType(node.dataType) >= 2) {
					/*
					Pointing at something that is itself two words (an `int **`,
					say): keep the old path, which hands back a pointer view of
					that location.
					*/
					result = this.visitAndRead(node.argument);
					result.concat_returns(this.operates(
						InstructionBuilder.reads('{op}', `${result.instructionReturn}_block`, `${result.instructionReturn}_pos`),
						collector
					));
					result.instructionReturn = collector.getAssemblySymbol();
					return result;
				}
				/*
				The value pointed at is a SINGLE word. It must be returned as a
				value of the dereferenced type -- NOT as the pointer object we
				read it through, otherwise `*p + 1` would be compiled as pointer
				arithmetic instead of an addition.
				*/
				const pointerValue = pointer.get();
				const target = collector.getAssemblySymbol();
				const block = pointerValue.blockIsBuilding
					? (pointerValue.buildingAlias ?? `${pointerValue.name}_block`) : null;
				const instructions = [pointerValue.instructions,
					block
						? InstructionBuilder.read(target, block, `${pointerValue.name}_pos`)
						: InstructionBuilder.reads(target, `${pointerValue.name}_block`, `${pointerValue.name}_pos`)];
				return valueClassOf(this.glob, node.dataType).create(this.glob, instructions,
					target, node.dataType, true);
			}
				break;
				
			case '!':
				result = this.visitAndRead(node.argument);
				temp = this.getTempSymbol(node.dataType);
				result.concat_returns(this.operates(
					InstructionBuilder.op('equal', '{op}', result.instructionReturn, 'false'),
					temp
				));
				return result;
		}
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @returns {Instruction}
	 * @todo Optimize for a common situation: Left side refers to a determined variable
	 * (which requires changes in LVal-getter as well)
	 * @todo I guess this won't result in any error. But who knows...
	 * @remarks This is an atomic operation for generation (at least so far). This feature is guaranteed by the LValGetter.
	 */
	/**
	 * Resolve a member (or element) access into a **reference** of that member.
	 *
	 * The result is either
	 *  - a `MemoryRefRet` : the member lives in memory, the reference holds the
	 *    pointer `P` (P_block / P_pos) pointing at it;
	 *  - a value class (`BasicRet`, `StructRefRet`, ...) : for registry structs,
	 *    whose members are plain named variables.
	 *
	 * @param {ASTNode} node
	 * @returns {VariableRet}
	 */
	/**
	 * Resolve `a.b` / `a[b]` into an LValue: a reference that can be read (`get`)
	 * and written (`set`).
	 *
	 * Three cases:
	 *  - the object is a **registry struct**: `a.b` is simply the variable `a.b`,
	 *    so nothing at all has to be computed;
	 *  - `a[i]`: the element address is the object address plus `i * size`;
	 *  - `a.b` (struct member): the offset has already been computed by the
	 *    semantic analyzer (`memberOffset` / `totalMemberOffset`).
	 *
	 * @param {MemberExpressionNode} node
	 * @returns {VariableRet}
	 */
	/* ------------------------------------------------------------------ *
	 * Array representations
	 *
	 * An array normally lives in memory and is reached through its
	 * `X_block` / `X_pos` pointer. When memory (or instructions) run short it
	 * may instead be held as a set of registers, as a name lookup, or -- for a
	 * constant array -- as a string. See mindcInfrastructure.js.
	 * ------------------------------------------------------------------ */

	/**
	 * How many elements an array symbol has.
	 * @param {SymbolEntry} symbol
	 * @returns {number}
	 */
	arrayLengthOf(symbol) {
		const type = symbol?.myType?.() ?? null;
		if (!type || type.kind !== 'array') return 0;
		/*
		A multidimensional array is one flat sequence when it travels as a
		handle or is laid out in registers. Use the product of all dimensions,
		not just the outermost `arraySize`.
		*/
		if (this.semantic?.arrayDimensionsOf) {
			const dimensions = this.semantic.arrayDimensionsOf(type);
			if (dimensions.length > 0) {
				let total = 1;
				let complete = true;
				for (const dimension of dimensions) {
					const value = Number(dimension);
					if (dimension === null || dimension === undefined
						|| !Number.isFinite(value) || value <= 0) {
						complete = false;
						break;
					}
					total *= value;
				}
				if (complete) return total;
			}
		}
		// `arraySize` may be a list of numbers, a single number, or the AST
		// literal node that the parser stored there.
		const asNumber = item => {
			if (item === null || item === undefined) return null;
			if (typeof item === 'number') return item;
			if (typeof item.value === 'number') return item.value;
			return null;
		};
		let sizes = (type && type.arraySize) ? type.arraySize : null;
		if (!Array.isArray(sizes)) sizes = [sizes];
		const numbers = sizes.map(asNumber).filter(n => n !== null && n > 0);
		if (numbers.length > 0) return numbers.reduce((a, b) => a * b, 1);
		if (type && type.size) return type.size;
		return symbol.size ?? 0;
	}

	/**
	 * Cells occupied by one element of an array, after any number of array
	 * dimensions have been peeled off.
	 *
	 * @param {TypeInfo?} type
	 * @returns {number}
	 */
	arrayElementSizeOf(type) {
		let current = type;
		while (current && current.isTypeInfo && current.kind === 'array') {
			current = current.pointerTo ?? null;
		}
		if (isNamePointerType(current)) return 1;
		return Number(current?.size) || 1;
	}

	/**
	 * The runtime descriptor for one array dimension.
	 *
	 * A parameter keeps every dimension in one array level (`vlaDimensions`
	 * is a list); a variable keeps one per nested level (`vlaDimension`).
	 *
	 * @param {TypeInfo?} type
	 * @param {number} index
	 * @returns {{expr: any, symbol: SymbolEntry}?}
	 */
	vlaDimensionAt(type, index) {
		let current = type;
		let at = 0;
		while (current && current.isTypeInfo && current.kind === 'array') {
			if (Array.isArray(current.arraySize)) {
				const list = Array.isArray(current.vlaDimensions) ? current.vlaDimensions : [];
				return list[index] ?? null;
			}
			if (at === index) return current.vlaDimension ?? null;
			current = current.pointerTo ?? null;
			at++;
		}
		return null;
	}

	/**
	 * Cells occupied by one value of an array type, multiplying runtime
	 * dimension cells where necessary.
	 *
	 * Returns null when a dimension is open (`int a[]`) rather than VLA.
	 *
	 * @param {TypeInfo?} type
	 * @param {Instruction} setup
	 * @returns {number|string|null}
	 */
	arrayCellCountOperand(type, setup) {
		if (!type || type.isTypeInfo !== true) return 1;
		if (type.kind !== 'array') return Number(type.size) || 1;
		const dims = this.semantic?.arrayDimensionsOf?.(type) ?? [];
		if (dims.length === 0) return Number(type.size) || 1;
		const multiply = (a, b) => {
			const target = this.getTempVariable();
			setup.concat(InstructionBuilder.op('mul', target, String(a), String(b)));
			return target;
		};
		let cells = 1;
		let dynamic = false;
		for (let i = 0; i < dims.length; i++) {
			const desc = this.vlaDimensionAt(type, i);
			if (desc?.expr) {
				if (!desc.symbol) return null;
				const operand = desc.symbol.getAssemblySymbol?.() ?? desc.symbol.name;
				cells = (!dynamic && cells === 1) ? operand : multiply(cells, operand);
				dynamic = true;
			} else {
				const n = Number(dims[i]);
				if (!Number.isFinite(n) || n <= 0) return null;
				cells = (typeof cells === 'number') ? cells * n : multiply(cells, n);
			}
		}
		const element = this.arrayElementSizeOf(type);
		if (typeof cells === 'number') return cells * element;
		return element === 1 ? cells : multiply(cells, element);
	}

	/**
	 * Cells per element of an array whose dimensions may be runtime values.
	 *
	 * Returns null when the type has no VLA dimension, so the ordinary
	 * compile-time ratio path stays untouched.
	 *
	 * @param {TypeInfo?} type
	 * @param {Instruction} setup Receives the multiplication instructions
	 * @returns {number|string|null}
	 */
	vlaStrideOperand(type, setup) {
		if (!type || type.kind !== 'array') return null;
		const dims = this.semantic?.arrayDimensionsOf?.(type) ?? [];
		if (dims.length === 0) return null;
		let hasVLA = false;
		for (let i = 0; i < dims.length; i++) {
			if (this.vlaDimensionAt(type, i)?.expr) { hasVLA = true; break; }
		}
		if (!hasVLA) return null;
		return this.arrayCellCountOperand(type, setup);
	}

	/**
	 * Emit `sizeof` for a VLA expression.
	 * @param {TypeInfo} type
	 * @param {boolean} isParameter
	 * @returns {IntRet}
	 */
	emitVlaSizeof(type, isParameter = false) {
		const intType = this.semantic.getTypeInfo('int');
		if (isParameter) {
			/*
			A VLA parameter is adjusted to a pointer in C. `sizeof(arr)` is the
			pointer pair, not the whole runtime array.
			*/
			return new IntRet(this.glob, [], String(widthOfType(type)), intType, false);
		}
		const setup = new Instruction();
		const cells = this.arrayCellCountOperand(type, setup);
		if (cells === null) {
			this.addError('sizeof() cannot determine the size of this open array', null);
			return new IntRet(this.glob, [], '0', intType, false);
		}
		return new IntRet(this.glob, setup, String(cells), intType, true);
	}

	/**
	 * Emit `lenof` for a VLA expression.
	 * @param {TypeInfo} type
	 * @param {number} level
	 * @returns {IntRet}
	 */
	emitVlaLenof(type, level = 0) {
		const intType = this.semantic.getTypeInfo('int');
		const desc = this.vlaDimensionAt(type, level);
		if (desc?.symbol) {
			return new IntRet(this.glob, [], desc.symbol.getAssemblySymbol?.() ?? desc.symbol.name,
				intType, false);
		}
		const dims = this.semantic?.arrayDimensionsOf?.(type) ?? [];
		const known = Number(dims[level]);
		if (Number.isFinite(known) && known > 0) {
			return new IntRet(this.glob, [], String(known), intType, false);
		}
		this.addError('lenof() cannot determine this VLA length', null);
		return new IntRet(this.glob, [], '0', intType, false);
	}

	/**
	 * The 1D view of a multidimensional array.
	 *
	 * The storage is row-major and contiguous, so an `int[2][3]` view is an
	 * `int[6]` whose element type is the innermost `int`. Handles, register
	 * layouts and nested-subscript lowering all use this view.
	 *
	 * @param {TypeInfo?} type
	 * @returns {TypeInfo?}
	 */
	flatArrayViewTypeOf(type) {
		if (!type || type.kind !== 'array') return type;
		const dimensions = this.semantic?.arrayDimensionsOf?.(type) ?? [];
		if (dimensions.length <= 1) return type;
		const total = dimensions.reduce((product, dimension) => {
			const value = Number(dimension);
			return product * (Number.isFinite(value) && value > 0 ? value : 1);
		}, 1);
		const element = this.semantic?.innermostArrayElementOf?.(type) ?? null;
		if (!element) return type;
		const flat = new TypeInfo('', 'array', total);
		flat.arraySize = [total];
		flat.pointerTo = element;
		flat.qualifiers = [...(type.qualifiers ?? [])];
		return flat;
	}

	/**
	 * Memory cells still free.
	 * @returns {number}
	 */
	remainingMemory() {
		if (!this.memory) return Infinity;
		try {
			// Total capacity: how much there *is*, not how much is left right now.
			return this.memory.memoryBlocks.reduce((sum, block) => sum + block.size, 0);
		} catch (e) {
			return Infinity;
		}
	}

	/**
	 * How many instructions may still be emitted.
	 * @returns {number}
	 */
	instructionBudget() {
		const limit = this.compiler?.extraConfig?.getAttribute('maxInstructions') ?? 1000;
		return Math.max(0, Number(limit) || 1000);
	}

	/**
	 * The names used by the `lookup` representation, taken from the content
	 * lists in mindcBase.js (they are what `lookup` + `sensor @name` can name).
	 * @param {number} length
	 * @returns {{category: string, names: string[]}}
	 */
	lookupNamesOf(length, options = {}, symbol = null) {
		/*
		`lookup <category> out i` then `sensor out2 <content> @name`: the names
		come from the content table, in id order, so index i really is content i.
		Names declared with `#pragma id` are part of the table; ids declared as
		`null` have no name at all and cannot be looked up.
		*/
		const table = this.contentTable;
		const strip = list => list.map(s => s.replace(/^@/, ''));
		const usable = category => {
			const names = table.namesOf(category);
			if (names.length < length) return null;
			const slice = names.slice(0, length);
			if (slice.some(name => table.idOf(category, name) === null)) return null;
			return slice;
		};
		const forced = options.forced ?? symbol?.requestedArrayImplementation ?? null;
		if (forced && forced.startsWith('embedded_lookup_')) {
			const suffix = forced.slice('embedded_lookup_'.length);
			const wanted = CATEGORY_ALIASES[suffix];
			if (wanted) {
				const names = usable(wanted === 'building' ? 'block' : wanted);
				if (names) return { category: wanted, names: strip(names) };
			}
		}
		for (const category of ['item', 'liquid', 'unit', 'block']) {
			const names = usable(category);
			if (names) return { category: category === 'block' ? 'building' : category, names: strip(names) };
		}
		return { category: 'item', names: [] };
	}

	/**
	 * The `#pragma id` / `#pragma var` definitions of this program.
	 * @returns {import('./mindcContent.js').ContentIdTable}
	 */
	/**
	 * Whether `#pragma id(...)` was used, which forbids the `lookup` based
	 * array representation.
	 * @returns {boolean}
	 */
	get lookupUnavailable() {
		const config = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		return config.lookupUnavailable === true || this.contentTable.hasOverrides === true;
	}

	get contentTable() {
		if (!this._contentTable) {
			this._contentTable = this.compiler?.extraConfig?.getAttribute('contentTable')
				?? new ContentIdTable();
			// The generator's `Globals` is built before this point in some paths
			if (this.glob && this.glob.semantic) this.glob.semantic.contentTable = this._contentTable;
		}
		return this._contentTable;
	}

	/**
	 * Which representation an array symbol uses. Decided once and remembered.
	 *
	 * An implementation asked for with `array("...")` always wins; otherwise
	 * memory is used while there is enough of it, and when it runs out the
	 * representation with the fewest instructions is taken.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {{type: string, implement: string?, reason: string}}
	 */
	/**
	 * Why an array has to stay in memory, or `null` if it may be held in
	 * registers.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {string?}
	 */
	forcedTraditionalReason(symbol) {
		if (symbol.isVolatile) return 'a volatile array must be kept in memory';
		if (symbol.myType()?.isVolatile?.()) return 'a volatile array must be kept in memory';
		const elementType = this.semantic?.innermostArrayElementOf?.(symbol.myType?.() ?? null) ?? null;
		if (elementType && !registerElementLayoutOf(elementType)) {
			return 'a complex element array must be kept in memory';
		}
		if (this.isInRecursiveFunction(symbol)) {
			return 'an array in a recursive function must be kept on the stack';
		}
		return null;
	}

	/**
	 * Whether `#pragma optimize(array)` is active.
	 * @returns {boolean}
	 */
	autoArrayOptimize() {
		const config = this.compiler?.extraConfig?.getAttribute('optimizeOption') ?? {};
		return config.doArrayOptimize === true;
	}

	/**
	 * Whether this array may be moved out of memory by the automatic cost
	 * model.
	 *
	 * Being able to index it is not enough: the address must never escape and
	 * the array must never be handed to another function, because both are
	 * decided before the generator picks a layout and both expect a block /
	 * offset pair. An explicit `array("...")` request is not checked here --
	 * the program asked for that layout, and semantic analysis has already
	 * refused the combinations that cannot work.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	automaticArraySelectionAllowed(symbol) {
		if (!this.autoArrayOptimize()) return false;
		if (symbol.myType?.()?.isVLA === true) return false;
		if (symbol.isAddressed === true) return false;
		if (symbol.arrayEscapes === true) return false;
		if (symbol.isExtern === true || symbol.isRemote === true) return false;
		if (symbol.isUnboundHandle === true || symbol.isCompoundLiteral === true) return false;
		/*
		A parameter's representation is settled from its call sites, before
		this pass runs. Picking a register layout here would disagree with the
		caller -- and with a call through a function pointer there are no notes
		to disagree with in the first place.
		*/
		if (symbol.kind === 'parameter') return false;
		if (this.arrayValueEscapes(symbol.name)) return false;
		return this.forcedTraditionalReason(symbol) === null;
	}

	/**
	 * Whether a bare occurrence of the array's name hands it over as a value
	 * (a pointer, a function argument, a return value).
	 *
	 * `arrayEscapes` records this for direct calls, but a call through a
	 * function pointer has no function symbol to leave a note on. Scanning the
	 * small set of expression positions where a bare name means "the array
	 * itself" catches both without guessing at types.
	 *
	 * @param {string} name
	 * @returns {boolean}
	 */
	arrayValueEscapes(name) {
		if (!this._arrayEscapeCache) this._arrayEscapeCache = new Map();
		if (this._arrayEscapeCache.has(name)) return this._arrayEscapeCache.get(name);
		let escapes = false;
		const seen = new Set();
		const walk = (node, parent = null, key = null) => {
			if (escapes || !node || typeof node !== 'object' || seen.has(node)) return;
			seen.add(node);
			if (Array.isArray(node)) { node.forEach(child => walk(child, parent, key)); return; }
			if (node.type === 'Identifier' && node.name === name) {
				const isArgument = parent
					&& (parent.type === 'FunctionCall' || parent.type === 'BuiltinCall')
					&& Array.isArray(parent.arguments) && parent.arguments.includes(node);
				const isInitializer = parent && parent.type === 'VariableDeclarator'
					&& parent.initializer === node;
				const isAssigned = parent && parent.type === 'AssignmentExpression'
					&& (parent.left === node || parent.right === node);
				const isReturned = parent && parent.type === 'ReturnStatement';
				/*
				A bare array in `a + 1`, `(int)a` or a conditional decays to a
				pointer. That path can still expect the numeric block ABI.
				*/
				const isArithmetic = parent && ['BinaryExpression',
					'ConditionalExpression', 'CastExpression'].includes(parent.type);
				const isUnaryValue = parent && parent.type === 'UnaryExpression'
					&& parent.operator !== '&';
				if (isArgument || isInitializer || isAssigned || isReturned
					|| isArithmetic || isUnaryValue) {
					escapes = true;
					return;
				}
			}
			for (const childKey of ['children', 'statements', 'body', 'consequent', 'alternate',
				'test', 'update', 'init', 'expression', 'argument', 'left', 'right',
				'initializer', 'declarators', 'arguments', 'callee', 'functions',
				'globalDeclarations']) {
				const child = node[childKey];
				if (Array.isArray(child)) child.forEach(c => walk(c, node, childKey));
				else if (child && typeof child === 'object') walk(child, node, childKey);
			}
		};
		walk(this.ast);
		this._arrayEscapeCache.set(name, escapes);
		return escapes;
	}

	arrayStyleFor(symbol) {
		/*
		An inlined parameter has no style of its own: it borrows the caller's.
		*/
		if (symbol?.arrayAliasOf) return this.arrayStyleFor(symbol.arrayAliasOf);
		/*
		A content_t array needs registers: a memory cell cannot keep a handle.
		Semantic analysis refuses the layouts the source can name; recursion is
		only known here, and it forces the stack (memory) layout.
		*/
		const firstElement = this.semantic?.innermostArrayElementOf?.(symbol?.myType?.() ?? null) ?? null;
		if (firstElement?.name === 'content_t') {
			const forced = this.forcedTraditionalReason(symbol);
			if (forced && !symbol.contentArrayMemoryReported) {
				symbol.contentArrayMemoryReported = true;
				this.addError(
					`A content_t array cannot be kept in memory: '${symbol.name}' is `
					+ `forced into the traditional layout (${forced}), but its `
					+ `elements are content handles`,
					symbol.location ?? null);
			}
		}
		/*
		A VLA is always a runtime-strided memory array. It cannot be a handle
		(one packed length cannot describe `arr[sz][sz + 1]`) and it cannot be
		an embedded register layout (its length is not known).
		*/
		if (symbol?.myType?.()?.isVLA === true) {
			symbol.chosenArrayStyle = { type: 'traditional', implement: null, reason: 'VLA' };
			return symbol.chosenArrayStyle;
		}
		/*
		A `byname` pointer element is one register holding a target name. Keep
		these arrays in the register layout by default; the memory layout would
		need a separate name-pointer-in-memory representation.
		*/
		const elementType = this.semantic?.innermostArrayElementOf?.(symbol?.myType?.() ?? null) ?? null;
		const elementLayout = elementType ? registerElementLayoutOf(elementType) : null;
		if (elementLayout?.kind === 'name-pointer'
			&& !symbol?.requestedArrayImplementation) {
			symbol.chosenArrayStyle = { type: 'embedded', implement: 'divided',
				reason: 'byname pointer elements' };
			return symbol.chosenArrayStyle;
		}
		if (symbol?.chosenArrayStyle) {
			/*
			Semantic analysis chose this layout from the facts it can see, and
			one fact it cannot see is recursion (`recursiveInfo` is built by the
			optimizer). Recursion outranks everything a declaration could
			request -- but NOT the shape a parameter or a `remote` array arrives
			in, which is decided before recursion in this function too, so the
			order here stays the order the choice would have been made in.
			*/
			const cached = symbol.chosenArrayStyle;
			const forced = this.forcedTraditionalReason(symbol);
			if (forced && cached.reason !== 'array parameter' && cached.reason !== 'remote array') {
				symbol.chosenArrayStyle = { type: 'traditional', implement: null, reason: forced };
				return symbol.chosenArrayStyle;
			}
			return cached;
		}
		/*
		A parameter that is handed a non-memory array has to keep that shape:
		the call site gives it names, not an address. Saying so here is also what
		stops the array from being given memory of its own, and what lets
		`arraySymbolOf` pick the by-name path instead of stepping a pointer.
		*/
		if (symbol?.arrayParamRep === 'handle') {
			symbol.chosenArrayStyle = { type: 'embedded', implement: 'divided', reason: 'array parameter' };
			return symbol.chosenArrayStyle;
		}
		/*
		An ordinary in-memory array parameter is passed as a pointer, exactly as
		it always was -- and it must NOT be auto-selected into a register layout
		just because its own length is unknown (`int p[]`).
		*/
		if (symbol?.arrayParamRep === 'traditional') {
			symbol.chosenArrayStyle = { type: 'traditional', implement: null, reason: 'array parameter' };
			return symbol.chosenArrayStyle;
		}
		/*
		A `remote` array stores nothing here: its elements are registers of the
		other processor. So it must never be given memory of its own (which is
		what the automatic choice below would do), and its own requested layout
		-- if any -- is what says how those elements are named.
		*/
		if (symbol.isRemote === true) {
			symbol.chosenArrayStyle = { type: 'embedded', implement: 'divided',
				reason: 'remote array' };
			return symbol.chosenArrayStyle;
		}
		const forced = this.forcedTraditionalReason(symbol);
		if (forced) {
			symbol.chosenArrayStyle = { type: 'traditional', implement: null, reason: forced };
			return symbol.chosenArrayStyle;
		}
		const type = symbol.myType();
		const length = this.arrayLengthOf(symbol);
		const size = this.arrayElementSizeOf(type);
		/*
		Hand-declared ids mean the processor's own `lookup` tables may disagree
		with them, so an array is not allowed to use names as its storage.
		*/
		const lookup = this.lookupUnavailable
			? { category: 'item', names: [] }
			: this.lookupNamesOf(length);
		/*
		Declaring ids by hand makes the processor's own `lookup` tables
		untrustworthy, so an array may never use them -- not even one that asks
		for `array("embedded_lookup", ...)` outright. Such a request falls back
		to the plain register layout.
		*/
		let requested = symbol.requestedArrayImplementation ?? null;
		if (this.lookupUnavailable && requested === 'embedded_lookup') {
			requested = 'embedded';
			this.addWarning?.('lookup arrays are disabled by #pragma id; using the register layout instead');
		}
		const autoSelect = !requested && this.automaticArraySelectionAllowed(symbol);
		const accesses = autoSelect
			? this.countArrayAccesses(symbol.name)
			: { constant: 0, dynamic: 0 };
		const style = selectArrayImplementation({
			length, size,
			isConst: symbol.isConst === true,
			values: symbol.arrayInitialValues ?? null,
			availableMemory: symbol.memoryAllocationFailed ? 0 : this.remainingMemory(),
			instructionBudget: this.instructionBudget(),
			targetVersion: this.semantic.targetVersion ?? this.compiler?.config?.getAttribute('targetVersion') ?? 0,
			requested,
			lookupNames: lookup.names,
			singleCell: elementLayout?.kind === 'cell',
			lookupCapable: elementLayout?.kind === 'cell'
				|| packedStructLookupCompatible(elementType),
			autoSelect,
			accessCount: accesses.dynamic,
			constantAccessCount: accesses.constant
		});
		symbol.chosenArrayStyle = style;
		symbol.lookupCategory = lookup.category;
		return style;
	}

	/**
	 * Build the `ArrayRet` describing an array symbol.
	 * @param {SymbolEntry} symbol
	 * @param {PointerRet} pointer Address of the first element (traditional layout)
	 * @returns {import('./mindcInfrastructure.js').ArrayRet}
	 */
	/**
	 * The building a fixed array may keep directly in `_block`.
	 *
	 * Only arrays that do not escape may use it: a pointer variable, a call
	 * argument or `&a` can still be stored where the numeric block id ABI is
	 * expected.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {string?}
	 */
	arrayNativeBlockOf(symbol) {
		if (!symbol || symbol.arrayEscapes
			|| symbol.isExtern || symbol.nativeBlockUnsafe) return null;
		if (this.arrayValueEscapes(symbol.name)) return null;
		return fixedBuildingAliasOf(this.glob, symbol);
	}

	arrayRetFor(symbol, pointer) {
		const glob = this.glob;
		/*
		An inlined parameter is the caller's array, not an array of its own.
		This has to be checked before anything that would give the parameter a
		representation of its own (a handle, or a fresh register layout).
		*/
		if (symbol?.arrayAliasOf) return this.arrayViewOf(symbol.arrayAliasOf);
		const flatType = this.flatArrayViewTypeOf(symbol?.myType?.() ?? null);
		/*
		A parameter holding NAMES instead of an address. Every access goes
		through `read` / `write <device> <the name>`, which is the only way to
		reach an array that has no address -- and the only way that writes back
		into the caller's array.
		*/
		if (symbol?.arrayParamRep === 'handle') {
			/*
			The parameter holds a HANDLE: two registers with the entry points of
			the get / set helpers of the array it was handed. No device register
			is needed -- the helper was built for the caller's array and already
			knows which processor to talk to.
			*/
			const length = this.arrayLengthOf(symbol) || 0;
			return new ArrayHandleRet(glob, symbol.getAssemblySymbol(), flatType, length,
				[], symbol.hasSliceOffset === true);
		}
		const style = this.arrayStyleFor(symbol);
		const type = flatType;
		const length = this.arrayLengthOf(symbol);
		/*
		A remote array is not stored here: its elements are registers of the
		other processor, so the array view has to name that processor. Only the
		last `read` / `write` changes -- the lookup table itself (item, liquid,
		unit, building) is a property of the game, so both sides share it.
		*/
		const deviceReg = symbol.isRemote
			? remoteDeviceRegOf(symbol.getAssemblySymbol()) : null;
		const ret = arrayRetOf(glob, style, {
			pointer, type, length, deviceReg,
			baseName: symbol.getAssemblySymbol(),
			category: symbol.lookupCategory ?? 'item',
			names: this.lookupNamesOf(length, {}, symbol).names,
			values: symbol.arrayInitialValues ?? new Array(length).fill(0),
			allowFormula: symbol.arrayImplementationAuto === true
				|| style.reason === 'automatic cost model'
		});
		/*
		For `embedded.divided` every access emits one `select` per element, so
		`m` accesses cost `m * n` instructions: the array gets copied into every
		call site. Above a handful of accesses it is shorter to emit the chain
		once as a helper and call it. A CONSTANT subscript needs no chain at
		all, so those do not count.
		*/
		if (style?.type === 'embedded' && style?.implement === 'divided') {
			const sites = this.countDynamicSubscripts(symbol.name);
			const elementType = this.semantic?.innermostArrayElementOf?.(symbol.myType?.() ?? null) ?? null;
			const elementLayout = elementType ? registerElementLayoutOf(elementType) : null;
			const elementWidth = elementLayout?.kind === 'struct'
				? Math.max(1, elementLayout.components ?? 1) : 1;
			if (elementWidth > 1) {
				/*
				A flat struct element is W leaf registers. The existing inline
				path emits one N-wide select chain per accessed leaf; above the
				call-overhead break-even it is shorter to keep the flat-slot
				helper body once and call it from the access sites. Constant
				subscripts stay direct and are not counted.
				*/
				if (sites > 0 && length >= 2) {
					const objective = this.compiler?.extraConfig
						?.getAttribute?.('optimizeOption')?.arrayHelperMode ?? 'balanced';
					const getPlan = chooseCellHelperPlan({
						kind: 'get', length, width: elementWidth, dynamic: false,
						objective, instructionBudget: this.instructionBudget()
					});
					const setPlan = chooseCellHelperPlan({
						kind: 'set', length, width: elementWidth, dynamic: false,
						objective, instructionBudget: this.instructionBudget()
					});
					const helperBodyCost = getPlan.estimate + setPlan.estimate;
					const callCost = 8; // slot arithmetic + call/return
					if (sites * Math.max(0, length - callCost) > helperBodyCost) {
						ret.useFlatStructHelper = true;
					}
				}
			} else if (length >= 4) {
				const perSite = length;			// inline: a `set` plus `n - 1` selects
				const helperCost = 5;			// set index, call, restore the stack
				if (sites >= 2 && sites * perSite > sites * helperCost + (length - 1)) {
					ret.useAccessHelper = true;
				}
			}
		}
		return ret;
	}

	/**
	 * The root identifier of a subscript chain (`a[i][j]` -> `a`), or `null`.
	 *
	 * @param {any} node
	 * @returns {string?}
	 */
	arrayBaseOfSubscript(node) {
		let current = node;
		let guard = 0;
		while (current && guard++ < 16) {
			const object = current.children?.[0] ?? current.object ?? null;
			if (current.type !== 'MemberExpression' || !object) return null;
			if (object.type === 'Identifier') return String(object.name);
			current = object;
		}
		return null;
	}

	/**
	 * Whether a subscript is a literal the code generator will not have to
	 * compute. More complicated constant expressions are counted as dynamic:
	 * overestimating the traditional cost is safer than underestimating it.
	 *
	 * @param {any} node
	 * @returns {boolean}
	 */
	isLiteralSubscript(node) {
		if (!node) return false;
		if (node.type === 'NumericLiteral') return true;
		if (node.type === 'UnaryExpression'
			&& (node.operator === '-' || node.operator === '+')) {
			return this.isLiteralSubscript(node.argument);
		}
		return false;
	}

	/**
	 * Count constant and dynamic accesses to one array in the whole program.
	 *
	 * A multi-dimensional subscript is ONE access (`a[i][j]`), so the walker
	 * counts the outer node and then only descends into its index.
	 *
	 * @param {string} name
	 * @returns {{constant: number, dynamic: number}}
	 */
	countArrayAccesses(name) {
		if (!this._arrayAccessCounts) this._arrayAccessCounts = new Map();
		if (this._arrayAccessCounts.has(name)) return this._arrayAccessCounts.get(name);
		const result = { constant: 0, dynamic: 0 };
		const seen = new Set();
		const walk = node => {
			if (!node || typeof node !== 'object' || seen.has(node)) return;
			seen.add(node);
			if (Array.isArray(node)) { node.forEach(walk); return; }
			let counted = false;
			if (node.type === 'MemberExpression' && node.getAttribute?.('computed')
				&& this.arrayBaseOfSubscript(node) === name) {
				const subscript = node.children?.[1] ?? node.property ?? null;
				if (this.isLiteralSubscript(subscript)) result.constant++;
				else result.dynamic++;
				// The base chain belongs to this same access; only the index may
				// contain another array access (`a[b[i]]`).
				if (subscript) walk(subscript);
				counted = true;
			}
			if (counted) return;
			for (const key of ['children', 'statements', 'body', 'consequent', 'alternate',
				'test', 'update', 'init', 'expression', 'argument', 'left', 'right',
				'initializer', 'declarators', 'arguments', 'callee', 'functions',
				'globalDeclarations']) {
				const c = node[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(this.ast);
		this._arrayAccessCounts.set(name, result);
		return result;
	}

	/**
	 * How many places take a NON constant subscript of this array.
	 *
	 * @param {string} name
	 * @returns {number}
	 */
	countDynamicSubscripts(name) {
		if (!this._subscriptCounts) this._subscriptCounts = new Map();
		if (this._subscriptCounts.has(name)) return this._subscriptCounts.get(name);
		let count = 0;
		const seen = new Set();
		const walk = node => {
			if (!node || typeof node !== 'object' || seen.has(node)) return;
			seen.add(node);
			if (Array.isArray(node)) { node.forEach(walk); return; }
			if (node.type === 'MemberExpression' && node.getAttribute?.('computed')
				&& node.children?.[0]?.type === 'Identifier'
				&& node.children[0].name === name) {
				count++;
			}
			for (const key of ['children', 'statements', 'body', 'consequent', 'alternate',
				'test', 'update', 'init', 'expression', 'argument', 'left', 'right',
				'initializer', 'declarators', 'arguments', 'callee', 'functions',
				'globalDeclarations']) {
				const c = node[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(this.ast);
		this._subscriptCounts.set(name, count);
		return count;
	}

	/**
	 * Whether the symbol is an array that is not laid out in memory.
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	arraySymbolOfIdentifier(symbol) {
		const type = symbol?.myType?.() ?? null;
		return !!type && type.kind === 'array';
	}

	/**
	 * The array symbol a subscript is applied to, if any.
	 * @param {ASTNode} node
	 * @returns {SymbolEntry?}
	 */
	arraySymbolOf(node) {
		if (node.type !== 'Identifier' && node.getAttribute?.('isCompoundLiteral') !== true) return null;
		const symbol = (node.type === 'Identifier')
			? this.currentScope.lookup(node.name)
			: (node.compoundSymbol ?? null);
		if (!symbol) return null;
		const type = symbol.myType();
		if (!type || type.kind !== 'array') return null;
		if (this.arrayStyleFor(symbol).type === 'traditional') return null;
		return symbol;
	}

	resolveMemberExpression(node, wantCell = false) {
		const glob = this.glob;
		if (node.getAttribute('stringAccess')) {
			// Special string access: read one word out of the string
			const finalSymbol = this.getTempSymbol(this.semantic.getTypeInfo('char'));
			const reading = this.operatesReads(node.children.map(child => this.visit(child)),
				this.operatesWrite(
					InstructionBuilder.read('{op_write}', '{op_r0}', '{op_r1}'), finalSymbol));
			return new BasicRet(glob, reading.instructions, reading.instructionReturn, node.dataType, true);
		}

		/*
		`slice(a, 1, 4)[0]`: the object is a view, not storage. Build the
		packed handle and index through it -- the same slot access a bound
		handle gets.
		*/
		if (node.children[0]?.type === 'BuiltinCall'
			&& node.children[0].functionName === 'slice') {
			const view = this.arrayViewForArgument(node.children[0]);
			if (view instanceof ArrayRet) {
				const indexNode = node.children[1];
				const index = (indexNode.type === 'NumericLiteral'
					&& Number.isInteger(Number(indexNode.value)))
					? Number(indexNode.value) : this.visitAndRead(indexNode);
				return view.element(index);
			}
		}
		let objectRoot = node.children[0];	// Altered if a total offset is known
		const object = this.getLValue(objectRoot);
		/*
		`q.data[i]` where `q.data` is a handle MEMBER: the object is already a
		packed handle view, so the subscript is one slot access through the
		packed get / set helpers. Stepping from the member's own cell (the
		general path below) read `q.data_block` / `q.data_pos`, which do not
		exist -- the cell holds the handle, not an address.
		*/
		if (object instanceof ArrayHandleRet
			&& (objectRoot.type === 'MemberExpression' || objectRoot.type === 'UnaryExpression')) {
			const subscript = this.visitAndRead(node.children[1]);
			const subscriptValue = ExportRet(glob, subscript,
				node.children[1].dataType ?? null);
			return object.element(subscriptValue);
		}

		/*
		A remote array: every element is a register of the other processor, so
		the subscript only decides WHICH NAME is read over there.
		*/
		if (object instanceof RemoteArrayRet) {
			const indexNode = node.children[1];
			if (indexNode.type === 'NumericLiteral' && Number.isInteger(Number(indexNode.value))) {
				return object.subscript(Number(indexNode.value));
			}
			return object.subscript(this.visitAndRead(indexNode));
		}
		/*
		A remote array named after a lookup table: `lookup` + `sensor @name`
		produce the element name (identical on both sides), so the subscript
		picks the name and only the final `read` / `write` is remote.
		*/
		if (object instanceof LookupArrayRet && object.deviceReg) {
			const indexNode = node.children[1];
			if (indexNode.type === 'NumericLiteral' && Number.isInteger(Number(indexNode.value))) {
				return object.element(Number(indexNode.value));
			}
			return object.element(this.visitAndRead(indexNode));
		}
		/*
		A struct element of a remote array: every member is a remote register.
		Bitfields, nested structs and `byname` members are resolved by the
		remote struct reference itself.
		*/
		if (object instanceof RemoteStructRet) {
			return object.member(node.children[1].name, node.dataType);
		}
		if (object instanceof PackedStructRet) {
			return object.member(node.children[1].name, node.dataType);
		}
		/*
		A dynamic lookup element or a handle slot that stores a packed struct:
		wrap the raw cell in the packed struct view before resolving a member.
		*/
		if (object.getAttribute?.('isPackedStructSlot') === true
			&& typeof object.packedRef === 'function') {
			return object.packedRef().member(node.children[1].name, node.dataType);
		}

		// Registry struct: every member is a variable of its own, named `X.member`
		if (object instanceof RegistryStructRet) {
			/*
			`int *byname ptr` as a member: the register `X.ptr` holds a NAME, so
			the member is a name pointer -- `*s.ptr` is one `read @this`, not a
			step through a block/offset pair that does not exist.
			*/
			if (node.getAttribute('memberByname') === true) {
				/*
				A dynamically selected element has no single compile-time name
				for this member. `SelectedRegisterRet` selects the name register
				of the chosen element instead.
				*/
				if (object.getAttribute?.('isDynamicStruct') === true) {
					return object.member(node.children[1].name, node.dataType);
				}
				return new NamePointerRet(glob, object.instructions ?? [],
					`${object.instructionReturn}.${node.children[1].name}`,
					node.dataType, false);
			}
			const memberInfo = node.memberInfo ?? null;
			/*
			A handle MEMBER of a registry struct is the register `X.member`.
			Reading it is the packed handle (one word); writing it replaces the
			handle. `wantCell` asks for the WRITABLE register itself, which is
			the same name -- only a memory-backed member needs a separate
			reference.
			*/
			if (memberInfo?.isHandleMember === true) {
				const name = `${object.instructionReturn}.${node.children[1].name}`;
				if (wantCell) {
					const cell = new BasicRet(glob, object.instructions ?? [], name,
						node.dataType, false);
					cell.setAttribute('isFromRegStruct', true);
					return cell;
				}
				return object.member(node.children[1].name, node.dataType);
			}
			if (memberInfo?.isBitfield === true) {
				const storage = object.member(memberInfo.storageName,
					this.semantic.getTypeInfo('int'));
				return new BitfieldRet(glob, storage, node.dataType,
					memberInfo.bitOffset, memberInfo.bitWidth, memberInfo.isSigned);
			}
			return object.member(node.children[1].name, node.dataType);
		}
		/*
		A name-based struct pointer: `p.m` already holds the NAME of the member,
		so `p->m` is one `read @this p.m` and needs no address at all.
		*/
		if (object instanceof NameStructPointerRet) {
			/*
			`NameSlotRet` already knows both halves of the member: `get()`
			returns the value (including a NamePointerRet for a byname pointer
			member), and `set()` writes through the member's name. Wrapping a
			member that carries a name in a fresh NamePointerRet made reads work
			but turned every assignment into a detached temporary.

			For a handle member, `wantCell` asks for the writable name slot
			(binding `p->data = arr`) while a read returns an ArrayHandleRet
			whose packed word was read from the named register.
			*/
			return object.member(node.children[1].name, node.dataType,
				wantCell, node.memberInfo ?? null);
		}
		/*
		`p->m` on a remote struct pointer: one `read`/`write` of the member name
		this packet carries, against the other processor.
		*/
		if (object instanceof RemoteStructPointerRet) {
			return object.member(node.children[1].name, node.dataType);
		}
		/*
		`(*p).m`: the whole dereference of a name based struct pointer. Its
		members are reached through the names the packet carries.
		*/
		if (object.getAttribute?.('isNameStructDeref') === true) {
			return object.member(node.children[1].name, node.dataType,
				wantCell, node.memberInfo ?? null);
		}

		/*
		A struct that a function returned BY VALUE is not in memory either --
		its members are registers named `X.member`, exactly like a registry
		struct. Stepping a pointer (what the code below does) would read
		through a null address, because `getLValue` has no storage to point at
		for a call.
		*/
		const objectType = objectRoot.dataType ?? null;
		const isStructLike = !!objectType
			&& (objectType.kind === 'struct' || objectType.kind === 'union');
		/*
		Only for a CALL: `getLValue` has no storage to hand out for one and
		falls back to `null` (an ImmediateRet). Any other expression keeps the
		behaviour it had, including structs that really are in memory.
		*/
		const hasNoStorage = objectRoot.type === 'FunctionCall';
		if (isStructLike && hasNoStorage) {
			const value = ExportRet(glob, this.visitAndRead(objectRoot), objectType);
			if (!(value instanceof PointerRet)) {
				const holder = new RegistryStructRet(glob, value.instructions,
					value.instructionReturn, objectType, value.temporary);
				return holder.member(node.children[1].name, node.dataType);
			}
		}

		/* From here on the object lives in memory and we need its address. */
		/*
		The `near` promise can arrive on the Ret that was just read, or only on
		the object's type (an explicit `near` declaration). Both mean the same
		thing -- the object cannot cross a block -- and both have to reach the
		address below, or a member offset falls back to `__pointerForward`.
		*/
		const isNearPointerHere = object.isNear === true
			|| object.type?.isNear?.() === true
			|| objectRoot?.dataType?.isNear?.() === true;
		let knownTotalOffset = null;
		let index = null;
		let setup = new Instruction();

		if (node.getAttribute('computed')) {
			/*
			An array that is not laid out in memory: the elements are registers
			(or, for a constant array, a string), and the subscript picks one of
			them instead of stepping a pointer.
			*/
			const arraySymbol = this.arraySymbolOf(objectRoot);
			if (arraySymbol) {
				/*
				A compound literal array that is held in registers still has to
				be filled before an element is read. Evaluating the literal here
				emits exactly those writes and returns a (discarded) reference.
				*/
				const compoundSetup = objectRoot.getAttribute?.('isCompoundLiteral') === true
					? this.visit(objectRoot) : null;
				/*
				Hand over the WHOLE subscript value, not just its name: the name
				alone loses the instructions that computed it, so `b[i + 4]`
				would read from an uninitialised register.
				*/
				const subscript = this.visitAndRead(node.children[1]);
				const subscriptValue = ExportRet(glob, subscript,
					node.children[1].dataType ?? null);
				const element = this.arrayRetFor(arraySymbol, null).element(subscriptValue);
				if (compoundSetup && compoundSetup.instructions?.length) {
					element.instructions = [
						...compoundSetup.instructions,
						...(element.instructions ?? [])
					];
				}
				element.setAttribute('isNearPointer', isNearPointerHere);
				element.setAttribute('isFromRegStruct', false);
				/*
				A struct element is an LValue made of several member registers.
				Return its structured reference, not the one-register slot, so a
				following `.member` access takes the registry-struct path.
				A packed lookup element is already the structured reference.
				*/
				if (registerElementLayoutOf(node.dataType)?.kind === 'struct'
					&& element.getAttribute?.('isPackedStruct') !== true
					&& element.getAttribute?.('isPackedStructSlot') !== true) {
					/*
					A handle element is already a structured reference; calling
					get() on it would materialize the whole struct into a
					temporary and make a following `.member` write land there
					instead of in the array.
					*/
					if (element instanceof StructRefRet) return element;
					return element.get();
				}
				return element;
			}
			// Array subscript: evaluate the index first
			index = this.visitAndRead(node.children[1]);
			setup.concat(index);
		} else if (node.hasAttribute('totalSource') && node.hasAttribute('totalMemberOffset')
			&& node.getAttribute('operator') !== '->') {
			// The semantic analyzer already folded `a.b.c` into `a` + a total offset
			/*
			Only for `.`: `h.p->x` is NOT a walk from `h`. `h.p` is a pointer that
			has to be DEREFERENCED first, and folding past the arrow made the base
			`h` itself -- so the member was read at `h_block` / `h_pos`, which do
			not exist for a struct held in registers.
			*/
			objectRoot = node.getAttribute('totalSource');
			knownTotalOffset = node.getAttribute('totalMemberOffset');
		}
		const objectValue = (objectRoot === node.children[0]) ? object.get()
			: this.getLValue(objectRoot).get();
		/*
		A PointerRet already carries its own setup instructions, and `offset()`
		below reuses them. Concatenating it here as well emitted every compound
		literal initializer twice.
		*/
		if (!(objectValue instanceof PointerRet)) setup.concat(objectValue);	// Deferred evaluation

		/**
		 * The address of the object itself: `get()` already made sure that a pointer
		 * stored in memory has been read out.
		 * @type {PointerRet}
		 */
		const objectAddress = (objectValue instanceof PointerRet) ? objectValue
			: new RefPointerRet(glob, [], objectValue.name, objectValue.type, objectValue.temporary);
		objectAddress.setAttribute('isNearPointer', isNearPointerHere);

		/**
		 * How far to move: either a constant (struct member) or `index * size`.
		 * @type {number | string}
		 */
		let step;
		if (node.getAttribute('computed')) {
			const vlaStride = this.vlaStrideOperand(node.dataType, setup);
			const ratio = node.dataType.size > 0 ? node.dataType.size : 1;
			if (knownTotalOffset !== null && knownTotalOffset !== undefined) {
				step = knownTotalOffset;
			} else if (vlaStride !== null) {
				if (typeof vlaStride === 'number') {
					if (vlaStride > 1) {
						if (node.children[1].type === 'NumericLiteral') {
							step = vlaStride * node.children[1].value;
						} else {
							const scaled = this.getTempVariable();
							setup.concat(InstructionBuilder.op('mul', scaled,
								index.instructionReturn, vlaStride));
							step = scaled;
						}
					} else {
						step = index.instructionReturn;
					}
				} else {
					const scaled = this.getTempVariable();
					setup.concat(InstructionBuilder.op('mul', scaled,
						index.instructionReturn, vlaStride));
					step = scaled;
				}
			} else if (ratio > 1) {
				if (node.children[1].type === 'NumericLiteral') {
					step = ratio * node.children[1].value;
				} else {
					const scaled = this.getTempVariable();
					setup.concat(InstructionBuilder.op('mul', scaled, index.instructionReturn, ratio));
					step = scaled;
				}
			} else {
				step = index.instructionReturn;
			}
		} else {
			step = knownTotalOffset ?? node.getAttribute('memberOffset');
		}

		// Moving the pointer is the only thing left to do
		/*
		A remote struct pointer reaches members by NAME, which needs
		`#pragma optimize(struct_pointer)`. Without it the pointer carries an
		address instead -- and stepping an address on another processor is not
		something the machine can do, so this used to surface as an internal
		error with no hint about the pragma.
		*/
		if (objectAddress instanceof RemotePointerRet && !this.structNamePointerAllowed(
			objectAddress.pointee ?? objectAddress.type?.pointerTo ?? null)) {
			this.addError(`A 'remote' pointer to a struct reaches its members by name, `
				+ `which needs '#pragma optimize(struct_pointer)' (and a flat struct); `
				+ `without it there is no way to step a member on the other processor`,
				node.location ?? null);
			return new MemoryRefRet(glob, [], 'null', node.dataType ?? null, true);
		}
		const address = objectAddress.offset(step);

				// Whatever the member is, we now hold its address
		const instructions = [setup, address.instructions];
		/*
		A handle MEMBER in a struct that lives in memory: the member's cell
		holds the PACKED handle, so reading it is one `read` and the value is
		an ArrayHandleRet. Returning the member's address (what every other
		array member gets) made `q.data[i]` step from the handle's own cell.
		`wantCell` asks for the writable reference instead, which is what
		`q.data = ...` writes through.
		*/
		const handleMemberInfo = node.memberInfo ?? null;
		if (handleMemberInfo?.isHandleMember === true) {
			const reference = new MemoryRefRet(glob, instructions, address.name,
				node.dataType, true);
			reference.buildingAlias = address.buildingAlias ?? null;
			reference.blockIsBuilding = address.blockIsBuilding === true;
			reference.slotIsShared = address.sharedAddress === true;
			reference.setAttribute('isNearPointer', isNearPointerHere);
			reference.setAttribute('isFromRegStruct', false);
			if (wantCell) return reference;
			const value = reference.get();
			return new ArrayHandleRet(glob, value.name, node.dataType, 0,
				value.instructions ?? [],
				handleMemberInfo.handleHasSliceOffset === true);
		}
		/*
		A member that is an array / struct / union is delivered BY REFERENCE: its
		value IS the address, nothing is stored there. Returning a MemoryRefRet made
		`a.data[2]` read two words out of the array's own data and mistake them for
		the pointer it was supposed to step from.
		*/
		if (this.deliversByReference(node.dataType && node.dataType.kind)) {
			const byRef = new RefPointerRet(glob, instructions, address.name, node.dataType,
				true, address.buildingAlias ?? null, address.blockIsBuilding === true);
			byRef.sharedAddress = address.sharedAddress === true;
			byRef.setAttribute('isNearPointer', isNearPointerHere);
			byRef.setAttribute('isFromRegStruct', false);
			/*
			The value IS an address, not a group of `<name>.<member>` registers.
			The declaration path may RENAME a value into the new variable
			instead of copying it; renaming this temp only rewrote
			`<temp>_block` / `<temp>_pos` and left `w.x` / `w.y` uninitialised
			(`P w = arr[2];` read 0). `MemoryRefRet` marks itself for exactly
			this reason; the aggregate wrapper has to keep the marker too.
			*/
			if (node.dataType && (node.dataType.kind === 'struct'
				|| node.dataType.kind === 'union')) {
				byRef.setAttribute('disallowReplacement', true);
			}
			return byRef;
		}
		const reference = new MemoryRefRet(glob, instructions,
			address.name, node.dataType, true);
		reference.buildingAlias = address.buildingAlias ?? null;
		reference.blockIsBuilding = address.blockIsBuilding === true;
		reference.slotIsShared = address.sharedAddress === true;
		reference.setAttribute('isNearPointer', isNearPointerHere);	// inherit the feature
		reference.setAttribute('isFromRegStruct', false);
		const bitfieldInfo = node.memberInfo ?? null;
		if (bitfieldInfo?.isBitfield === true) {
			return new BitfieldRet(glob, reference, node.dataType,
				bitfieldInfo.bitOffset, bitfieldInfo.bitWidth, bitfieldInfo.isSigned);
		}
		/*
		The same member, but in a struct that lives in memory: the name is READ
		out of the struct first, and only then is it a name pointer.
		*/
		if (node.getAttribute('memberByname') === true) {
			return new MemoryNamePointerRet(glob, reference, node.dataType, true);
		}
		return reference;
	}

	/**
	 * Whether a member of the given kind is delivered "by reference" (i.e. no copy
	 * is made when it is read) instead of being read out of memory.
	 * 
	 * @param {string?} kind 
	 * @returns {boolean}
	 */
	deliversByReference(kind) {
		return ['array', 'struct', 'union'].includes(kind);
	}

	getLValue(left) {
		const glob = this.glob;
		/*
		`(struct P){...}.x = 1` / `*(&(int){3})`: a compound literal is an
		lvalue in C. Its generator path already produced the initialization
		instructions together with a reference to the hidden object.
		*/
		if (left.getAttribute?.('isCompoundLiteral') === true) {
			return this.visit(left);
		}
		switch (left.type) {
			case 'Identifier': {
				const identity = this.currentScope.lookup(left.name);
				if (!identity) {

					throw new InternalGenerationFailure(`Unknown variable ${left.name}`, left);
				}
				return symbolRef(glob, identity);
			}
			case 'MemberExpression': {
				if (left.getAttribute('stringAccess')) {
					throw new InternalGenerationFailure(`Strings in Mindustry-C are immutable`, left);
				}
				return this.resolveMemberExpression(left);
			}
			/*
			`((int*)memsp_near(cell, 4))[1]` / `((int*)&x)[0]`: the cast VALUE
			is the address, so it is a perfectly good base for a subscript or a
			`.` access. The old fallback handed back a `null` immediate, which
			made the subscript read/write through `null_block` / `null_pos`.
			*/
			case 'CastExpression': {
				const castValue = ExportRet(glob, this.visitAndRead(left), left.dataType);
				if (castValue instanceof PointerRet) return castValue;
				return new ImmediateRet(glob, 'null', left.dataType);
			}
			case 'UnaryExpression': {
				if (left.getAttribute('isDereference')) {
					// *p : the address IS the value of p
					const pointer = ExportRet(glob, this.visitAndRead(left.argument), left.argument.dataType);
					if (pointer instanceof NamePointerRet) {
						/*
						A pointer to a HANDLE cell: `*p` is the packed handle
						itself (one `read`), not a writable slot reference. The
						ArrayHandleRet lets `(*p)[i]` index through the helper
						and `lenof(*p)` read the packed length.
						*/
						if (isHandleArrayType(left.dataType ?? pointer.pointee ?? null)) {
							return pointer.fetch(this.getTempSymbol(left.dataType));
						}
						// The pointer holds a NAME, so `*p` is `read/write @this <name>`
						return pointer.slot();
					}
					if (pointer instanceof RemotePointerRet) {
						// (processor, name): `*p` is `read/write <dev> <name>`
						return pointer.slot();
					}
					if (pointer instanceof RemoteStoredPointerRet) {
						// A pointer stored in the other processor
						return pointer.slot();
					}
					if (pointer instanceof NameStructPointerRet) {
						/*
						`*p` on a name based struct pointer: the members are the
						registers NAMED by p.x, p.y, ... -- not p.x itself.
						*/
						return pointer.deref();
					}
					if (pointer instanceof RemoteStructPointerRet) {
						return pointer.deref();
					}
					if (!(pointer instanceof PointerRet)) {
						this.addWarning(`Dereferencing a non-pointer value`, left.location);
						return new MemoryRefRet(glob, pointer.instructions, pointer.name, left.dataType, false);
					}
					const deref = new MemoryRefRet(glob, pointer.instructions, pointer.name,
					left.dataType, pointer.temporary);
				deref.buildingAlias = pointer.buildingAlias ?? null;
				deref.blockIsBuilding = pointer.blockIsBuilding === true;
				deref.slotIsShared = pointer.sharedAddress === true;
				return deref;
				}
				// ++x / --x / +x ... -- the lvalue of the operand is the lvalue of the whole
				return this.getLValue(left.argument);
			}
			default: {
				const value = this.visitAndRead(left);
				if (this.compiler.config.getAttribute('regardValuesAsAddresses')) {
					this.addWarning(`Maybe not a LValue -- regarding the value as an address`, left.location);
					return ExportRet(glob, value, left.dataType);
				}
				return new ImmediateRet(glob, 'null', left.dataType);
			}
		}
	}

	/**
	 * Legacy entry point, kept for the not-yet-refactored call sites.
	 *
	 * @param {ASTNode} left
	 * @param {boolean} [returnOnlyPointer=false]
	 * @param {boolean} [traditional=false]
	 * @returns {Instruction}
	 * @deprecated Prefer `getLValue()`; this one rebuilds the old
	 * `{value_entry}` / `{pointer_block_entry}` / `{pointer_ptr_entry}` templates.
	 */
	processLValGetter(left, returnOnlyPointer = false, traditional = false) {


		const lval = this.getLValue(left);
		if (returnOnlyPointer) {
			try {
				const address = traditional ? lval : lval.address();
				/*
				`address()` builds a fresh ret; the initialization that belongs
				to a compound literal must not be separated from it (a declarator
				would otherwise rename the object to the new variable). Only a
				compound literal needs this: propagating it for every variable
				made `&x` materialise a pointer temporary and changed existing
				name-pointer output.
				*/
				if (lval.getAttribute?.('compoundLiteralReference') === true) {
					['disallowReplacement', 'isSymbolic', 'compoundLiteralReference',
						'relevantSymbol', 'relevantSymbolRead'].forEach(key => {
						if (lval.getAttribute?.(key) !== undefined) {
							address.setAttribute(key, lval.getAttribute(key));
						}
					});
				}
				return address;
			} catch (e) {
				if (e instanceof InfrastructureNotImplementedExpection) {
					this.addError(String(e.message).replace(/^Feature not implemented in infrastructure:\s*/, ''), left);
					return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
				}
				throw e;
			}
		}
		const name = lval.instructionReturn;
		const glob = this.glob;
		let result = new Instruction(lval.instructions ? [...lval.instructions] : []);
		/*
		A `remote` variable: writing it is `write <device> <name>`. Falling
		through to the register case below would `set` into the DEVICE
		register (`lval.instructionReturn` is the device half), overwriting the
		binding with the value.
		*/
		if (lval.getAttribute?.('isRemoteSlot') === true) {
			result.concat(InstructionBuilder.write('{value_entry}',
				lval.deviceReg ?? `${name}`, lval.nameReg ?? `${name}`));
			result.setAttribute('isAssignment', true);
			return result;
		}
		if (lval instanceof PointerRet) {
			if (lval instanceof MemPointerRet) {
				// The pointer itself is in memory: write through its address
				result.concat(writeThrough(glob, name, '{pointer_block_entry}', 2, lval.isNear));
			} else {
				result.concat(InstructionBuilder.set(`${name}_block`, '{pointer_block_entry}'));
				result.concat(InstructionBuilder.set(`${name}_pos`, '{pointer_ptr_entry}'));
			}
			result.setAttribute('isPointer', true);
		} else if (lval instanceof MemoryRefRet) {
			result.concat(writeThrough(glob, name, '{value_entry}', lval.width, lval.isNear));
		} else {
			if (lval.width >= 2) {
				result.concat(InstructionBuilder.set(`${name}_block`, '{pointer_block_entry}'));
				result.concat(InstructionBuilder.set(`${name}_pos`, '{pointer_ptr_entry}'));
				result.setAttribute('isPointer', true);
			} else {
				result.concat(InstructionBuilder.set(name, '{value_entry}'));
			}
		}
		result.setAttribute('isAssignment', true);
		if (lval.getAttribute('isPointer')) result.setAttribute('isPointer', true);
		return result;
	}

	/**
	 * 
	 * @param {ASTNode} left The identifier shall be reserved.
	 * @param {Instruction | VariableRet} right The parameters must be pre-processed and READ.
	 * @return {Instruction}
	 * @remark We consider NORMAL ASSIGNMENT, STRUCTURAL and POINTER.
	 * @remark This process is ATOMIC.
	 */
	processAssignment(left, right, type = null) {
		const glob = this.glob;
		/**
		 * @type {VariableRet}
		 */
		const source = right instanceof VariableRet ? right
			: ExportRet(glob, right, type ?? left.dataType ?? right.dataType ?? null);
		const lval = this.getLValue(left);
		return lval.set(source);
	}

	/**
	 * 
	 * @param {FunctionCallNode} node 
	 * @throws {InternalGenerationFailure}
	 * @returns {Instruction}
	 * @todo To make it suitable for function pointer (in order of parameter...)
	 */
	/**
	 * Work out *what* is being called: a function symbol, or a value of function
	 * pointer type. Also decides whether the recursive calling protocol is needed.
	 *
	 * @param {FunctionCallNode} node
	 * @returns {{symbol: SymbolEntry?, type: TypeInfo, isFunctionPointer: boolean, recursive: boolean}}
	 */
	resolveCallee(node) {
		let symbol = node.callee ? node.callee.symbol : null;
		let type = null;
		let isFunctionPointer = true;
		let recursive = this.recursiveInfo.has(this.currentFunction);
		if (!symbol) {
			// Not a name: the callee must have a function (pointer) type
			if (node.callee.dataType && node.callee.dataType.functionTo) {
				type = node.callee.dataType.functionTo.type;
			}
			// Otherwise, be ready for failure
		} else if (symbol.kind !== 'function') {
			// A variable of function pointer type
			symbol = symbol.type.type.functionTo;
			type = symbol.myType();
			if (symbol.isAuto) {
				recursive = true;
			}
		} else {
			type = symbol.type;
			isFunctionPointer = false;
		}
		if (!type) {
			throw new InternalGenerationFailure(`Unknown function ${node.callee ? (node.callee.name ?? '<unknown-function>') : '<error-function>'}`);
		}
		return { symbol, type, isFunctionPointer, recursive };
	}

	/**
	 * Where the i-th argument has to be delivered, and under which type.
	 *
	 * @param {number} index
	 * @param {SymbolEntry?} symbol
	 * @param {TypeInfo} functionType
	 * @param {boolean} isFunctionPointer
	 * @returns {{name: string, type: TypeInfo}}
	 */
	parameterSlot(index, symbol, functionType, isFunctionPointer) {
		if (isFunctionPointer) {
			// Indirect calls pass everything through the fixed `__param_N` slots
			return {
				name: `__param_${index}`,
				type: this.compiler.semanticAnalyzer.getTypeInfo(functionType.parameters[index].type)
			};
		}
		const parameter = symbol.owningScope.lookupCurrent(functionType.parameters[index].name);
		/*
		A function that is ALSO assigned to a function pointer copies its
		parameters out of `__param_N` in the prologue -- so a DIRECT call has to
		deliver into those slots too. Writing straight into the parameter's own
		register instead (which is what a plain call does) was then overwritten
		by that copy, from a slot nobody had filled: the value arrived as 0.
		*/
		if (symbol?.isAddressed === true) {
			return {
				name: `__param_${index}`,
				type: parameter.type.type,
				parameter
			};
		}
		return {
			name: parameter.getAssemblySymbol(),
			type: parameter.type.type,
			parameter
		};
	}

	/**
	 * Deliver one argument into its parameter slot.
	 *
	 * @param {string} slotName
	 * @param {TypeInfo} slotType
	 * @param {VariableRet} argument The already evaluated argument
	 * @returns {VariableRet}
	 */
	/**
	 * The array view of a symbol, whatever layout it uses.
	 *
	 * A remote array is not covered by `arrayRetFor`: its elements are registers
	 * of ANOTHER processor, so the view has to name that processor instead of
	 * being chosen from the layouts available here.
	 *
	 * @param {import('./mindcSemantic.js').SymbolEntry} symbol
	 * @returns {import('./mindcInfrastructure.js').ArrayRet?}
	 */
	arrayViewOf(symbol) {
		const glob = this.glob;
		/*
		An inlined parameter: the array IS the caller's array. Delegating is
		what keeps the inlined body writing into it -- and what lets a
		non-memory array be inlined at all, since an alias has no layout of
		its own to fall back on.
		*/
		if (symbol?.arrayAliasOf) return this.arrayViewOf(symbol.arrayAliasOf);
		const type = symbol?.myType?.() ?? null;
		if (!type || type.kind !== 'array') return null;
		if (symbol.isRemote === true) {
			const target = symbol.remoteName ?? symbol.remoteTarget?.getAssemblySymbol?.() ?? null;
			if (!target) return null;
			/*
			`remote int rs[]` leaves the length open, so it has to come from the
			array on the other side -- guessing 1 would make every subscript but
			the first land on element 0. A shaped declaration already carries the
			total length in its type.
			*/
			const flatType = this.flatArrayViewTypeOf(type) ?? type;
			let length = this.arrayLengthOf(symbol) || arrayLengthOfType(type);
			if (!length || length <= 1) {
				const guessed = symbol.remoteTarget ? this.arrayLengthOf(symbol.remoteTarget) : 0;
				if (guessed > 0) length = guessed;
			}
			return new RemoteArrayRet(glob, remoteDeviceRegOf(symbol.getAssemblySymbol()),
				target, flatType, length);
		}
		return this.arrayRetFor(symbol, null);
	}

	/**
	 * The name of element `index` of an array value, or the register holding it.
	 *
	 * @param {import('./mindcInfrastructure.js').ArrayRet} array
	 * @param {number} index
	 * @returns {{name: string, dynamic: boolean}?} null when the layout has no
	 *          such element name (an `encoded` array, say)
	 */
	arrayElementNameOf(array, index) {
		if (!array) return null;
		// The elements are registers of another processor, named `<array>_<i>`
		if (array instanceof RemoteArrayRet) {
			return { name: `${array.targetAssembly}_${index}`, dynamic: false };
		}
		// Named after content constants (`copper`, `lead`, ...) -- same everywhere
		if (array instanceof LookupArrayRet) {
			return { name: array.names?.[index] ?? null, dynamic: false };
		}
		// Already a by-name array: the name is itself in a register
		if (array instanceof NameArrayRet) {
			return { name: array.elementName(index), dynamic: true };
		}
		if (typeof array.elementName === 'function') {
			return { name: array.elementName(index), dynamic: false };
		}
		return null;
	}

	deliverArgument(slotName, slotType, argument, paramSymbol = null, argNode = null,
		slice = null, conditionalHandle = false) {
		const glob = this.glob;
		// `get()` + `materialize()`: the argument ends up in a temporary symbol of
		// its own, so that evaluating the *next* argument (which may call a function,
		// possibly this very one) cannot clobber it.
		/*
		Keep the ORIGINAL value as well as the materialized one: `materialize`
		copies into a fresh temporary and drops `buildingAlias` /
		`blockIsBuilding`, which is exactly the fact a memory-resident pointer
		parameter needs in order to serialize `bank1` to `bank1_id`.
		*/
		const rawValue = (slice || conditionalHandle) ? null : argument.get();
		const value = rawValue ? rawValue.materialize() : null;
		/*
		An array handed to a parameter that takes NAMES: store the NAME of every
		element (see NameArrayRet). This is what makes an access inside the
		function reach the CALLER's array rather than a copy -- and it is the only
		thing that CAN be handed over, because a non-memory array has no address.
		*/
		const representation = paramSymbol?.arrayParamRep ?? null;
		const argSymbol = (argNode && argNode.type === 'Identifier')
			? (this.currentScope?.lookup?.(argNode.name)
				?? this.semantic?.globalScope?.lookup?.(argNode.name) ?? null)
			: null;
		/*
		A handle MEMBER (`f(q.data)`) is an array argument without a symbol:
		the member's one cell holds the packed handle, exactly like a declared
		handle variable.
		*/
		const handleMemberArgument = argNode?.type === 'MemberExpression'
			&& argNode.memberInfo?.isHandleMember === true
			&& !!slotType && slotType.kind === 'array';
		/*
		A FIXED-SIZE array member (`f(s.a)`) has no SymbolEntry either: its
		storage lives inside the enclosing object. It travels as the same
		runtime handle view the binding uses, built from the member address.
		*/
		const memberArrayArgument = !handleMemberArgument
			&& !!slotType && slotType.kind === 'array'
			&& !!this.semantic?.fixedArrayMemberOf?.(argNode);
		const argIsArray = (!!argSymbol && argSymbol.myType?.()?.kind === 'array')
			|| (slice !== null && !!slotType && slotType.kind === 'array')
			|| (conditionalHandle && !!slotType && slotType.kind === 'array')
			|| handleMemberArgument || memberArrayArgument;
		/*
		How an array travels is decided by the SLOT it goes into, not by the call
		site -- an indirect call has no call-site information at all, since the
		callee is a register holding a line number:
		  - a parameter marked `handle` / `remote` / `names`, or one whose type is
		    declared `remote`, takes a HANDLE (two helper entry points). That is
		    the only form an array without an address can travel as, and it is
		    also accepted from a memory array;
		  - anything else takes a POINTER.
		*/
		/*
		`remote int s[4]`: on an array the qualifier sits on the ELEMENT level
		(`remote int` is the element type), so both levels have to be looked at.
		*/
		const slotWantsHandle = !!slotType
			&& ((slotType.qualifiers ?? []).includes('remote')
				|| (slotType.pointerTo?.qualifiers ?? []).includes('remote'));
		/*
		`int s[]` carries no length of its own, so a pointer handed into that slot
		cannot say how many elements lie behind the offset -- and `lenof` on it
		would answer 0. The handle is the one form that keeps the length, so a
		slot with an open dimension wants one whatever else it looks like.

		This is the same thing `finalizeArrayParameters` decides from the
		declaration, and it has to be repeated here: through a function pointer
		`paramSymbol` is null and the slot's own type is all there is to go on.
		*/
		const slotHasOpenDimension = slotType?.kind === 'array'
			&& slotType.isVLA !== true
			&& !(arrayLengthOfType(slotType) > 0);
		const wantsHandle = argIsArray && !!slotType && slotType.kind === 'array'
			&& (representation === 'handle' || representation === 'remote'
				|| representation === 'names' || slotWantsHandle || slotHasOpenDimension);

		if (wantsHandle) {
			/*
			A slice: reach the elements through the ROOT's helper and let the
			packed value carry where the slice starts.
			*/
			if (slice) {
				const length = slice.length;
				if (paramSymbol) paramSymbol.hasSliceOffset = true;
				if (slice.kind === 'handle') {
					return new ArrayHandleRet(glob, slotName, slotType,
						Number.isFinite(Number(length)) ? Number(length) : 0,
						[slice.instructions,
							InstructionBuilder.set(slotName, slice.name)], true);
				}
				const handle = ensureArrayHandle(glob, slice.rootView);
				if (!handle) {
					throw new InternalGenerationFailure(
						`Slice of '${slice.rootSymbol?.name ?? 'array'}' cannot be handed `
						+ `to a function: its root has no handle form`,
						argNode?.location ?? null);
				}
				const instructions = [
					slice.setup,
					...(handle.instructions ?? []),
					...packHandle(glob, slotName, { ...handle, length, offset: slice.offset })
				];
				return new ArrayHandleRet(glob, slotName, slotType,
					Number.isFinite(Number(length)) ? Number(length) : 0,
					instructions, true);
			}
			/*
			`f(cond ? a[i] : b[j])`: pack each branch's handle and select between
			them into the slot. The parameter adds the offset exactly when one of
			the branches carries one.
			*/
			if (conditionalHandle) {
				const tester = this.visitToCondition(argNode.test, false);
				const consequent = this.packConditionalArrayBranch(argNode.consequent);
				const alternate = this.packConditionalArrayBranch(argNode.alternate);
				if (!consequent || !alternate) {
					throw new InternalGenerationFailure(
						`Conditional array argument cannot be handed to a function: `
						+ `a branch has no handle form`, argNode.location);
				}
				const hasOffset = consequent.hasOffset || alternate.hasOffset;
				if (hasOffset && paramSymbol) paramSymbol.hasSliceOffset = true;
				return new ArrayHandleRet(glob, slotName, slotType, 0, [
					tester,
					consequent.instructions,
					alternate.instructions,
					InstructionBuilder.selectx(slotName, tester.instructionReturn,
						consequent.name, alternate.name)
				], hasOffset);
			}
			/*
			`arrayViewOf` cannot describe a MEMORY array (it has no pointer to
			build the view from), so one is built from the value that was just
			materialised -- for an array that value IS its address.
			*/
			let array = null;
			/*
			`arrayViewOf` cannot describe a memory array at all (it builds the
			view from a pointer it is never given), so ask first.
			*/
			if (handleMemberArgument) {
				/*
				The member IS the packed handle: hand the value over as-is.
				`rawValue` is the view the argument already produced; going
				through `arrayViewForArgument` again would read the cell twice.
				*/
				array = (rawValue instanceof ArrayHandleRet)
					? rawValue : this.arrayViewForArgument(argNode);
			} else if (memberArrayArgument) {
				/*
				Build the view from the member's snapshot address; the helper
				bakes that address into its frame, exactly like a binding.
				*/
				array = this.arrayViewForArgument(argNode);
			} else if (this.arrayStyleFor(argSymbol)?.type !== 'traditional') {
				array = this.arrayViewOf(argSymbol);
			}
			if (!array && value instanceof PointerRet) {
				const length = arrayLengthOfType(slotType) || this.arrayLengthOf(argSymbol) || 0;
				const viewType = this.flatArrayViewTypeOf(
					slotType ?? argSymbol.myType?.()) ?? slotType ?? argSymbol.myType?.();
				array = new TraditionalArrayRet(glob, value, viewType, length);
			}

			/*
			A handle as the argument of a handle: a handle PARAMETER, or an unbound
			handle that has already been bound. The view in hand is the packed
			handle -- the helper entry points, the length and the element size --
			so it travels as itself, and there is nothing left to pack. Packing it
			again is not merely wasteful: the helpers are line numbers of THIS
			program, and there is no array behind the value to ask about.
			*/
			if (array instanceof ArrayHandleRet) {
				if (paramSymbol && array.hasOffset === true) paramSymbol.hasSliceOffset = true;
				return new ArrayHandleRet(glob, slotName, slotType, array.length,
					[value.instructions, array.instructions,
						InstructionBuilder.set(slotName, array.name)],
					array.hasOffset === true);
			}

			const handle = array ? ensureArrayHandle(glob, array) : null;
			if (!handle) {
				throw new InternalGenerationFailure(
					`Array '${argNode.name}' cannot be handed to a function: `
					+ `it has no representation that travels as a value`, argNode.location);
			}
			const length = arrayLengthOfType(slotType) || array.length || 0;
			const instructions = [value.instructions, handle.instructions,
				packHandle(glob, slotName, { ...handle, length })];
			return new ArrayHandleRet(glob, slotName, slotType, length, instructions,
				array.hasOffset === true);
		}
		/*
		An indirect call whose slot expects a POINTER: a memory array has one, so
		it falls through to the ordinary delivery below. One that does not cannot
		be turned into an address, and the fixed `__param_N` slots cannot carry a
		per-element description either -- say so instead of emitting code that
		silently reads a block/offset pair nobody assigned.
		*/
		if (!paramSymbol && argIsArray && !!slotType && slotType.kind === 'array') {
			const style = this.arrayStyleFor(argSymbol);
			if (style?.type !== 'traditional') {
				throw new InternalGenerationFailure(
					`Array '${argNode.name}' has no address, so it cannot be handed to a `
					+ `function pointer whose parameter is an ordinary array: declare that `
					+ `parameter 'remote' (it then travels as a handle), or give the array a `
					+ `memory layout`, argNode.location);
			}
		}
		/*
		A struct handed over BY VALUE: it is copied member by member, because the
		members do not all travel the same way -- one carrying a name is a single
		word, while the rest may be a block/offset pair. A plain `set` copied one
		word and left everything else behind, which is what lost the
		representation when the callee was not inlined.
		*/
		if (!!slotType && ['struct', 'union'].includes(slotType.kind)
			&& !(slotType.qualifiers ?? []).includes('remote')) {
			const srcType = argSymbol?.myType?.() ?? value.type ?? argNode?.dataType ?? null;
			const srcName = argSymbol?.getAssemblySymbol?.()
				?? value.instructionReturn ?? null;
			if (srcName && srcType && ['struct', 'union'].includes(srcType.kind)) {
				const copied = this.copyStruct(slotName, srcName, slotType, srcType);
				return valueClassOf(glob, slotType).create(glob,
					[value.instructions, copied], slotName, slotType, false);
			}
		}
		/*
		A name based struct pointer: what travels is the SET OF NAMES, one per
		member. `rename` would only retarget `X_block` / `X_pos`, which do not
		exist here, so every member name is copied on its own.
		*/
		if (value instanceof RemoteStructPointerRet) {
			const members = (slotType?.pointerTo?.members ?? []).map(m => m.name ?? m.memberName);
			const instructions = [value.instructions,
				InstructionBuilder.set(`${slotName}__rdev`, value.deviceReg)];
			for (const m of members) instructions.push(InstructionBuilder.set(`${slotName}.${m}`, `${value.name}.${m}`));
			return new RemoteStructPointerRet(glob, `${slotName}__rdev`, slotName, slotType, instructions);
		}
		/*
		A pointer to a struct that has a NAME member: even when the pointer
		itself is an address, reading `p->m` yields a name, and the callee has
		to know that. Without `byname` on the parameter the member was read as
		a block/offset pair that does not exist, which used to be emitted
		silently.
		*/
		{
			const inner = slotType?.pointerTo ?? null;
			if (inner && ['struct', 'union'].includes(inner.kind)
				&& (inner.members ?? []).some(m => m.namePointer === true)
				&& paramSymbol && paramSymbol.forcedNamePointer !== true
				&& paramSymbol.usesNamePointer !== true) {
				this.addError(`a pointer to '${inner.name}' hands over a member that carries `
					+ `a NAME, so the parameter has to be declared 'byname' `
					+ `(as in 'void f(${inner.name} *byname p)')`,
					argNode?.location ?? null);
				return new Instruction([]);
			}
		}
		if (value instanceof NameStructPointerRet
			|| value.getAttribute?.('isNameStructPointer') === true) {
			const instructions = [value.instructions];
			/*
			`&s` written straight into a call: there is no pointer variable for
			the names to have been stored in, so the packet the value names is
			still EMPTY -- copying `s__ptr.x` out of it copied nothing, and the
			callee then wrote through an unassigned name. Materialise the names
			from the struct itself when the packet carries no instructions.
			*/
			/*
			The callee has to AGREE that the pointer carries names: it reads
			`p->x` differently then. That is what `byname` on the parameter
			says. Without it the pointer is an address, and writing through the
			block/offset pair that was never assigned used to be emitted
			silently.
			*/
			if (paramSymbol && paramSymbol.forcedNamePointer !== true
				&& paramSymbol.usesNamePointer !== true) {
				this.addError(`'&${String(argNode?.argument?.name ?? 'struct')}' hands a struct `
					+ `pointer that carries member NAMES, so the parameter has to be `
					+ `declared 'byname' (as in 'void f(struct pt *byname p)')`,
					argNode?.location ?? null);
				return new Instruction([]);
			}
			const from = value.sourceBase ?? null;
			const emitMember = (member, targetBase, sourceBase, literal) => {
				const name = member.name ?? member.memberName;
				const type = member.type ?? member.memberType;
				const target = `${targetBase}.${name}`;
				const source = `${sourceBase}.${name}`;
				if (type?.kind === 'struct' && isNameableRegisterStruct(type)) {
					for (const inner of type.members ?? []) {
						emitMember(inner, target, source, literal);
					}
					return;
				}
				/*
				A pointer member is two registers (`_block` / `_pos`, or a
				single name for `*byname`), so it has to be copied as its own
				shape rather than as one field.
				*/
				if (type?.kind === 'pointer' && !isNamePointerType(type)) {
					instructions.push(InstructionBuilder.set(`${target}_block`,
						literal ? `"${source}_block"` : `${source}_block`));
					instructions.push(InstructionBuilder.set(`${target}_pos`,
						literal ? `"${source}_pos"` : `${source}_pos`));
					return;
				}
				instructions.push(InstructionBuilder.set(target,
					literal ? `"${source}"` : source));
			};
			for (const member of (slotType?.pointerTo?.members ?? [])) {
				emitMember(member, slotName, from ?? value.name, from !== null);
			}
			return new NameStructPointerRet(glob, instructions, slotName, slotType, false);
		}
		if (value instanceof ImmediateRet) {
			// A constant cannot be renamed: write it out instead.
			if (this.isBoolType(slotType)) {
				const truth = this.booleanLiteralOf(value.instructionReturn);
				if (truth !== null) {
					return valueClassOf(glob, slotType).create(glob,
						[InstructionBuilder.set(slotName, truth ? 'true' : 'false')],
						slotName, slotType, false);
				}
				return new BoolRet(glob, [
					InstructionBuilder.op('notEqual', slotName, value.name, 0)
				], slotName, slotType, false);
			}
			if (value.width >= 2) {
				return new RefPointerRet(glob, [
					InstructionBuilder.set(`${slotName}_block`, 'null'),
					InstructionBuilder.set(`${slotName}_pos`, 'null')
				], slotName, slotType, false);
			}
			return valueClassOf(glob, slotType).create(glob,
				[InstructionBuilder.set(slotName, value.name)], slotName, slotType, false);
		}
		/*
		A POINTER parameter that lives in the callee's memory (a recursive
		function, or a volatile parameter) is read back from its save slot, so
		what travels has to be the NUMBER a memory cell can hold. A
		building-backed value (`&g[0]` on a fixed array) keeps the building
		OBJECT in `_block` while it is a register; handing that to the callee
		and copying it into the slot wrote a building into memory, where it
		reads back as 0 (block 0 = the first link, usually `message1`).
		Serialize it here, where the value's own alias is still known.
		*/
		const memoryResidentPointer = paramSymbol?.accessThroughPointer === true
			&& slotType?.kind === 'pointer'
			&& !isSharedPointerType(slotType)
			&& value instanceof RefPointerRet;
		let delivery;
		let normalizedBool = false;
		if (memoryResidentPointer) {
			/*
			A building-backed value that was copied into a temporary no longer
			remembers its building there, so ask the ORIGINAL Ret. A numeric
			value's `_block` is already the number memory wants.
			*/
			const blockOperand = (rawValue instanceof PointerRet && rawValue.blockIsBuilding)
				? rawValue.storageBlockName()
				: value.storageBlockName();
			delivery = new RefPointerRet(glob, [
				value.instructions,
				InstructionBuilder.set(`${slotName}_block`, blockOperand),
				InstructionBuilder.set(`${slotName}_pos`, `${value.name}_pos`)
			], slotName, slotType, false);
			if (paramSymbol?.isNearPointer === true) {
				delivery.setAttribute('isNearPointer', true);
			}
		} else if (this.isBoolType(slotType) && value?.type?.name !== 'bool') {
			/*
			A non-bool argument handed to a `bool` parameter has to arrive as
			0/1. Write the conversion straight into the slot: `set slot src`
			was already due, so this costs no extra instruction. (The old
			`copyObject` below only copied the raw value.)
			*/
			delivery = new BoolRet(glob, [
				value.instructions,
				InstructionBuilder.op('notEqual', slotName, value.instructionReturn, 0)
			], slotName, slotType, false);
			normalizedBool = true;
		} else {
			// Reusing the storage the argument already owns is free and avoids a copy
			delivery = value.rename(slotName);
		}
		if (!normalizedBool && slotType && value.type && !this.semantic.isSameType(slotType, value.type)) {
			// Types differ enough to require an explicit conversion
			delivery.concat(this.copyObject(slotName, slotName, slotType, value.type));
		}
		/*
		A shared pointer parameter is a building + offset pair. An aggregate
		array keeps the numeric block id in `_block` even when its fixed storage
		building is known, so hand the building over explicitly -- otherwise
		the callee maps a local link id that means nothing (or a different
		building) on another processor. `materialize()` drops `buildingAlias`
		from the temporary, so remember the original value's alias too.
		*/
		const sharedAlias = (value instanceof PointerRet)
			? (value.buildingAlias
				?? (rawValue instanceof PointerRet ? rawValue.buildingAlias : null))
			: null;
		if (isSharedPointerType(slotType) && value instanceof PointerRet
			&& sharedAlias) {
			delivery = new RefPointerRet(glob, [
				delivery.instructions,
				InstructionBuilder.set(`${slotName}_block`, sharedAlias)
			], slotName, slotType, false, sharedAlias, true);
		}
		return delivery;
	}

	/**
	 * 
	 * @param {FunctionCallNode} node 
	 * @throws {InternalGenerationFailure}
	 * @returns {VariableRet}
	 * @remark A call is an operation with **many** operands; every argument is
	 *         therefore materialized into a temporary symbol before the next one is
	 *         evaluated (see `deliverArgument`).
	 */
	visitFunctionCall(node) {
		const glob = this.glob;
		/*
		`sizeof` / `lenof` on a VLA cannot be folded at semantic time; the
		generator multiplies the hidden runtime dimension cells here.
		*/
		const vlaSizeof = node.getAttribute?.('vlaSizeof') ?? null;
		if (vlaSizeof) {
			return this.emitVlaSizeof(vlaSizeof.type, vlaSizeof.isParameter === true);
		}
		const vlaLenof = node.getAttribute?.('vlaLenof') ?? null;
		if (vlaLenof) {
			return this.emitVlaLenof(vlaLenof.type, vlaLenof.level ?? 0);
		}
		/*
		`lenof(s)` where `s` is an array that arrived as a HANDLE: the length
		rides in the packed register. Folding it at compile time answered 0,
		because a parameter's type carries no length.
		*/
		const handleLen = node.getAttribute?.('lenofOfHandle') ?? null;
		if (handleLen) {
			const tmp = glob.tmp(this.semantic.getTypeInfo('int'), 'handle');
			const tn = tmp?.getAssemblySymbol?.() ?? String(tmp);
			const instrs = [
				InstructionBuilder.op('shr', tn, handleLen, String(HANDLE_LENGTH_SHIFT)),
				InstructionBuilder.op('and', tn, tn, String(HANDLE_LENGTH_MASK))
			];
			return new IntRet(glob, instrs, tn, this.semantic.getTypeInfo('int'), true);
		}
		const derefHandleLen = node.getAttribute?.('lenofOfDerefHandle') ?? null;
		if (derefHandleLen) {
			const ret = this.emitHandleExprLength(node);
			if (ret) return ret;
		}
		const memberLen = this.emitMemberHandleLength(node);
		if (memberLen) return memberLen;
		const sliceLenof = node.getAttribute?.('lenofOfSlice') ?? null;
		if (sliceLenof) {
			const ret = this.emitSliceLength(sliceLenof);
			if (ret) return ret;
		}
		const callee = this.resolveCallee(node);
		let result = new Instruction();
		// Warning: function pointer does NOT care about this
		if (callee.recursive) {
			result.concat(this.functionManagement.getPreservationCall(this.currentFunction));
		}

		const contentType = this.semantic.getTypeInfo('content_t');
		for (let i = 0; i < callee.type.parameters.length && i < node.arguments.length; i++) {
			const slot = this.parameterSlot(i, callee.symbol, callee.type, callee.isFunctionPointer);
			const argument = node.arguments[i];
			/*
			A slice is not evaluated as an expression: `g[i]` here means "the
			root's helper plus the start offset", and the offset is the one part
			the helper cannot know. Visiting it would compute a row pointer that
			the handle cannot keep.
			*/
			const slotWantsHandle = slot.type?.kind === 'array'
				&& ((slot.type.qualifiers ?? []).includes('remote')
					|| (slot.type.pointerTo?.qualifiers ?? []).includes('remote')
					|| arrayLengthOfType(slot.type) <= 0
					|| slot.parameter?.arrayParamRep === 'handle');
			/*
			`cond ? a : b` is a handle VALUE chosen at run time: the branch
			cells are packed and `select`ed into the slot. Visiting it as an
			expression would produce an array of values instead.
			*/
			const conditionalHandle = slotWantsHandle
				&& argument?.type === 'ConditionalExpression'
				&& argument.dataType?.kind === 'array';
			const slice = slotWantsHandle && !conditionalHandle
				? this.sliceInfoOf(argument) : null;
			let value = null;
			if (!slice && !conditionalHandle) {
				value = ExportRet(glob, this.visit(argument), argument.dataType);
				if (this.semantic.isSameType(slot.type, contentType)) {
					value = value.convertTo(contentType,
						contentTypeOf(argument.dataType ? argument.dataType.name : null));
				} else if (slot.type?.name && SPECIAL_CONTENT_TYPES.includes(slot.type.name)
					&& value.type && this.semantic.isSameType(value.type, contentType)) {
					/*
					`block_t b` is stored as its numeric id. A content handed to
					such a parameter has to be converted here: the delivery code
					writes immediate constants out verbatim, so without this
					`f(@router)` put the handle `@router` into a `block_t` slot.
					*/
					value = value.convertTo(slot.type);
				}
			}
			result.concat(this.deliverArgument(slot.name, slot.type, value,
				slot.parameter ?? null, argument, slice, conditionalHandle));
		}

		// Pre-call ended. Calling
		if (callee.isFunctionPointer) {
			const calleeValue = this.visitAndRead(node.callee);
			result.concat(calleeValue);
			result.concat(this.functionManagement.getRawFunctionCall(calleeValue.instructionReturn,
				new Map(), this.currentFunction === 'main', callee.recursive ? null : this.currentFunction));
		} else {
			result.concat(this.functionManagement.getFunctionCall(
				node.callee.name, new Map(), this.memory, this.currentFunction === 'main',
				callee.recursive ? null : this.currentFunction));
		}

		// If recursive:
		// (The position will be otherwise incorrect!!!)
		if (callee.recursive) {
			// Restore all information (by rolling back and then forward)
			result.concat(this.functionManagement.getRollbackCall(this.currentFunction));
		}

		/* ---------------- the returned value ---------------- */
		if (this.semantic.isVoidType(callee.type.returnType) || node.getAttribute('disposeReturn')) {
			return result;
		}
		const returnType = this.semantic.getTypeInfo(callee.type.returnType);
		if (!returnType) {
			this.addError("Return type unclear");
			return result;
		}
		/*
		`__return` is a single global register: it is overwritten by the next call
		(and by a recursive call to the very same function), so the value has to be
		moved into a temporary symbol of its own immediately.
		*/
		const returned = this.asRet('__return', returnType);
		if (returnType.kind === 'struct' || returnType.kind === 'union') {
			// Structs are copied: memcpy for the memory layout, member-wise otherwise
			const container = this.getTempSymbol(returnType);
			if (returnType.isPointerImpl()) {
				const temporaryMemory = this.requireRValueMemory(returnType.size);
				result.setAttribute('isRValueMem', true);
				result.concat(temporaryMemory.getAssignmentInstruction(container.getAssemblySymbol()));
				result.concat(this.memory.outputMemcpyCall(container.getAssemblySymbol(),
					'__return', returnType.size, this.functionManagement));
			} else {
				result.concat(this.copyStruct(container.getAssemblySymbol(), '__return', returnType));
			}
			return valueClassOf(glob, returnType).create(glob, result.instructions,
				container.getAssemblySymbol(), returnType, true, null);
		}
		const container = this.getTempSymbol(returnType);
		const stored = returned.storeTo(container, true);
		result.concat(stored);
		const ret = valueClassOf(glob, returnType).create(glob, result.instructions,
			stored.name, returnType, true, null);
		/*
		A shared pointer return is a building + offset pair. The caller must
		keep that representation, otherwise `*get(...)` runs the building
		through `getlink` and reads a local link id that does not exist.
		*/
		if (isSharedPointerType(returnType) && ret instanceof RefPointerRet) {
			ret.blockIsBuilding = true;
		}
		return ret;
	}

	/**
	 * 
	 * @param {IdentifierNode} node 
	 * @remark This function has a major change in Jan 31 version (no duplicate by default now).
	 * @remark Therefore, any duplicate function must have its own copy-processing!
	 */
	/**
	 * 
	 * @param {IdentifierNode} node 
	 * @returns {VariableRet}
	 * @remark Constants are returned as immediate values; variables are returned as
	 *         **already read** values (so a volatile variable ends up in a temporary
	 *         symbol rather than in a temporary register).
	 */
	visitIdentifier(node) {
		const glob = this.glob;
		if (node.name === '__func__') {
			return new Instruction([], JSON.stringify(String(node.getAttribute?.('funcName') ?? this.currentFunction ?? '')),
				new Map([['disallowReplacement', true]]));
		}
		const isBuiltinConstant = node.name.length && node.name[0] == '@';
		if (isBuiltinConstant) {
			// Builtin constants (@copper, @this, ...) are immediate values
			const constant = new ImmediateRet(glob, node.name.replace(/\_/g, '-'), node.dataType, true);
			if (this.compiler.extraConfig.getAttribute('defaultNumeric') && node.dataType
				&& SPECIAL_CONTENT_TYPES.includes(node.dataType.name)) {
				// Convert the content into its numeric id
				return constant.convertTo(this.semantic.getTypeInfo('int'));
			}
			return constant;
		}
		/*
		The SCOPE is the first answer, because an inlined body renames its
		parameters. `node.symbol` is the fallback for the one place the scope
		stack does not reach: a parameter referenced from a declaration
		initializer while the containing function's body is being generated.
		*/
		const symbol = this.currentScope.lookup(node.name) ?? node.symbol ?? null;
		if (!symbol) {
			throw new InternalGenerationFailure(`Unknown identifier ${node.name}`, node);
		}
		if (symbol.isEnumConstant === true && typeof symbol.constantValue === 'number') {
			return new ImmediateRet(glob, String(symbol.constantValue), node.dataType ?? symbol.myType());
		}
		// `get()`: go through the reference and produce the value itself
		return symbolRef(glob, symbol).get();
	}

	/**
	 * 
	 * @param {NumericLiteralNode} node 
	 */
	visitNumericLiteral(node) {
		return new Instruction([], `${node.value}`, new Map([['disallowReplacement', true]]));
	}

	/**
	 * 
	 * @param {StringLiteralNode} node 
	 */
	visitStringLiteral(node) {
		return new Instruction([], node.raw, new Map([['disallowReplacement', true]]));
	}

	visitCharacterLiteral(node) {
		/*
		A single-quoted literal is an `int` holding its ASCII code (7.1), so what
		the program gets is the NUMBER. The `raw` text is kept on the node (and
		by the optimizer's clone) for diagnostics, not emitted.
		*/
		const code = (node.value ?? '').codePointAt(0) ?? 0;
		return new Instruction([], `${code}`, new Map([['disallowReplacement', true]]));
	}

	visitNullLiteral(node) {
		return new Instruction([], 'null', new Map([['disallowReplacement', true]]));
	}

	/**
	 * Normalise a list of instructions that is about to be handed to a value
	 * class: drop empty slots and flatten a nested array, so that printing the
	 * program never meets an element without `referrer`.
	 *
	 * @param {any} list
	 * @returns {any[]}
	 */
	/**
	 * 
	 * @param {ASTNode} node Node for member expression
	 */
	/**
	 * 
	 * @param {ASTNode} node Node for member expression
	 * @remarks Arrays, structs and unions are delivered **by reference**: the returned
	 *          Ret is the reference itself, not a copy. Scalars (and pointers stored
	 *          in the member) are read out.
	 */
	visitMemberExpression(node) {
		const member = this.resolveMemberExpression(node);
		const kind = node.dataType ? node.dataType.kind : null;
		// Aggregates, registry struct members and string accesses are delivered by
		// reference; a scalar (or a pointer) is read out of its memory slot.
		if (node.getAttribute('stringAccess') || member.getAttribute('isFromRegStruct')
			|| (member instanceof StructRefRet) || this.deliversByReference(kind)) {
			return member;
		}
		return member.get();
	}

	/**
	 * 
	 * @param {BuiltinCallNode} node 
	 * @remarks In fact, only in this part does the program include interactions
	 */
	visitBuiltinCall(node) {
		/*
		`lenof(s)` on an array that arrived as a HANDLE: `lenof` is a builtin
		call, so it lands here rather than in `visitFunctionCall`. See the note
		there for why it cannot be folded.
		*/
		const handleLen = node.getAttribute?.('lenofOfHandle') ?? null;
		if (handleLen) {
			const glob = this.glob;
			const tmp = glob.tmp(null, 'handle');
			const tn = tmp?.getAssemblySymbol?.() ?? String(tmp);
			return new IntRet(glob, [
				InstructionBuilder.op('shr', tn, handleLen, String(HANDLE_LENGTH_SHIFT)),
				InstructionBuilder.op('and', tn, tn, String(HANDLE_LENGTH_MASK))
			], tn, this.semantic.getTypeInfo('int') ?? null, true);
		}
		const derefHandleLen = node.getAttribute?.('lenofOfDerefHandle') ?? null;
		if (derefHandleLen) {
			const ret = this.emitHandleExprLength(node);
			if (ret) return ret;
		}
		const memberLen = this.emitMemberHandleLength(node);
		if (memberLen) return memberLen;
		/*
		`lenof(slice(a, i))`: the semantic pass left the call here because the
		length is not a compile-time number. Packing the range produces it.
		*/
		const sliceLenof = node.getAttribute?.('lenofOfSlice') ?? null;
		if (sliceLenof) {
			const ret = this.emitSliceLength(sliceLenof);
			if (ret) return ret;
		}

		/**
		 * 
		 * @param {string} prefix 
		 * @param {ASTNode[]} params 
		 * @param {TypeInfo | null} [hasReturnAs=null]
		 * @param {number} parameterSize 
		 * @param {boolean} [returnAtEnd=null]
		 * @returns 
		 */
		const packer = (prefix, params, hasReturnAs = null, parameterSize = -1, returnAtEnd = false) => {
			let varNames = [], vid = 0;
			let result = new Instruction(params.map(
				/**
				 * 
				 * @param {ASTNode} ast 
				 * @returns {Instruction}
				 * @remark The implicit convertor is actually hardly used!
				 */
				ast => {
					/*
					const converts = ['item_t', 'liquid_t', 'unit_t', 'block_t'];
					const referrer = typeName => typeName.slice(0, typeName.length - 2);
					let fetcher;
					// If providing device types, try it
					if (ast.dataType && converts.includes(ast.dataType.name)) {
						fetcher = this.convertInstructionForReading(this.implicitToContent(ast, referrer(ast.dataType.name)));
					} else {
						fetcher = this.visitForContent(ast);
					}
						*/
					// `&x` naming a register: the builtin writes into it directly
					const outputName = this.builtinOutputName(ast);
					if (outputName) {
						varNames.push(outputName);
						vid++;	// keep the numbering of the other operands
						return new Instruction();
					}
					const fetcher = this.visitForContent(ast);
					//varNames.push(fetcher.instructionReturn);
					varNames.push(`{op_r${vid++}}`);
					return fetcher;
				}
			));
			if (hasReturnAs) {
				//returner = this.getTempSymbol(hasReturnAs);//this.getTempVariable();
				//varNames.push(returner);
				if (returnAtEnd) varNames.push('{op}');
				else varNames.unshift("{op}");	// do returners!
			}
			for (let i = varNames.length; i < parameterSize; i++) {
				varNames.push('x');	// null filler
			}
			result = this.operatesReads(
				result.instructions,
				new SingleInstruction({
					content: prefix + ' ' + varNames.join(' '),
					referrer: []
				})
			);
			if (hasReturnAs && !node.getAttribute('disposeReturn')) {
				const returnSymbol = this.getTempSymbol(hasReturnAs);
				result = this.operates(result, returnSymbol);
				result.set_returns(returnSymbol);
			}
			return result;
		};

		const opProcesser = (name, params, parameterSize = 2) => {
			let varNames = [], vid = 0;
			let result = new Instruction(params.map(ast => {
				const fetcher = this.visit(ast);
				//varNames.push(fetcher.instructionReturn);
				varNames.push(`{op_r${vid++}}`);
				return fetcher;
			}));
			let returner = this.getTempSymbol();//this.getTempVariable();
			for (let i = varNames.length; i < parameterSize; i++) {
				varNames.push('x');	// null filler
			}
			result = (this.operates(
				this.operatesReads(
					result.instructions,
					new SingleInstruction({
						content: `op ${name} {op} ${varNames.join(' ')}`,
						referrer: []
					})
				), returner
			));
			result.set_returns(returner);
			return result;
		};
		/*
		A3: `floor`/`ceil` always return an integer, and `abs`/`min`/`max`
		do when every argument is already an integer. Returning an IntRet
		here stops the assignment/conversion path from adding a redundant
		`op floor`.
		*/
		const integralOpProcesser = (name, params, integral) => {
			const result = opProcesser(name, params);
			if (!integral) return result;
			return new IntRet(this.glob, result.instructions, result.instructionReturn,
				this.semantic.getTypeInfo('int'), true);
		};
		const allIntegerArgs = params => (params ?? []).length > 0
			&& params.every(param => {
				const type = param?.dataType;
				return !!type && (this.semantic.isIntegerType(type.name) || type.name === 'bool');
			});

		const handlers = {
			end: ast => {
				return InstructionBuilder.end();
			},
			stop: ast => {
				return InstructionBuilder.stop();
			},
			print: ast => {
				let result = new Instruction();
				ast.arguments.forEach(arg => {
					const printing = this.visitForContent(arg);
					result.concat(printing);
					result.concat(InstructionBuilder.print(printing.instructionReturn));
				});
				return result;
			},
			printchar: ast => {
				let result = new Instruction();
				ast.arguments.forEach(arg => {
					const printing = this.visitForContent(arg);
					result.concat(printing);
					result.concat(InstructionBuilder.printchar(printing.instructionReturn));
				});
				return result;
			},
			format: ast => {
				let result = new Instruction();
				ast.arguments.forEach(arg => {
					const printing = this.visitForContent(arg);
					result.concat(printing);
					result.concat(InstructionBuilder.format(printing.instructionReturn));
				});
				return result;
			},
			printf: ast => {
				/*
				`printf` is a compiler builtin because ordinary user functions
				cannot be variadic. The format must be a literal; it is parsed
				here.

				v150+ keeps the compact form: one `print` with `{n}` placeholders
				and one `format` per runtime argument. Below v150 there is no
				`format` instruction, so the same text becomes a sequence of
				`print`s. Mindustry's `print` has no terminator, so the pieces
				still concatenate on the message board.
				*/
				const result = new Instruction();
				const fmtNode = ast.arguments?.[0];
				const values = ast.arguments?.slice(1) ?? [];
				if (!fmtNode || fmtNode.type !== 'StringLiteral') {
					this.addError('printf format must be a string literal', ast.location);
					return result;
				}
				const format = String(fmtNode.value ?? '');
				const legacy = (this.targetVersion ?? 0) < 150;

				const applyWidth = (body, sign, width, flags, allowZero) => {
					const left = flags.includes('-');
					const zero = allowZero && flags.includes('0') && !left;
					const length = sign.length + body.length;
					if (width <= length) return sign + body;
					if (left) return sign + body + ' '.repeat(width - length);
					if (zero) return sign + '0'.repeat(width - length) + body;
					return ' '.repeat(width - length) + sign + body;
				};
				const naturalNumber = n => Number.isInteger(n)
					? String(n) : String(Math.round(n * 1e6) / 1e6);
				const formatInteger = (value, conversion, flags, width, precision) => {
					const raw = Math.trunc(Number(value));
					const negative = raw < 0;
					let digits = String(Math.abs(raw));
					if (precision !== null) {
						const p = Math.max(0, precision);
						if (p === 0 && raw === 0) digits = '';
						else if (digits.length < p) digits = '0'.repeat(p - digits.length) + digits;
					}
					const sign = negative ? '-'
						: conversion === 'u' ? ''
						: flags.includes('+') ? '+'
						: flags.includes(' ') ? ' ' : '';
					return applyWidth(digits, sign, width, flags, precision === null);
				};
				const formatFloat = (value, flags, width, precision) => {
					const n = Number(value);
					const negative = n < 0 || Object.is(n, -0);
					const abs = Math.abs(n);
					const body = precision !== null
						? abs.toFixed(Math.max(0, Math.min(20, precision)))
						: naturalNumber(abs);
					const sign = negative ? '-'
						: flags.includes('+') ? '+'
						: flags.includes(' ') ? ' ' : '';
					return applyWidth(body, sign, width, flags, true);
				};
				const formatString = (value, flags, width, precision) => {
					let body = String(value);
					if (precision !== null) body = body.slice(0, Math.max(0, precision));
					return applyWidth(body, '', width, flags, false);
				};
				const foldConstant = node => {
					if (!node) return undefined;
					switch (node.type) {
						case 'NumericLiteral': {
							const n = Number(node.value);
							return Number.isFinite(n) ? n : undefined;
						}
						case 'CharacterLiteral':
							return (node.value ?? '').codePointAt(0);
						case 'Identifier': {
							const symbol = this.currentScope?.lookup?.(node.name);
							return symbol?.isEnumConstant === true && typeof symbol.constantValue === 'number'
								? Number(symbol.constantValue) : undefined;
						}
						case 'UnaryExpression': {
							const v = foldConstant(node.argument);
							if (v === undefined) return undefined;
							switch (node.operator) {
								case '+': return v;
								case '-': return -v;
								case '~': return ~v;
								case '!': return v ? 0 : 1;
								default: return undefined;
							}
						}
						case 'BinaryExpression': {
							const a = foldConstant(node.left);
							const b = foldConstant(node.right);
							if (a === undefined || b === undefined) return undefined;
							switch (node.operator) {
								case '+': return a + b;
								case '-': return a - b;
								case '*': return a * b;
								case '/': return b === 0 ? undefined : Math.trunc(a / b);
								case '%': return b === 0 ? undefined : a % b;
								case '&': return a & b;
								case '|': return a | b;
								case '^': return a ^ b;
								case '<<': return a << b;
								case '>>': return a >> b;
								default: return undefined;
							}
						}
						default:
							return undefined;
					}
				};
				const constantValue = (arg, conversion) => {
					if (conversion === 's') {
						return arg?.type === 'StringLiteral' ? String(arg.value ?? '') : undefined;
					}
					return foldConstant(arg);
				};

				/** @type {{text?: string, arg?: any, conversion?: string}[]} */
				const segments = [];
				let text = '';
				const flushText = () => {
					if (text.length > 0) {
						segments.push({ text });
						text = '';
					}
				};
				let valueIndex = 0;
				for (let i = 0; i < format.length;) {
					const ch = format[i++];
					if (ch !== '%') { text += ch; continue; }
					if (format[i] === '%') { text += '%'; i++; continue; }

					const flagsStart = i;
					while (i < format.length && /[-+ 0#]/.test(format[i])) i++;
					const flags = format.slice(flagsStart, i);
					const widthStart = i;
					while (i < format.length && /[0-9]/.test(format[i])) i++;
					const width = widthStart === i ? 0 : Number(format.slice(widthStart, i));
					let precision = null;
					if (format[i] === '.') {
						i++;
						const precisionStart = i;
						while (i < format.length && /[0-9]/.test(format[i])) i++;
						precision = precisionStart === i ? 0 : Number(format.slice(precisionStart, i));
					}

					const conversion = format[i++] ?? '';
					if (!['d', 'i', 'u', 'f', 's'].includes(conversion)) {
						this.addError(`Unsupported printf conversion '%${conversion}'`, ast.location);
						return result;
					}
					if (valueIndex >= values.length) {
						this.addError('printf has fewer arguments than its format needs', ast.location);
						return result;
					}
					const arg = values[valueIndex++];
					const constant = constantValue(arg, conversion);
					if (constant !== undefined) {
						text += conversion === 's'
							? formatString(constant, flags, width, precision)
							: conversion === 'f'
								? formatFloat(constant, flags, width, precision)
								: formatInteger(constant, conversion, flags, width, precision);
						continue;
					}
					const modifier = flags.length > 0 || width > 0 || precision !== null;
					if (!modifier) {
						flushText();
						segments.push({ arg, conversion });
						continue;
					}
					if (width > 255 || (precision !== null && precision > 30)) {
						this.addError('printf field width/precision is too large', arg?.location ?? ast.location);
						return result;
					}
					if (conversion === 'd' || conversion === 'i' || conversion === 'u') {
						flushText();
						if (flags.length === 0 && precision === null && width > 0) {
							segments.push({ arg, conversion, runtime: 'inline-int-width', width });
						} else {
							segments.push({ arg, conversion, runtime: 'helper', kind: 'int', width, precision, flags });
						}
						continue;
					}
					if (conversion === 'f') {
						if (precision === null) {
							this.addError('printf width/flags for %f require an explicit precision',
								arg?.location ?? ast.location);
							return result;
						}
						flushText();
						segments.push({ arg, conversion, runtime: 'helper', kind: 'float', width, precision, flags });
						continue;
					}
					// %s
					if ((this.targetVersion ?? 0) < 150) {
						this.addError('printf width/precision for %s requires v150 or higher',
							arg?.location ?? ast.location);
						return result;
					}
					flushText();
					segments.push({ arg, conversion, runtime: 'helper', kind: 'string', width, precision, flags });
				}
				if (valueIndex < values.length) {
					this.addError('printf has more arguments than its format uses', ast.location);
					return result;
				}
				flushText();

				const emitValue = segment => {
					const printed = ['d', 'i', 'u'].includes(segment.conversion)
						? this.implicitToNumeric(segment.arg)
						: this.visitAndRead(segment.arg);
					return printed;
				};
				const emitRuntime = segment => {
					const printed = emitValue(segment);
					result.concat(printed);
					if (segment.runtime === 'inline-int-width') {
						result.concat(this.printfInlineIntWidth(printed.instructionReturn, segment.width));
					} else {
						result.concat(this.printfHelperCall(segment.kind, printed.instructionReturn,
							segment.width, segment.precision, segment.flags));
					}
				};

				if (!legacy) {
					let data = '';
					const formats = [];
					const flush = () => {
						if (data.length > 0) {
							result.concat(InstructionBuilder.print(JSON.stringify(data)));
						}
						formats.forEach(entry => {
							result.concat(entry.instruction);
							result.concat(InstructionBuilder.format(entry.name));
						});
						data = '';
						formats.length = 0;
					};
					segments.forEach(segment => {
						if (segment.text !== undefined) {
							data += segment.text;
							return;
						}
						if (segment.runtime) {
							flush();
							emitRuntime(segment);
							return;
						}
						const printed = emitValue(segment);
						formats.push({ instruction: printed, name: printed.instructionReturn });
						data += `{${formats.length - 1}}`;
					});
					flush();
				} else {
					segments.forEach(segment => {
						if (segment.text !== undefined) {
							result.concat(InstructionBuilder.print(JSON.stringify(segment.text)));
							return;
						}
						if (segment.runtime) {
							emitRuntime(segment);
							return;
						}
						const printed = emitValue(segment);
						result.concat(printed);
						result.concat(InstructionBuilder.print(printed.instructionReturn));
					});
				}
				return result;
			},
			assert: ast => {
				const condition = ast.arguments?.[0];
				if (!condition || ast.arguments.length !== 1) {
					this.addError('assert() takes exactly one expression', ast.location);
					return new Instruction();
				}
				const tester = this.visitAndRead(condition);
				const jumper = InstructionBuilder.jump('{assert_ok}', 'notEqual',
					tester.instructionReturn, 'false');
				const line = ast.location?.line ?? 0;
				const message = `assertion failed at line ${line}`;
				const result = new Instruction([
					tester,
					jumper,
					InstructionBuilder.print(JSON.stringify(message)),
					InstructionBuilder.stop(),
					new InstructionReferrer(jumper, 'assert_ok')
				]);
				return result;
			},
			printflush: ast => {
				return packer(`printflush`, ast.arguments);
			},
			drawflush: ast => {
				return packer(`drawflush`, ast.arguments);
			},
			getlink: ast => {
				return packer(`getlink`, ast.arguments, this.semantic.getTypeInfo('device'));
			},
			wait: ast => {
				return packer(`wait`, ast.arguments);
			},
			ubind: ast => {
				return packer(`ubind`, ast.arguments);
			},
			ucontrol: ast => {
				if (ast.arguments[0]?.type !== 'StringLiteral') {
					throw `Parameter 1 for ucontrol() must be string literal`;
				}
				/*
				`&x` is a nominal output; use `nominalPointerOperand` so a target
				that lives in memory gets a temporary and a write-back instead of
				passing a pointer pair where the instruction expects a name.
				*/
				const before = new Instruction();
				const after = new Instruction();
				const reads = [];
				const operands = [];
				for (const arg of ast.arguments.slice(1)) {
					if (arg?.type === 'UnaryExpression' && arg.operator === '&') {
						const out = this.nominalPointerOperand(arg);
						before.concat(out.before);
						after.concat(out.after);
						operands.push(out.operand);
					} else {
						const fetched = this.visitForContent(arg);
						reads.push(fetched);
						operands.push(`{op_r${reads.length - 1}}`);
					}
				}
				while (operands.length < 5) operands.push('x');
				const result = new Instruction();
				result.concat(before);
				result.concat(this.operatesReads(reads, new SingleInstruction({
					content: `ucontrol ${ast.arguments[0].value} ${operands.join(' ')}`,
					referrer: []
				})));
				result.concat(after);
				return result;
			},
			ulocate: ast => {
				let result = new Instruction();
				let postConcat = new Instruction();
				if (ast.arguments[0].type === 'StringLiteral') {
					let preConcat = "", subArg1, tailPosition = 1;
					switch (ast.arguments[0].value) {
						case 'ore':
							subArg1 = this.visitForContent(ast.arguments[1]);
							tailPosition = 2;
							result.concat(subArg1);
							preConcat = `ore core true ${subArg1.instructionReturn}`;
							break;
						case 'building':
							if (ast.arguments[1].type !== 'StringLiteral') {
								throw `Parameter 2 for ulocate() must be string literal for building`;
								break;
							}
							tailPosition = 3;
							subArg1 = this.visitForContent(ast.arguments[2]);
							result.concat(subArg1);
							preConcat = `building ${ast.arguments[1].value} ${subArg1.instructionReturn} @copper`;
							break;
						case 'spawn':
							preConcat = `spawn core true @copper`;
							break;
						case 'damaged':
							preConcat = `damaged core true @copper`;
							break;
					}
					for (let i = tailPosition; i < tailPosition + 4; i++) {
						const out = this.nominalPointerOperand(ast.arguments[i]);
						result.concat(out.before);
						preConcat += ` ${out.operand}`;
						postConcat.concat(out.after);
					}
					result.concat(new SingleInstruction({
						content: `ulocate ${preConcat}`,
						referrer: []
					}));
				} else {
					throw `Parameter 1 for ulocate() must be string literal`;
				}
				result.concat(postConcat);
				return result;
			},
			uradar: ast => {
				// The first 4 parameters must all be string literal
				for (let i = 0; i < 4; i++) {
					if (ast.arguments[i].type !== 'StringLiteral') {
						throw `Parameter ${i} for radar() must be a string literal`;
					}
				}
				const processSequence = ast.arguments.slice(0, 4).map(arg => arg.value).join(" ");
				return packer(`uradar ${processSequence}`, ast.arguments.slice(4), this.semantic.getTypeInfo('device'), -1, true);
			},
			draw: ast => {

				const draw_lengths = new Map([
					['clear', 4], ['color', 5], ['stroke', 2], ['line', 5], ['rect', 5],
					['lineRect', 5], ['poly', 6], ['linePoly', 6], ['triangle', 7], ['image', 6],
					['print', 4], ['translate', 3], ['scale', 3], ['rotate', 2], ['reset', 1]
				]);

				if (ast.arguments[0].type === 'StringLiteral') {
					const instruction = ast.arguments[0].value;
					if (draw_lengths.has(instruction) && draw_lengths.get(instruction) === ast.arguments.length) {
						return packer(`draw ${instruction}`, ast.arguments.slice(1), null, 6);
					} else {
						throw `Unsupported parameter 1 for draw()`;
					}
				} else {
					throw `Parameter 1 for draw() must be a string literal`;
				}

			},
			control: ast => {

				const draw_lengths = new Map([
					['enabled', 3], ['shoot', 5], ['shootp', 4], ['configure', 3],
					['color', 5]
				]);

				if (ast.arguments[0].type === 'StringLiteral') {
					const instruction = ast.arguments[0].value;
					if (draw_lengths.has(instruction) && draw_lengths.get(instruction) === ast.arguments.length) {
						return packer(`control ${instruction}`, ast.arguments.slice(1), null, 4);
					} else {
						throw `Unsupported parameter 1 for control()`;
					}
				} else {
					throw `Parameter 1 for control() must be a string literal`;
				}

			},
			radar: ast => {
				// The first 4 parameters must all be string literal
				for (let i = 0; i < 4; i++) {
					if (ast.arguments[i].type !== 'StringLiteral') {
						throw `Parameter ${i} for radar() must be a string literal`;
					}
				}
				const processSequence = ast.arguments.slice(0, 4).map(arg => arg.value).join(" ");
				return packer(`radar ${processSequence}`, ast.arguments.slice(4), this.semantic.getTypeInfo('device'), -1, true);
			},
			sensor: ast => {
				return packer(`sensor`, ast.arguments, this.semantic.getTypeInfo('null_t'));
			},
			lookup: ast => {
				if (ast.arguments[0].type === 'StringLiteral') {
					const instruction = ast.arguments[0].value;
					return packer(`lookup ${instruction}`, ast.arguments.slice(1), this.semantic.getTypeInfo('content_t'));
				} else {
					throw `Parameter 1 for lookup() must be a string literal`;
				}
				//return packer(`lookup`, ast.arguments, true);
			},
			sin: ast => {
				return opProcesser(`sin`, ast.arguments);
			},
			cos: ast => {
				return opProcesser(`cos`, ast.arguments);
			},
			tan: ast => {
				return opProcesser(`tan`, ast.arguments);
			},
			asin: ast => {
				return opProcesser(`asin`, ast.arguments);
			},
			acos: ast => {
				return opProcesser(`acos`, ast.arguments);
			},
			atan: ast => {
				return opProcesser(`atan`, ast.arguments);
			},
			adiff: ast => {
				return opProcesser(`angleDiff`, ast.arguments);
			},
			min: ast => {
				return integralOpProcesser(`min`, ast.arguments, allIntegerArgs(ast.arguments));
			},
			max: ast => {
				return integralOpProcesser(`max`, ast.arguments, allIntegerArgs(ast.arguments));
			},
			abs: ast => {
				return integralOpProcesser(`abs`, ast.arguments, allIntegerArgs(ast.arguments));
			},
			ceil: ast => {
				return integralOpProcesser(`ceil`, ast.arguments, true);
			},
			floor: ast => {
				return integralOpProcesser(`floor`, ast.arguments, true);
			},
			sqrt: ast => {
				return opProcesser(`sqrt`, ast.arguments);
			},
			pow: ast => {
				return opProcesser('pow', ast.arguments);
			},
			rand: ast => {
				return opProcesser(`rand`, ast.arguments);
			},
			read: ast => {
				/*
				`read r <building> i` fetches one cell of an arbitrary memory
				building -- including one that is NOT linked to this processor,
				which is the whole point of having it.
				*/
				return packer('read', ast.arguments, this.semantic.getTypeInfo('null_t'), 2);
			},
			byname: ast => {
				/*
				`byname(&c)` -- the same thing as `&c` under
				`#pragma optimize(pointer)`, but asked for here.
				*/
				const inner = ast.arguments?.[0];
				if (!inner || inner.type !== 'UnaryExpression' || inner.operator !== '&') {
					throw new InternalGenerationFailure('byname() needs the address of a variable', ast);
				}
				return this.processLValGetter(inner.argument, true);
			},
			stricteq: ast => {
				/*
				`op strictEqual` is the only comparison that also compares the
				TYPE, so it is what `null` has to be told apart from `0` with.
				It accepts operands of any type.
				*/
				return packer('op strictEqual', ast.arguments, this.semantic.getTypeInfo('bool'), 2);
			},
			write: ast => {
				return packer('write', ast.arguments, null, 3);
			},
			asm: ast => {
				if (ast.arguments.length <= 0 || ast.arguments[0].type !== 'StringLiteral') {
					throw `Incorrect asm() call`;
				}
				return this.visitAsmStatement(ASTBuilder.asmStatement(ast.arguments[0].value));
			},
			memcpy: ast => {
				let result = new Instruction();
				const targetSpace = this.visitAndRead(ast.arguments[0]);
				const sourceSpace = this.visitAndRead(ast.arguments[1]);
				const sizeValue = this.visitAndRead(ast.arguments[2]);
				const targetOperand = this.memcpyPointerOperand(targetSpace, ast.arguments[0]);
				const sourceOperand = this.memcpyPointerOperand(sourceSpace, ast.arguments[1]);
				result.concat(targetSpace);
				result.concat(sourceSpace);
				result.concat(sizeValue);
				result.concat(this.memory.outputMemcpyCall(
					targetOperand, sourceOperand,
					sizeValue.instructionReturn, this.functionManagement,
					sourceOperand.kind, targetOperand.kind));
				return result;
			},
			memsp: ast => this.emitMemspFar(ast),
			memsp_near: ast => this.emitMemspNear(ast),
			/*
			`vecalias(&a, b)`: the binding of Phase 5, written as an intrinsic.
			The `&` has already been turned into a one-word NAME pointer to the
			cell by `visitUnaryExpression`, so what is left is the array's handle
			packed into that one register -- the same body `a = b;` gets, and the
			same cost: one store once `packHandle` has done its three or four
			instructions.

			It is an intrinsic rather than a function for a reason that shows up
			here: as a function it would have to be handed `b` as an ARRAY
			argument, and the delivery machinery would try to alias the caller's
			array to a parameter -- which is exactly the thing a handle cannot be.
			*/
			vecalias: ast => {
				return this.emitVecAlias(ast);
			},
			/*
			`veccpy(a, b)`: an element loop. Both layouts are turned into views,
			which is what makes the copy work the same whatever they are -- a
			loop that knew about memory blocks and registers separately would be
			two copies of the same loop, and one of them would rot.

			The bound is the SMALLER of the two lengths. When a length is only in
			a packed handle it cannot be known here, and a source longer than the
			destination would otherwise run past its end -- so the loop stops at
			whichever runs out first. When both are static the front end has
			already refused `M > N`, so this is a belt to that pair of braces.
			*/
			veccpy: ast => {
				return this.emitVecCopy(ast);
			},
			/*
			`slice(x, start[, end])` in a position that wants the VALUE: pack
			the view into one temporary and let the caller treat it as a handle.
			The contexts that only need the description (`int h[] = ...`,
			assignment, argument delivery, `cond ? ... : ...`) take the
			`sliceInfoOf` path and never get here.
			*/
			slice: ast => {
				return this.emitSliceValue(ast);
			}
		};

		if (handlers[node.functionName]) {
			try {
				return handlers[node.functionName](node);
			} catch (err) {
				this.addError(err.toString(), node.getAttribute('location'));
				return new Instruction();
			}
		}

		const extra = this.extraConfig.getAttribute('extraHandler') ?? new Map();
		if (extra.has(node.functionName)) {
			try {
				return extra.get(node.functionName)(this, node);
			} catch (err) {
				this.addError(err.toString(), node.getAttribute('location'));
				return new Instruction();
			}
		}

		this.addWarning(`Calling unimplemented builtin function ${node.functionName} function`, node.location);
		return new Instruction({
			content: '{not_implemented}',
			referrer: []
		});
	}

    // 变量管理
	// This is about 'temporary registry' I guess
	
	/**
	 * @deprecated
	 * @returns {string}
	 */
    getTempVariable() {
        // 获取临时变量名
		return '__register_' + (this.registryId++);
    }

	/**
	 * @param {string | null} [kind=null] 
	 * @param {TypeInfo | null} [type=null] 
	 * @remark Visit comes first, so the symbols will be added normally!
	 * @remark Notice: there's no "naturally-in-memory" symbol now as they are costly.
	 * @returns {SymbolEntry}
	 */
	getTempSymbol(type = null, kind = null) {
		let symbolType = type;
		if (!symbolType) {
			symbolType = this.semantic.getTypeInfo("null_t");
		}
		if (!kind) {
			kind = symbolType.kind;
		}
		const isPointer = kind === 'pointer';
		const tempSize = symbolType.kind === 'pointer' ? 2
			: (symbolType.kind === 'array' && symbolType.isVLA === true ? 2
				: (Number(symbolType.size) || 1));
		let symbol = new SymbolEntry(`__tempsym_${isPointer ? `ptr_${this.registryPointerSymbolId++}` : this.registrySymbolId++}`, symbolType, this.currentScope, kind, null, tempSize);

		symbol.isVirtualSymbol = true;
		// The only thing necessary is to restore them after function's exiting
		if (this.currentScope) {
			this.currentScope.addSymbol(symbol);
		}

		if (this.recursiveInfo.has(this.currentFunction)) {
			//symbol.accessThroughPointer = true;
			//symbol.needMemoryAllocation = true;
			symbol.isRecursiveSymbol = true;
			let sTarget = this.functionManagement.functionCollection.get(this.currentFunction).stackSymbols;
			/*if (!sTarget.map(symb => symb.describe()).includes(symbol.describe())) {
				sTarget.push(symbol);
			}*/
			/*
			Compare by the FULL name: `__tempsym_0` in two different block scopes
			are two different variables, and in a recursive function both have to
			be saved. Matching on the bare name made the second one invisible, so
			its value was clobbered by the nested call.
			*/
			const fullName = symbol.getAssemblySymbol();
			const sameSlot = symb => (symb.getAssemblySymbol?.() ?? symb.name) === fullName;
			const sNames = sTarget.filter(sameSlot);
			// Given that memory allocation is essential in this environment, there's no need to compare
			if (sNames.length == 0 
				|| Math.max(...sNames.map(symb => symb.size)) < symbol.size) {
				if (sNames.length > 0)
					sTarget = sTarget.filter(symb => !sameSlot(symb));
				sTarget.push(symbol);	// So the type information doesn't really matter!
				this.functionManagement.functionCollection.get(this.currentFunction).stackSymbols = sTarget;
				this.functionManagement.refreshStackOffsets(
					this.functionManagement.functionCollection.get(this.currentFunction));
			}
		}

		if (this.guaranteeTemporarySymbolReg && (symbol.accessThroughPointer || symbol.needMemoryAllocation)) {
			throw new InternalGenerationFailure(`Error in temporary symbol allocation configuration!`);
		}
		
		return symbol;
	}

	releaseTempSymbol() {
		this.registrySymbolId = 0;
		this.registryPointerSymbolId = 0;
	}

	getTempSpace() {
        // 获取临时变量名
		return '__memory_' + (this.temporarySpaceId++);
    }

	releaseTempVariable() {
		this.registryId = 0;
		this.releaseTempSymbol();
	}
    
}
