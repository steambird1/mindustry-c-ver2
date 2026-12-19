import { ASTNodeType, AttributeClass, ASTNode, CompilationPhase,
	ProgramNode, FunctionDeclarationNode, FunctionCallNode, AssignmentExpressionNode, 
    WhileStatementNode, ASTBuilder, ASTVisitor, __convert, objectList,
	liquidList, unitList, buildingList, ConstantManager,
	CastExpression,
	ForStatementNode,
	VariableDeclarationNode,
	TypeSpecifierNode,
	IdentifierNode, dynamicBuiltins
 } from "./mindcBase.js";
import { InstructionBuilder } from "./mindcGeneratorBase.js";

import { SymbolEntry, Scope, TypeInfo, MemberInfo, SemanticAnalyzer, VariableLinker } from "./mindcSemantic.js";
import { widthOfType, isNameableRegisterStruct, isNamePointerType, isHandleArrayType, SPECIAL_CONTENT_TYPES } from "./mindcInfrastructure.js";

// Auxiliary type to handle break/continue
class BreakException {
	constructor(node) {
		this.node = node;
		this.type = 'BreakException';
	}
}

class ContinueException {
	constructor(node) {
		this.node = node;
		this.type = 'ContinueException';
	}
}

class ReturnRegistry {
	constructor() {
		this.counter = 0;
	}

	record() {
		this.counter++;
	}
}

/**
 * Compatibility problem exists when array B is assigned to array A (explicitly, or implicity by function call)
 * 
 * @typedef {{type: 'traditional' | 'embedded' | 'encoded', mutable: boolean, implement: null | 'regular' | 'divided' | 'lookup'}} arrayStyle
 */
export class ArrayStateReferrer {
	constructor() {
		/**
		 * @type {Map<string, string>}
		 */
		this.arrayParent = new Map();
		/**
		 * @type {Map<string, arrayStyle>}
		 */
		this.arrayState = new Map();

		/**
		 * @type {arrayStyle}
		 */
		this.defaultState = {
			type: 'traditional',
			mutable: true,
			implement: null
		};
	}

	/**
	 * 
	 * @param {arrayStyle?} x 
	 * @param {arrayStyle?} y 
	 * @returns {arrayStyle?}
	 */
	static compatibleOf(x, y) {
		if ((!x) && (!y)) return undefined;
		if (!x) return y;
		if (!y) return x;
		if (x.type === 'traditional' || y.type === 'traditional') return {
			type: 'traditional',
			mutable: x.mutable || y.mutable,
			implement:	null
		};
		if (x.type == 'embedded' || y.type == 'embedded') return {
			type: 'embedded',
			mutable: x.mutable || y.mutable,
			implement: (x.type == y.type) ? x.type.implement : 'divided'
		};
		return x.type;
	}

	/**
	 * 
	 * @param {string} x 
	 * @param {arrayStyle} style 
	 * @param {boolean} [compatible=false] 
	 */
	load(x, style, compatible = false) {
		const head = this.query(x);
		this.arrayState.set(head.root, compatible ? ArrayStateReferrer.compatibleOf(style, head.status) : style);
	}

	/**
	 * 
	 * @param {string} x 
	 */
	downgrade(x) {
		this.load(x, {
			type: 'traditional',
			mutable: false,
			implement: null
		}, true);
	}

	/**
	 * @param {string} x 
	 * @param {arrayStyle | undefined} [defaults=undefined] 
	 * @returns {{root: string, status: arrayStyle?}}
	 */
	query(x, defaults = undefined) {
		if (!this.arrayParent.has(x)) {
			this.arrayParent.set(x, x);
		} else if (this.arrayParent.get(x) !== x) {
			this.arrayParent.set(x, this.query(this.arrayParent.get(x)).root);
		}
		return {
			root: this.arrayParent.get(x), status: this.arrayState.get(x) ?? (defaults === undefined ? this.defaultState : defaults)
		};
	}

	/**
	 * 
	 * @param {string} x 
	 * @param {string} y 
	 */
	assign(x, y) {
		const rx = this.query(x, null), ry = this.query(y, null);
		this.arrayParent.set(ry.root, rx.root);
		this.arrayState.set(rx.root, ArrayStateReferrer.compatibleOf(rx.status, ry.status));
	}

	clear() {
		this.arrayParent.clear();
		this.arrayState.clear();
	}

	/**
	 * The style recorded for an array symbol, falling back to the default
	 * (traditional) layout when nothing has been recorded.
	 * 
	 * @param {import('./mindcSemantic.js').SymbolEntry | string} symbol 
	 * @returns {arrayStyle}
	 */
	styleOf(symbol) {
		const name = (typeof symbol === 'string') ? symbol
			: (symbol && typeof symbol.getAssemblySymbol === 'function') ? symbol.getAssemblySymbol() : `${symbol}`;
		return this.query(name).status ?? this.defaultState;
	}
}

/* ------------------------------------------------------------------ *
 * Array representations -- classification
 *
 * The array styles above only say *which* layout an array has been
 * given; the table below says what that means for the code generator
 * (see the `ArrayRet` family in mindcInfrastructure.js).
 * ------------------------------------------------------------------ */

/**
 * Every representation an array can have.
 *
 * `supportsPointer` tells whether the array may be converted into a
 * pointer -- only the traditional layout lives in memory, so it is the
 * only one that can.
 *
 * @type {Map<string, {type: string, implement: string?, representation: string, supportsPointer: boolean}>}
 */
export const ARRAY_IMPLEMENTATIONS = new Map([
	['traditional', { type: 'traditional', implement: null, representation: 'TraditionalArrayRet', supportsPointer: true }],
	['embedded.regular', { type: 'embedded', implement: 'regular', representation: 'PseudoListArrayRet', supportsPointer: false }],
	['embedded.divided', { type: 'embedded', implement: 'divided', representation: 'PackedArrayRet', supportsPointer: false }],
	['embedded.lookup', { type: 'embedded', implement: 'lookup', representation: 'ConstantArrayRet', supportsPointer: false }],
	['encoded', { type: 'encoded', implement: null, representation: 'ConstantArrayRet', supportsPointer: false }]
]);

/**
 * The intrinsics that STORE, as opposed to the ones that only read.
 *
 * `veccpy` writes elements, and `vecalias` binds a name to an array whose
 * contents are then writable through it, so neither is an expression whose
 * value can be reasoned away. Two passes want the same list -- the one that
 * forgets an array whose contents stop being known, and the one that decides
 * whether a tree has side effects -- so it is written down once, here.
 *
 * @type {string[]}
 */
export const STORING_INTRINSICS = ['veccpy', 'vecalias'];

/**
 * The key of an array style inside `ARRAY_IMPLEMENTATIONS`.
 * 
 * @param {arrayStyle?} style 
 * @returns {string}
 */
export function keyOfArrayStyle(style) {
	if (!style || !style.type) return 'traditional';
	return style.implement ? `${style.type}.${style.implement}` : style.type;
}

/**
 * Decide which representation an array symbol should get.
 *
 * This is a pure mirror of `loadArrayForSymbol` (which writes into the
 * referrer): the same conditions, but returning the style instead of
 * storing it. It exists so that the code generator can ask "how is this
 * array represented?" without running a full analysis pass.
 *
 * @param {import('./mindcSemantic.js').SymbolEntry} symbol
 * @param {any?} optimizeConfig The `optimizeConfig` of the optimizer
 * @returns {arrayStyle}
 */
export function classifyArrayStyle(symbol, optimizeConfig = null) {
	const traditional = { type: 'traditional', mutable: !symbol.isConst, implement: null };
	const extracted = symbol.extractType();
	// Arrays that are "no longer pointerImpl() but still have pointerTo"
	if (!extracted.pointerTo) return traditional;
	// Volatile arrays must stay in memory
	if (extracted.isVolatile()) return traditional;
	// Only arrays of simple (one word) elements can use the special layouts
	if ((!['basic', 'device', 'null'].includes(extracted.pointerTo.kind)) || extracted.pointerTo.isPointerImpl()) {
		return traditional;
	}
	const config = optimizeConfig ?? {};
	if (!config["doArrayOptimize"]) return traditional;
	if (symbol.isConst) {
		return config["constArrayOptimize"] ?? config["arrayOptimize"] ?? { type: 'encoded', mutable: false, implement: null };
	}
	return config["arrayOptimize"] ?? { type: 'embedded', mutable: true, implement: null };
}

export class Optimizer extends ASTVisitor {
	/**
		 * @typedef {{
		 * 	calls: integer,
		 *  hasSideEffects: boolean,
		 *  isAddressed: boolean?,
		 *  isDefinition: boolean,
		 *  isInline: boolean?,
		 *  canInline: boolean,
		 *  node: FunctionDeclarationNode?,
		 *  scope: Scope?,
		 *  size: number?,
		 *  writtenVarsUnknown: boolean,
		 *  writtenVars: SymbolEntry[]
		 * }} functionInfoEntry
		 * 
		 * @typedef {number | string | VariableLinker | extBuiltinConstant} constantInfo
		 * @typedef {{varName: string, scope: Scope, symbol: SymbolEntry?}} variableModification
		 */
    constructor(compiler = null) {
		super(compiler);
		/**
		 * @type {SemanticAnalyzer}
		 */
		this.semantic = compiler.semanticAnalyzer;
        this.modified = false;
        this.errors = [];
        this.warnings = [];
		this.inlinedScopeId = 0;
		this.inlineCounter = 0;
		/**
		 * Functions that must not be inlined AUTOMATICALLY.
		 *
		 * `soft` holds what `#pragma noinline` asked for, which the `inline`
		 * keyword outranks. `hard` holds what correctness requires (a function
		 * the generated stack walker jumps to, say) and nothing outranks it.
		 * `all` means "every function".
		 *
		 * @type {{soft: Set<string>, hard: Set<string>, all: boolean, allHard: boolean}}
		 */
		this.autoInlineForbidden = {
			soft: new Set(), hard: new Set(), all: false, allHard: false
		};
        
        // 优化状态
        this.functionCallGraph = new Map();
		
		/**
		 * @type {Map<string, functionInfoEntry>}
		 */
        this.functionInfo = new Map();
        this.constants = new Map(); // 全局常量表
		/**
		 * 
		 * @type {Map<string, Map<string, constantInfo>>}
		 */
        this.localConstants = new Map(); // 局部常量表
		/**
		 * @type {Map<string, Map<string, {reads: number, writes: number, canOptimize: boolean?}>>}
		 */ 
        this.variableUses = new Map(); // 变量使用统计 {scopePath: Map<varName, {reads, writes}>}
		//this.visitedSideEffects = false;

        // 作用域分析
		/**
		 * @type {Scope}
		 */
        this.currentScope = null;
		this.currentFunction = null;
		/**
		 * @type {(Scope | null)[]}
		 */
        this.scopeStack = [];
		/**
		 * @type {(string | null)[]}
		 */
		this.callStack = [];
        this.analyzedScopes = new Set();

		this.arrayState = new ArrayStateReferrer();

		this.optimizeConfig = {};
    }

	/**
	 * An optimization NOTE -- what the optimizer DID: inlined a call, removed
	 * a variable, deleted dead code, unrolled a loop, ...
	 *
	 * These are not remarks about the program (the way "condition is always
	 * true" is), but a trace of the compilation, so they belong on the console
	 * instead of in the warning list a user is supposed to read.
	 *
	 * @param {string} message
	 */
	logOptimization(message) {
		console.log(`[Optimizer] ${message}`);
	}

	/**
	 * 
	 * @param {{
	 * 	globalScope: Scope,
	 *  typeTable: Map<string, TypeInfo>,
	 *  symbolTable: *,
	 *  structTable: *,
	 *  typedefTable: *
	 * }} analysisResult 
	 * @param {ProgramNode} ast 
	 * @returns 
	 */
    optimize(analysisResult, ast) {
        const { globalScope, symbolTable, typeTable, structTable, typedefTable } = analysisResult;
        
        this.ast = ast;
		/**
		 * @type {Scope}
		 */
        this.globalScope = globalScope;
        this.symbolTable = symbolTable;
        this.typeTable = typeTable;
        this.structTable = structTable;
        this.typedefTable = typedefTable;
        
        this.modified = false;
        this.errors = [];
        this.warnings = [];
        this.analyzedScopes.clear();

		if (this.compiler && this.compiler.extraConfig) {
			this.optimizeConfig = this.compiler.extraConfig.getAttribute('optimizeOption') ?? {};
		}
        
		/*
		Every `for` becomes a `while` before anything looks at the program, so
		that there is only one kind of loop to reason about.
		*/
		this.convertForLoopsToWhile();

        // 多轮优化
        let iteration = 0;
        const maxIterations = 10;
        
        do {
            this.modified = false;
			console.log(`=== Begin optimization round ${iteration} ===`);
            this.optimizationPass();
			this.analyzedScopes.clear();
			console.log(`=== End optimization round ${iteration} ===`)
            iteration++;
			// debug:
			//console.log(iteration + ' -th optimize:');
			//console.log(this);
        } while (this.modified && iteration < maxIterations);

		// Once everything is known, promote fully determined arrays
		this.finalizeConstantArrays();

        return {
            success: this.errors.length === 0,
            ast: this.ast,
            errors: this.errors,
            warnings: this.warnings,
            optimized: iteration > 1,
			total_iterations: iteration	/* Manually added for debug */
        };
    }

    optimizationPass() {
		this.arrayState.clear();
		// A fresh simulation budget for this round
		this.grossSimulationBudget = null;

        // 1. 收集全局信息（函数调用图等）
		this.visitedFunction = new Set();
		/**
		 * 
		 * @param {Scope} scope 
		 */
		const initializeScopes = scope => {
			scope.symbols.forEach(child => {
				if (child.isEnumConstant !== true) child.isConstant = false;
			})
			scope.children.forEach(child => initializeScopes(child));
			this.localConstants.set(scope.getPath(), new Map());
			this.variableUses.set(scope.getPath(), new Map());
		};
		initializeScopes(this.globalScope);

        this.collectGlobalInfo();

        // 3. 按作用域递归分析
        this.analyzeScope(this.globalScope);

		/*
		Fix what this round considers part of the program before anything
		reads the tree. Uncalled functions -- the inline helpers a header
		defines above all -- are not requirements of this program: their
		pointer parameters must not be diagnosed and their bodies must not be
		emitted. The analysis and the removal below share this one verdict.
		*/
		this.liveFunctions = this.liveFunctionNames();

		// 4. Decide which pointers may store a NAME instead of an address
		this.analyzeNamePointers();
		// Needs the verdict of the pass above: `int *p = &x` is fine only when p
		// is a name pointer.
		this.markBuiltinOutputTargets();

		// Scope optimizing done in global analyses
		/*
		const optimizingScope = scope => {
			// First optimize children scopes!
			scope.children.forEach(child => optimizingScope(child));
			this.optimizeScope(scope);
		};
		optimizingScope(this.globalScope);
		*/
		
		// 2. 删除无用函数
        this.removeUnusedFunctions();
        
        // 4. 函数内联
        this.inlineFunctions();
        
        // 5. 全局死代码消除
        this.globalDeadCodeElimination();
        // 6. Collapse inlined `p = f(p, ...)` value-struct copy-in/copy-out pairs.
        this.optimizeInlinedStructCopies();
    }

    // =============== 作用域分析 ===============

	// ! Manually adjusted !
	// This actually direct finds program entry
	/**
	 * Decide which pointers may store the NAME of what they point at
	 * (`read`/`write @this <name>`) instead of a `block`/`pos` pair.
	 *
	 * Off unless `#pragma optimize(pointer)` is given, and it needs v150.
	 * Even then a pointer only qualifies when
	 *
	 *  - everything ever stored into it is the address of a plain register
	 *    variable, or of a member of a register struct (which is a register
	 *    too), or of another qualifying pointer;
	 *  - what it points at fits in ONE register -- a traditional pointer takes
	 *    two, so `&p` is only allowed when p is itself a name pointer;
	 *  - it is never involved in pointer arithmetic (`p + 2`, `p[2]`, `p++`),
	 *    which only makes sense for arrays;
	 *  - it is never assigned from an array, nor into an array;
	 *  - and it does not live inside a recursive function, where a register
	 *    would not survive the nested call.
	 *
	 * Pointers that are assigned to one another share a verdict, so a pointer
	 * can never end up holding a name while a related one holds an address.
	 *
	 * The representation is never chosen on the compiler's own: a pointer only
	 * becomes a name pointer because the program asked for it, either with
	 * `#pragma optimize(pointer)` (which asks for all of them) or explicitly
	 * with `int *byname p`, `p = byname(&x)` or a `byname` parameter. An
	 * explicit request that cannot be honoured is an ERROR, never a silent
	 * fall back to a `block`/`pos` pair -- a pointer carrying an address where
	 * a name is expected reads and writes whatever register happens to be
	 * named that, and nothing else.
	 *
	 * This pass is therefore the only place that decides the representation.
	 * It writes `usesNamePointer` on the pointer and `namePointersOnly` on the
	 * target; the generator and the infrastructure read those flags instead of
	 * working the question out a second time.
	 */
	/**
	 * Find every variable whose address is only ever taken by a builtin that
	 * WRITES through it -- `ulocate` and `ucontrol` take their output
	 * parameters as register NAMES (`ulocate ... outx outy found building`).
	 *
	 * For such a variable the name is all that is needed, so it can stay a
	 * register. This is not the name pointer optimisation: nothing is stored
	 * anywhere and no `read @this` is involved, so it applies at every version,
	 * with or without `#pragma optimize(pointer)` -- which only governs
	 * pointers that keep a name in a variable.
	 *
	 * One ordinary `&x` (`int *p = &x`, say) needs a real address, and then x
	 * goes to memory as usual.
	 */
	markBuiltinOutputTargets() {
		/** @type {Map<string, {total: number, builtin: number, symbol: any}>} */
		const uses = new Map();
		const isOutputBuiltin = (name, index) => {
			if (name === 'ulocate' || name === 'ucontrol') return true;
			const symbol = this.globalScope?.lookup?.(name) ?? null;
			return Array.isArray(symbol?.type?.nominalPointers)
				&& symbol.type.nominalPointers.includes(index);
		};
		const symbolOf = (expr, scope) => {
			if (!expr || expr.type !== 'Identifier') return null;
			return scope?.lookup?.(expr.name) ?? null;
		};
		const note = (symbol, builtin, pointerSymbol = null, label = '?') => {
			if (!symbol) return;
			const key = symbol.getAssemblySymbol?.() ?? symbol.name ?? null;
			if (!key) return;
			if (!uses.has(key)) uses.set(key, { occurrences: [], symbol });
			uses.get(key).occurrences.push({
				builtin: builtin === true,
				pointerSymbol,
				label: arguments.length > 3 ? arguments[3] : '?'
			});
		};

		/*
		`&x` inside an uncalled function is not an address this program ever
		takes: a header's inline helper keeps its own body, but that body is
		not part of this program.
		*/
		const liveFunctions = this.liveFunctions ?? this.liveFunctionNames();
		const walk = (node, scope) => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) { node.forEach(child => walk(child, scope)); return; }
			if (node.type === 'FunctionDeclaration'
				&& node.name !== 'main' && !liveFunctions.has(node.name)) return;
			if (node.type === 'FunctionCall' || node.type === 'BuiltinCall') {
				// A builtin keeps its name on `functionName`, a user call on `callee`
				const callee = node.callee?.name ?? node.functionName ?? node.name ?? null;
				for (const [index, arg] of (node.arguments ?? []).entries()) {
					if (arg && arg.type === 'UnaryExpression' && arg.operator === '&') {
						/*
						The walk reaches this node again when it descends into
						`arguments`; that pass must not count it a second time as
						an ordinary address use.
						*/
						arg.__outputParameter = true;
						note(symbolOf(arg.argument, scope), isOutputBuiltin(callee, index), null, 'call:' + callee);
					}
				}
			} else if (node.type === 'UnaryExpression' && node.operator === '&'
				&& !node.__outputParameter) {
				note(symbolOf(node.argument, scope), false, null, 'bare:' + node.argument?.type);
			}
			/*
			`int *p = &x` and `p = &x`: whether x needs a REAL address depends on
			whether p keeps names, which the pointer pass above has just decided
			-- so remember the pointer and judge it afterwards.
			*/
			const pointerTarget = name => {
				if (!name || typeof name !== 'string') return null;
				const target = scope?.lookup?.(name) ?? null;
				if (!target) return null;
				const kind = target.myType?.()?.kind ?? target.type?.type?.kind ?? null;
				return kind === 'pointer' ? target : null;
			};
			if (node.type === 'VariableDeclarator' && node.initializer
				&& node.initializer.type === 'UnaryExpression'
				&& node.initializer.operator === '&') {
				const target = pointerTarget(node.name);
				if (target) {
					node.initializer.__outputParameter = true;
					note(symbolOf(node.initializer.argument, scope), false, target, 'decl');
				}
			}
			if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier'
				&& node.right?.type === 'UnaryExpression' && node.right.operator === '&') {
				const target = pointerTarget(node.left);
				if (target) {
					node.right.__outputParameter = true;
					note(symbolOf(node.right.argument, scope), false, target);
				}
			}
			if (node.children) node.children.forEach(child => walk(child, scope));
			const fields = ['functions', 'globalDeclarations', 'typeDefinitions', 'statements',
				'expression', 'test', 'consequent', 'alternate', 'body', 'init', 'update',
				'argument', 'left', 'right', 'declarators', 'arguments', 'callee', 'initializer'];
			for (const field of fields) {
				if (Array.isArray(node[field])) node[field].forEach(child => walk(child, scope));
				else if (node[field] && typeof node[field] === 'object') walk(node[field], scope);
			}
		};
		this.ensureFunctionDeclarations();

		const walkScope = scope => {
			const owner = this.functionOfScope(scope);
			if (owner && owner !== 'main' && !liveFunctions.has(owner)) return;
			if (scope?.astNode) walk(scope.astNode, scope);
			scope?.children?.forEach(walkScope);
		};
		walkScope(this.globalScope);

		this.recursiveFunctions ??= this.findRecursiveFunctions?.(this.functionCallGraph) ?? new Set();
		for (const use of uses.values()) {
			/*
			Every single `&x` has to be nameable: either a builtin output
			parameter (the instruction takes the name anyway), or stored into a
			pointer that itself keeps names (then the name is what p holds and
			nothing needs a real address).
			*/
			const nameable = use.occurrences.every(o =>
				o.builtin
				// The pointer never survived (dead code) -- nothing reads the address
				|| o.pointerSymbol === null && o.dead === true
				|| o.pointerSymbol?.usesNamePointer === true);
			if (!nameable) continue;
			const symbol = use.symbol;
			const type = symbol?.myType?.() ?? symbol?.type?.type ?? null;
			if (!type) continue;
			// Only something that fits a single register can be named
			if (['pointer', 'array', 'struct', 'union'].includes(type.kind)) continue;
			// These have to live in memory, so there is no register to name
			if (this.isSharedSymbol(symbol)
				|| symbol.isVolatile || symbol.isExtern || symbol.isStatic || symbol.isPersistent) continue;
			if (this.isRecursiveSymbol?.(symbol)) continue;
			symbol.addressedAsBuiltinOutput = true;
		}
	}

	/**
	 * Index every function declaration by name, so a call site can find the
	 * PARAMETER symbol an argument lands in.
	 */
	ensureFunctionDeclarations() {
		if (this.functionDeclarations) return this.functionDeclarations;
		/** @type {Map<string, any>} */
		this.functionDeclarations = new Map();
		const collect = node => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) { node.forEach(collect); return; }
			if (node.type === 'FunctionDeclaration' && node.name) {
				const previous = this.functionDeclarations.get(node.name);
				if (!previous || node.body) this.functionDeclarations.set(node.name, node);
			}
			for (const key of ['functions', 'globalDeclarations', 'statements',
				'declarations', 'children', 'body']) {
				const child = node[key];
				if (Array.isArray(child)) child.forEach(collect);
				else if (child && typeof child === 'object') collect(child);
			}
		};
		collect(this.ast ?? this.globalScope?.astNode ?? null);
		const collectFromScope = scope => {
			if (scope?.astNode?.type === 'FunctionDeclaration' && scope.astNode.name) {
				const previous = this.functionDeclarations.get(scope.astNode.name);
				if (!previous || scope.astNode.body) {
					this.functionDeclarations.set(scope.astNode.name, scope.astNode);
				}
			}
			scope?.children?.forEach(collectFromScope);
		};
		collectFromScope(this.globalScope);
		return this.functionDeclarations;
	}

	analyzeNamePointers() {
		const config = this.optimizeConfig ?? {};
		const version = this.compiler?.config?.getAttribute('targetVersion') ?? 0;
		const pragmaOn = config.doPointerOptimize === true;
		/*
		The pointers the program explicitly asked to be name pointers:
		`int *byname p`, a `byname` parameter, and the target of `byname(&x)`.
		The first two are what the PASS is for, so it has to run for them even
		without the pragma; the target is not a pointer and is never registered.
		*/
		const requests = this.namePointerRequests();
		/*
		`byname(&x)` also asks for a name when the pointer that receives it is
		only named there -- `q = byname(&x);` marks the TARGET, not the pointer,
		so the pointer has to be found by looking at the call. The semantic
		records every target it accepted, which is exactly "this program used
		byname()", and is what makes the pass run for that form.
		*/
		const bynameUsed = (this.semantic?.forcedNamePointers?.size ?? 0) > 0;
		/*
		With no memory block there is nowhere for a `block`/`pos` pair to point
		at, so every pointer use has to be answered: the pass has to run even
		when the program asked for nothing, to say what is missing.
		*/
		const noMemory = this.hasNoMemoryBlock();
		if (!pragmaOn && requests.size === 0 && !bynameUsed && !noMemory) return;
		/*
		Having no memory block is not itself a request for a name pointer. Below
		v150 the name representation does not exist, so this pass has nothing
		to offer a program that never asked for one; let the generator report a
		memory requirement only if the program actually needs memory.
		*/
		if (version < 150 && !pragmaOn && requests.size === 0 && !bynameUsed) return;
		/*
		`read`/`write @this <name>` arrived in v150. Below that a name pointer
		does not exist, so asking for one cannot be satisfied -- say so instead
		of emitting a `block`/`pos` pair into a register the program reads as a
		name.
		*/
		if (version < 150) {
			if (pragmaOn) {
				this.reportNamePointerProblem('pointer',
					'#pragma optimize(pointer) needs target version 150 or newer, but this program targets v'
					+ version);
			} else {
				if (requests.size === 0) {
					this.reportNamePointerProblem('byname',
						'byname(&x) holds a register NAME, which needs target version 150 or newer,'
						+ ' but this program targets v' + version);
				}
				[...requests.values()].forEach(symbol => this.reportNamePointerProblem(symbol,
					`'${symbol.name}' holds a register NAME ('int *byname' / 'byname(&x)'),`
					+ ' which needs target version 150 or newer, but this program targets v' + version));
			}
			return;
		}
		// Which functions call themselves (directly or not)? Nothing local to
		// one can be kept in a register.
		this.recursiveFunctions = this.findRecursiveFunctions?.(this.functionCallGraph) ?? new Set();


		/** @type {Map<string, any>} */
		const pointers = new Map();
		/** @type {Map<string, Set<string>>} */
		const addressTaken = new Map();
		/** @type {Map<string, any>} the variable each address belongs to */
		const targetOf = new Map();

		/**
		 * Does a value of this type fit in a single register?
		 * @param {any} type
		 * @returns {boolean}
		 */
		const isSingleRegister = (type) => {
			if (!type || !type.isTypeInfo) return false;
			switch (type.kind) {
				case 'pointer':
					// A traditional pointer takes two words (`_block` / `_pos`);
					// only a name pointer takes one.
					return false;
				case 'array':
				case 'struct':
				case 'union':
					return false;
				default:
					return true;
			}
		};

		/**
		 * A flat register struct whose direct members are all single-register
		 * values. These are the aggregates a `byname` pointer can name with one
		 * name per member; arrays, nested structs and memory aggregates are not
		 * part of this first name-packet form.
		 *
		 * @param {any} type
		 * @returns {boolean}
		 */
		const isNameableAggregate = (type) => {
			return !!type && type.kind === 'struct' && isNameableRegisterStruct(type);
		};

		const keyOf = symbol => symbol?.getAssemblySymbol?.() ?? symbol?.name ?? null;

		/**
		 * Look a name up in `scope`, falling back to a search over every scope:
		 * the pass runs on a scope tree where a call site may be visited from a
		 * scope that does not chain up to the one the variable lives in.
		 * @param {any} scope
		 * @param {string?} name
		 */
		const lookupName = (scope, name) => {
			if (!name) return null;
			const direct = scope?.lookup?.(name) ?? null;
			if (direct) return direct;
			let found = null;
			const visit = sc => {
				if (found) return;
				sc?.symbols?.forEach(sym => {
					if (!found && (sym.name === name)) found = sym;
				});
				if (!found) sc?.children?.forEach(visit);
			};
			visit(this.globalScope);
			return found;
		};

		const typeOfSymbol = symbol => symbol?.myType?.() ?? symbol?.type?.type ?? null;

		const isPointerSymbol = symbol => typeOfSymbol(symbol)?.kind === 'pointer';

		/*
		A pointer to a struct whose representation is a NAME PACKET is one
		register per member, not a single-register name pointer. It is decided
		by the struct/byname rules (isNameableRegisterStruct and the pointer's
		own flags), so this pass must not judge it as an address pair.
		*/
		const isStructNamePacketSymbol = symbol => {
			if (!isPointerSymbol(symbol)) return false;
			const type = typeOfSymbol(symbol);
			const pointee = type?.pointerTo ?? null;
			if (!pointee || pointee.isTypeInfo !== true
				|| !['struct', 'union'].includes(pointee.kind)) return false;
			return symbol.usesNamePointer === true
				|| symbol.forcedNamePointer === true
				|| symbol.addressedByName === true
				|| isNamePointerType(type);
		};

		const isArraySymbol = symbol => {
			const type = typeOfSymbol(symbol);
			return !!type && (type.kind === 'array');
		};

		/**
		 * An array symbol that travels as ONE packed handle cell (`int h[];`,
		 * `int h[] = slice(...)`, a handle parameter). Its address is the NAME
		 * of that one register even when a static length carried over from a
		 * slice makes `widthOfType` report two.
		 */
		const isHandleArraySymbol = symbol => isArraySymbol(symbol)
			&& (symbol.isUnboundHandle === true || symbol.arrayParamRep === 'handle'
				|| widthOfType(typeOfSymbol(symbol)) === 1);

		/**
		 * Whether the pointer itself lives in ANOTHER processor.
		 *
		 * `remote int *p = &rs;` and `int *byname remote q = remote(@this,
		 * "g:.qq")` reach the other side the same way, but only the second form
		 * is consumed by `consumeRemoteDirective`, so the flag is not always on
		 * the symbol. It is never on the pointer's own type either: `remote`
		 * qualifies what is POINTED AT (the pointee type carries it), and the
		 * `remote()` form adds it as a flag. Reading all three is what keeps the
		 * answer independent of which of them happened to be recorded.
		 *
		 * @param {any} symbol
		 * @returns {boolean}
		 */
		const isRemotePointerSymbol = symbol => {
			if (symbol?.isRemote === true || symbol?.remoteStored === true) return true;
			const type = typeOfSymbol(symbol);
			return (type?.isRemote?.() === true) || (type?.pointerTo?.isRemote?.() === true);
		};

		/**
		 * @param {any} symbol
		 * @returns {any} the entry describing this pointer
		 */
		const register = symbol => {
			const key = keyOf(symbol);
			if (!key) return null;
			if (!pointers.has(key)) {
				pointers.set(key, {
					key, symbol,
					sources: new Set(),	// what may be stored into it
					peers: new Set(),	// pointers assigned to / from it
					bad: false,
					/*
					`used` is "the program does something with this pointer", as
					opposed to merely declaring it: a pointer nothing ever stores
					into or dereferences is not a program that needs an address.
					*/
					used: false,
					/*
					`requested` is "the program asked for a name": either the
					declaration said `*byname`, or a `byname(&x)` reaches it.
					`byname(&x)` is a request wherever it appears, so this is not
					only read off the declaration.
					*/
					requested: requests.has(key),
					/*
					Why a name pointer is not possible, in words. `bad` alone only
					says that it is not, and "not" is not something a user can act
					on.
					*/
					reason: null
				});
			}
			return pointers.get(key);
		};

		/**
		 * Record why a name pointer is out of reach for this pointer.
		 * @param {any} entry
		 * @param {string} why
		 */
		const disqualify = (entry, why) => {
			if (!entry || entry.bad) return;
			entry.bad = true;
			entry.reason = why;
		};


		/**
		 * Classify `&expr`, i.e. whether the target is a single register whose
		 * name can be stored.
		 * @param {any} expr
		 * @param {any} scope
		 * @returns {{kind: string, target: string?, targetSymbol: any?}}
		 */
		const classifyAddress = (expr, scope) => {
			if (!expr) return { kind: 'invalid', target: null, targetSymbol: null };
			if (expr.type === 'UnaryExpression' && expr.operator === '*') {
				// `&*q` is just `q`
				return classify(expr, scope);
			}
			if (expr.type === 'Identifier') {
				const symbol = scope?.lookup(expr.name) ?? expr.symbol ?? lookupName(scope, expr.name);
				if (!symbol) return { kind: 'invalid', target: null, targetSymbol: null };
				if (symbol.isSharedStorage === true) {
					/*
					A shared object lives in a fixed memory block. Its address is
					a building + offset pair, never a register name, so it must
					not participate in the name-pointer representation.
					*/
					return { kind: 'invalid', target: null, targetSymbol: symbol };
				}
				if (isPointerSymbol(symbol)) {
					// Pointing at a pointer: only allowed if that one is a name pointer
					return { kind: 'pointer', target: keyOf(symbol), targetSymbol: symbol };
				}
				if (isArraySymbol(symbol)) {
					/*
					A HANDLE array (an open dimension, or a remote array) is ONE
					register -- the cell holding the handle -- so its address is the
					NAME of that register, just like a scalar. A memory array has a
					block/offset pair and no single register to name.
					*/
					if (isHandleArraySymbol(symbol)) {
						if (symbol.isVolatile || symbol.isStatic || symbol.isPersistent
							|| (symbol.isExtern && !symbol.isGlobal)) {
							return { kind: 'invalid', target: null, targetSymbol: symbol };
						}
						return { kind: 'register', target: keyOf(symbol), targetSymbol: symbol };
					}
					return { kind: 'invalid', target: null, targetSymbol: symbol };
				}
				volatileGuard(symbol);
				/*
				An `extern` GLOBAL keeps its own register name (`g:.c`) even when
				this program does not define it, and a name pointer stores nothing
				but that name: what an address of it would mean is a separate
				question, and refusing the name here only broke a program that
				worked. A local `extern` has no such name, so it stays out.
				*/
				const nameable = symbol.isExtern && !symbol.isGlobal;
				if (symbol.isVolatile || nameable || symbol.isStatic || symbol.isPersistent) {
					return { kind: 'invalid', target: null, targetSymbol: symbol };
				}
				if (isNameableAggregate(typeOfSymbol(symbol))) {
					return { kind: 'aggregate', target: keyOf(symbol), targetSymbol: symbol };
				}
				if (!isSingleRegister(typeOfSymbol(symbol))) {
					return { kind: 'invalid', target: null, targetSymbol: symbol };
				}
				return { kind: 'register', target: keyOf(symbol), targetSymbol: symbol };
			}
			if (expr.type === 'MemberExpression') {
				// `&s.m`: allowed when s is a register struct, because then the
				// member is a register of its own
				const object = expr.children?.[0] ?? expr.object ?? null;
				if (!object || object.type !== 'Identifier') {
					return { kind: 'invalid', target: null, targetSymbol: null };
				}
				const owner = lookupName(scope, object.name);
				if (!owner) return { kind: 'invalid', target: null, targetSymbol: null };
				if (owner.isSharedStorage === true) {
					// A member of a shared object is reached through its block.
					return { kind: 'invalid', target: null, targetSymbol: owner };
				}
				const type = typeOfSymbol(owner);
				if (!type || !['struct', 'union'].includes(type.kind)) {
					return { kind: 'invalid', target: null, targetSymbol: null };
				}
				if (type.isPointerImpl?.()) return { kind: 'invalid', target: null, targetSymbol: owner };
				return { kind: 'register', target: null, targetSymbol: owner };
			}
			return { kind: 'invalid', target: null, targetSymbol: null };
		};

		/**
		 * Whether this call is `byname(...)`.
		 * @param {any} expr
		 * @returns {boolean}
		 */
		const isByNameCall = expr => {
			if (!expr) return false;
			/*
			`byname(&x)` is a BUILTIN call: the parser makes a `BuiltinCall` node
			(`functionName`, no `callee`), while a call to a function the program
			declares is a `FunctionCall` (`callee.name`). Looking only for the
			latter is what made this form invisible: the three ways of asking for
			a name pointer took three different paths, and this one had none.
			*/
			if (expr.type !== 'FunctionCall' && expr.type !== 'BuiltinCall') return false;
			const callee = expr.functionName ?? expr.callee?.name ?? null;
			return callee === 'byname';
		};

		/**
		 * Classify a value that is stored into a pointer.
		 * @param {any} expr
		 * @param {any} scope
		 * @returns {{kind: string, target: string?, targetSymbol: any?, explicit: boolean?}}
		 */
		const classify = (expr, scope) => {
			if (!expr) return { kind: 'invalid', target: null, targetSymbol: null };
			/*
			`byname(&x)` IS the name of x, so storing one into a pointer asks for
			the name representation. Recognising it here rather than in each
			place a pointer is declared is what makes the three ways of writing
			it -- `int *byname p`, `int *p = byname(&x)`, `p = byname(&x)` -- the
			same case, and it is a request for THAT pointer: `explicit` marks it.
			*/
			if (isByNameCall(expr)) {
				const argument = expr.arguments?.[0] ?? null;
				const inner = classifyAddress(argument?.type === 'UnaryExpression'
					&& argument.operator === '&' ? argument.argument : null, scope);
				if (inner.kind !== 'register' && inner.kind !== 'aggregate') {
					return {
						kind: 'invalid', target: null, targetSymbol: inner.targetSymbol,
						explicit: true, byname: true
					};
				}
				return { ...inner, explicit: true, byname: true };
			}
			switch (expr.type) {
				case 'UnaryExpression':
					if (expr.operator !== '&') return { kind: 'invalid', target: null, targetSymbol: null };
					return classifyAddress(expr.argument, scope);
				case 'Identifier': {
					const symbol = scope?.lookup(expr.name) ?? expr.symbol ?? lookupName(scope, expr.name);
					if (!symbol) return { kind: 'invalid', target: null, targetSymbol: null };
					if (isPointerSymbol(symbol)) {
						return { kind: 'pointer', target: keyOf(symbol), targetSymbol: symbol };
					}
					// `p = arr` : an array decays to a real address
					return { kind: 'invalid', target: null, targetSymbol: symbol };
				}
				case 'BinaryExpression':
				case 'MemberExpression':
				case 'FunctionCall':
				case 'BuiltinCall':
				case 'CastExpression':
				default:
					// Arithmetic on a pointer walks an array; anything unknown is
					// refused rather than guessed at.
					return { kind: 'invalid', target: null, targetSymbol: null };
			}
		};


		const volatileGuard = symbol => { };

		/**
		 * Note that `expr` is stored into `pointerSymbol`.
		 * @param {any} pointerSymbol
		 * @param {any} expr
		 * @param {any} scope
		 * @param {boolean} [extraBad]
		 * @param {string} [extraWhy]
		 */
		const note = (pointerSymbol, expr, scope, extraBad = false, extraWhy = null) => {
			const entry = register(pointerSymbol);
			if (!entry) return;
			entry.used = true;
			if (extraBad) disqualify(entry, extraWhy ?? 'it is not a plain assignment');
			// Anything inside a recursive function must live in memory
			if (this.isRecursiveSymbol?.(pointerSymbol)) {
				disqualify(entry, 'it is a local of a recursive function, where a register would not survive the nested call');
			}
			const info = classify(expr, scope);
			if (info.explicit === true) entry.requested = true;
			entry.sources.add(info.kind);
			if (info.kind === 'pointer' && info.target) {
				entry.peers.add(info.target);
			} else if (info.kind === 'aggregate') {
				if (info.byname !== true) {
					disqualify(entry, describeBadTarget(info.targetSymbol));
				}
			} else if (info.kind !== 'register') {
				if (info.byname === true) {
					disqualify(entry, describeBadByName(info.targetSymbol));
				} else if (info.targetSymbol) {
					disqualify(entry, describeBadTarget(info.targetSymbol));
				} else {
					disqualify(entry, 'what is stored into it is not the address of a plain register variable');
				}
			}
			if ((info.kind === 'register' || info.kind === 'aggregate') && info.target) {
				if (!addressTaken.has(info.target)) addressTaken.set(info.target, new Set());
				addressTaken.get(info.target).add(entry.key);
				if (info.targetSymbol) targetOf.set(info.target, info.targetSymbol);
			}
			if ((info.kind === 'register' || info.kind === 'aggregate') && info.targetSymbol
				&& this.isRecursiveSymbol?.(info.targetSymbol)) {
				// The target itself lives in a recursive function: not a register
				disqualify(entry, `it points at '${info.targetSymbol.name}', a local of a recursive function`);
			}
		};

		/**
		 * Why `&x` cannot be a name.
		 * @param {any} symbol
		 * @returns {string}
		 */
		const describeBadTarget = symbol => {
			if (!symbol) return 'what it points at is not a single register';
			if (symbol.isVolatile) return `'${symbol.name}' is volatile`;
			if (symbol.isExtern && !symbol.isGlobal) return `'${symbol.name}' is declared extern`;
			if (symbol.isStatic) return `'${symbol.name}' is static`;
			if (symbol.isPersistent) return `'${symbol.name}' is persistent`;
			if (isArraySymbol(symbol)) return `'${symbol.name}' is an array, which has no single register to name`;
			if (!isSingleRegister(typeOfSymbol(symbol))) {
				return `'${symbol.name}' is not a single register`
					+ ((symbol.myType?.()?.kind === 'pointer') ? ' (a pointer takes a block and an offset)' : '');
			}
			return `the address of '${symbol.name}' is not available`;
		};

		/**
		 * Why `byname(&x)` could not be a name.
		 * @param {any} symbol
		 * @returns {string}
		 */
		const describeBadByName = symbol => {
			if (symbol) return `byname(&${symbol.name}) cannot store a name`;
			return 'byname() needs the address of a single register variable';
		};

		/*
		Skip bodies the program cannot reach. This is what keeps an unused
		inline helper from a header (stdio.h's `puts`, string.h's many
		functions) from reporting that its pointer parameter needs memory:
		the helper is dead code, not a requirement of this program.
		*/
		const liveFunctions = this.liveFunctions ?? this.liveFunctionNames();

		/**
		 * @param {any} node
		 * @param {any} scope
		 */
		const walk = (node, scope) => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) { node.forEach(child => walk(child, scope)); return; }
			if (node.type === 'FunctionDeclaration'
				&& node.name !== 'main' && !liveFunctions.has(node.name)) return;
			switch (node.type) {
				case 'AssignmentExpression': {
					const left = node.left;
					if (left && left.type === 'Identifier') {
						const symbol = scope?.lookup(left.name) ?? null;
						if (isStructNamePacketSymbol(symbol)) {
							// Packet assignment: names are copied member by member.
						} else if (isPointerSymbol(symbol)) {
							note(symbol, node.right, scope, node.operator !== '=',
								node.operator !== '=' ? 'it is ' + node.operator + '=, which needs a real address' : null);
						} else if (isArraySymbol(symbol)) {
							// `arr = p` : the pointer has to be a real address
							const source = scope?.lookup(node.right?.name ?? '') ?? null;
							const entry = isPointerSymbol(source) ? register(source) : null;
							if (entry) disqualify(entry, 'it is stored into an array, which needs a real address');
						}
					}
					break;
				}
				case 'VariableDeclarator':
				/*
				There are two declarator nodes and the parser picks between
				them by which path it took: `int *p = &x` gives a
				`VariableDeclarator`, while a declaration that starts with
				`extern` / `static` / `register` / `remote` (which `parseStatement`
				does not recognise as a type) goes down the fallback and gives a
				plain `Declarator`. Both carry the same `name` and
				`initializer`, so both have to be read here -- matching only the
				first one left every `remote int *p = &rs;` invisible, and the
				program was then judged as if nothing had ever been stored into
				`p`.
				*/
				case 'Declarator': {
					if (node.name && node.initializer) {
						const symbol = scope?.lookup(node.name) ?? null;
						if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
							note(symbol, node.initializer, scope);
						}
					}
					break;
				}
				case 'FunctionCall': {
					/*
					`oper(&x)` stores the address into the PARAMETER. The
					parameter is a pointer too, so it is judged by the same rules
					-- if it can hold a name, x never needs a real address.
					*/
					const declaration = this.ensureFunctionDeclarations()
						.get(node.functionName ?? node.callee?.name ?? null) ?? null;
					if (declaration) {
						(declaration.parameters ?? []).forEach((parameter, i) => {
							const argument = node.arguments?.[i];
							if (!argument) return;
							const name = parameter?.name?.name ?? parameter?.name ?? parameter;
							const symbol = declaration.scope?.lookup?.(name)
								?? declaration.body?.scope?.lookup?.(name) ?? null;
							if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
								note(symbol, argument, scope);
							}
						});
					}
					break;
				}
				case 'BinaryExpression': {
					/*
					`p + 1` (and `p - q`) need a real ADDRESS to move. A pointer
					that holds a name has none, so such a pointer must not be
					given the name representation -- otherwise the emitted code
					copies its (never assigned) `_block` / `_pos` and walks off
					to a link that does not exist.
					*/
					const op = node.operator;
					if (op === '+' || op === '-') {
						for (const side of [node.left, node.right]) {
							if (!side || side.type !== 'Identifier') continue;
							const symbol = scope?.lookup(side.name) ?? null;
							if (!isPointerSymbol(symbol) || isStructNamePacketSymbol(symbol)) continue;
							const entry = register(symbol);
							entry.used = true;
							disqualify(entry, 'it takes part in pointer arithmetic ('
								+ side.name + ' ' + op + ' ...), which walks memory');
						}
					}
					break;
				}
				case 'AssignmentExpression': {
					/*
					`p += 1` is the same thing written another way.
					*/
					if (node.operator === '+=' || node.operator === '-=') {
						const left = node.left;
						if (left && left.type === 'Identifier') {
							const symbol = scope?.lookup(left.name) ?? null;
							if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
								const entry = register(symbol);
								entry.used = true;
								disqualify(entry, 'it is ' + node.operator + ', which walks memory');
							}
						}
					}
					break;
				}
				case 'MemberExpression': {
					// `p[i]` is pointer arithmetic, and so is `p->m`
					const object = node.children?.[0] ?? node.object ?? null;
					if (object && object.type === 'Identifier') {
						const symbol = scope?.lookup(object.name) ?? null;
						if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
							const entry = register(symbol);
							entry.used = true;
							const pointee = typeOfSymbol(symbol)?.pointerTo ?? null;
							const aggregateMember = !node.getAttribute?.('computed')
								&& isNameableAggregate(pointee) && entry.requested;
							if (!aggregateMember) {
								disqualify(entry, 'it is indexed or dereferenced with `->`, which needs a real address');
							}
						}
					}
					break;
				}
				case 'UnaryExpression': {
					if (node.operator === '*' && node.argument) {
						/*
						`*p` on its own says nothing about the representation: a name
						pointer dereferences perfectly well (`read/write @this`).
						It is registered so that `int *w; *w = 5;` is visible as a use
						of a pointer, which is what makes the no-memory diagnostic
						fire for a pointer that is never given a target.
						*/
						const argument = node.argument;
						const name = argument?.type === 'Identifier' ? argument.name : null;
						if (name) {
							const symbol = scope?.lookup(name) ?? null;
							if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
								const entry = register(symbol);
								entry.used = true;
								entry.dereferenced = true;
							}
						}
						break;
					}
					if ((node.operator === '++' || node.operator === '--') && node.argument) {
						const symbol = scope?.lookup(node.argument.name) ?? null;
						if (isPointerSymbol(symbol) && !isStructNamePacketSymbol(symbol)) {
							const entry = register(symbol);
							entry.used = true;
							disqualify(entry, 'it is incremented, which walks memory');
						}
					}
					break;
				}
				default: break;
			}
			if (node.children) node.children.forEach(child => walk(child, scope));
			const fields = ['functions', 'globalDeclarations', 'typeDefinitions', 'statements',
				'expression', 'test', 'consequent', 'alternate', 'body', 'init', 'update',
				'argument', 'left', 'right', 'declarators', 'arguments', 'callee', 'initializer'];
			for (const field of fields) {
				if (Array.isArray(node[field])) node[field].forEach(child => walk(child, scope));
				else if (node[field] && typeof node[field] === 'object') walk(node[field], scope);
			}
		};

		const walkScope = scope => {
			const owner = this.functionOfScope(scope);
			if (owner && owner !== 'main' && !liveFunctions.has(owner)) return;
			if (scope?.astNode) walk(scope.astNode, scope);
			scope?.children?.forEach(walkScope);
		};
		walkScope(this.globalScope);

		/* Nothing to decide: no pointer is used at all, so there is no verdict. */
		if (pointers.size === 0) return;

		/* Group pointers that are assigned to one another: they share a verdict. */
		const byName = new Map();
		for (const [key, entry] of pointers) byName.set(entry.symbol?.name ?? key, key);
		const groups = [];
		const seen = new Set();
		const collect = (key, group) => {
			if (group.has(key)) return;
			group.add(key);
			const entry = pointers.get(key);
			if (!entry) return;
			for (const peer of entry.peers) {
				const peerKey = byName.get(peer) ?? peer;
				if (pointers.has(peerKey)) collect(peerKey, group);
			}
			// Anything pointing AT this pointer shares its fate too
			for (const [otherKey, other] of pointers) {
				if (other.peers.has(key)) collect(otherKey, group);
			}
		};
		for (const key of pointers.keys()) {
			if (seen.has(key)) continue;
			const group = new Set();
			collect(key, group);
			group.forEach(k => seen.add(k));
			groups.push(group);
		}

		/* Fixpoint: a group qualifies only if every source of every member is a
		   register or an already qualified pointer. */
		const eligible = new Set();
		let changed = true;
		while (changed) {
			changed = false;
			for (const group of groups) {
				if (group.size === 0) continue;
				let ok = true;
				for (const key of group) {
					const entry = pointers.get(key);
					/*
					`auto` version made for real addresses: it must not be given
					the name representation, even if every call site would allow
					it -- the body may move the pointer.
					*/
					if (entry?.symbol?.noNamePointer === true) {
						ok = false;
						if (entry) disqualify(entry, 'its declaration forbids the name representation');
						break;
					}
					if (!entry || entry.bad) { ok = false; break; }
					for (const source of entry.sources) {
						if (source === 'aggregate') {
							if (entry.requested !== true) { ok = false; break; }
						} else if (source !== 'register' && source !== 'pointer') {
							ok = false; break;
						}
					}
					if (!ok) break;
					for (const peer of entry.peers) {
						const peerKey = byName.get(peer) ?? peer;
						if (!pointers.has(peerKey)) continue;
						// A peer inside the same group shares this group's verdict,
						// so it cannot block it -- otherwise `int **pp = &p` and
						// `int *p = &x` would deadlock.
						if (group.has(peerKey)) continue;
						if (!eligible.has(peerKey)) { ok = false; break; }
					}
					if (!ok) break;
				}
				if (ok && ![...group].every(k => eligible.has(k))) {
					group.forEach(k => eligible.add(k));
					changed = true;
				}
			}
		}

		/*
		Now the decision itself.

		`eligible` only says a name pointer is POSSIBLE. It may not be USED
		unless the program asked for it: `#pragma optimize(pointer)` asks for
		all of them, an explicit `int *byname p` / `byname(&x)` / `byname`
		parameter asks for that one. Everything else keeps the traditional
		`block` / `pos` pair, and with no memory to hold the target in that is an
		error naming the pointer -- never a silent change of representation,
		which is what turned a `*byname` pointer into a `getlink` of a register
		that never got assigned.
		*/
		for (const group of groups) {
			/*
			A request anywhere in the group applies to the whole group: the
			members hold one another, so they cannot differ.
			*/
			const requested = [...group].some(k => pointers.get(k)?.requested === true);
			const canBeNames = [...group].every(k => eligible.has(k));
			for (const key of group) {
				const entry = pointers.get(key);
				if (!entry) continue;
				const name = entry.symbol?.name ?? key;
				if (canBeNames && (pragmaOn || requested)) {
					entry.symbol.usesNamePointer = true;
					continue;
				}
				if (requested) {
					this.reportNamePointerProblem(entry.symbol,
						`Pointer '${name}' was declared to hold a register NAME`
						+ ' (int *byname / byname(&x)), which is not possible here:'
						+ (entry.reason ? ' ' + entry.reason : ' it is used in a way a name does not support')
						+ `. Either drop the byname and link a memory block,`
						+ ' or use #pragma optimize(pointer) for the pointers that fit.');
					continue;
				}
				/*
				Not asked for, so it stays a block/pos pair -- which is fine as
				long as there is memory to hold the target. Without any, there is
				nothing for `getlink <p>_block` to find.
				*/
				/*
				A NEAR pointer (`memsp_near`, `near int *p`) names a linked
				building of its own. Stepping it never asks `getlink` for a
				block of THIS program's memory, so it works without one.
				*/
				if (noMemory && entry.used === true && entry.symbol?.isNearPointer !== true) {
					/*
					A `remote` pointer is a different matter: it does not live
					HERE. Its words are read out of the other processor (`read
					... @p "g:.q_block"`), so the block it names is that
					processor's cell and `getlink` on it is legitimate -- a
					program that only reaches into a peer needs no memory of its
					own. Reporting it as missing memory refused a program that
					was already correct.
					*/
					if (isRemotePointerSymbol(entry.symbol)) continue;
					this.reportNamePointerProblem(entry.symbol,
						`Pointer '${name}' needs a real address`
						+ (entry.reason ? ' (' + entry.reason + ')' : '')
						+ ', but this program has no memory block linked, so there is nowhere to keep it.'
						+ ' Link a memory cell, or use the name representation instead:'
						+ ` #pragma optimize(pointer), int *byname ${name}, or byname(&x)`
						+ ' (needs target version 150 or newer).');
				}
			}
		}

		/*
		A variable whose address is only ever taken by name pointers does not
		have to live in memory at all -- that is the whole point.
		*/
		for (const [target, takers] of addressTaken) {
			if (takers.size === 0) continue;
			const entries = [...takers].map(t => pointers.get(t)).filter(e => !!e);
			/*
			`aggregate` counts an address stored into a pointer MEMBER
			(`struct S s = {7, &x};` / `s.p = &x;`). A member is not a pointer
			variable whose representation the name pass can switch, so that use
			always needs a real address.
			*/
			const aggregateUses = this.semantic?.addressUseTable?.get(target)?.aggregate ?? 0;
			const allNames = entries.length > 0
				&& entries.every(e => e.symbol?.usesNamePointer === true);
			if (allNames && aggregateUses === 0) {
				this.markNameOnlyTarget(target);
				continue;
			}
			/*
			The same holds for a variable only ever reached by a `remote`
			pointer: that pointer is a (processor, name) pair, so nothing local
			is ever addressed -- `remote int *p = &rs;` writes over there through
			`rs`'s name, and asking for memory here made a program that needs
			none fail to build.
			*/
			if (aggregateUses === 0 && entries.length > 0
				&& entries.every(e => isRemotePointerSymbol(e.symbol))) {
				this.markNameOnlyTarget(target);
				continue;
			}
			/*
			The target needs a real address because of the member store.
			Automatic name pointers at it must become ordinary pointers; an
			explicit `byname` cannot, so it is reported below.
			*/
			entries.filter(e => e.requested !== true
					&& e.symbol?.usesNamePointer === true
					&& !isRemotePointerSymbol(e.symbol))
				.forEach(e => { e.symbol.usesNamePointer = false; });
			/*
			Some pointer asked for the NAME of this variable, and another one
			needs its real address: a register cannot be both. The name request
			is the one that cannot be satisfied, so it is the one that is
			refused -- silently doing either produced a program that wrote to a
			register nothing had ever written.
			*/
			const targetName = targetOf.get(target)?.name ?? target;
			const others = entries.filter(e => e.symbol?.usesNamePointer !== true)
				.map(e => e.symbol?.name ?? e.key);
			entries.filter(e => e.requested === true).forEach(e => this.reportNamePointerProblem(e.symbol,
				`Pointer '${e.symbol?.name ?? e.key}' was asked to hold the name of`
				+ ` '${targetName}', but that variable also has to be reachable at a real`
				+ ' address, because ' + others.join(', ') + ' point'
				+ (others.length === 1 ? 's' : '') + ' at it as an ordinary pointer.'
				+ ' A register has no address, so the two cannot both be done:'
				+ ' let every pointer at that variable use the same representation'
				+ ' (name pointers, or real addresses with a memory block linked).'));
		}
		/*
		A handle member reached by name (`int (*p)[] = &q.data;`): the owner
		struct must keep its registers and their names, so it is marked exactly
		like a variable only ever reached through a name pointer.
		*/
		const markMemberAddressed = scope => {
			scope?.symbols?.forEach(symbol => {
				if (symbol?.memberAddressedByName === true) symbol.namePointersOnly = true;
			});
			(scope?.children ?? []).forEach(markMemberAddressed);
		};
		markMemberAddressed(this.globalScope);
	}

	/**
	 * Every pointer the program explicitly asked to be a name pointer, keyed by
	 * assembly name.
	 *
	 * `int *byname p`, a `byname` parameter, and the variable `byname(&x)` names
	 * all set `forcedNamePointer`. The last of those is a target rather than a
	 * pointer, so it never reaches the analysis and asking for it here is
	 * harmless.
	 *
	 * @returns {Map<string, any>}
	 */
	namePointerRequests() {
		/** @type {Map<string, any>} */
		const found = new Map();
		const visitScope = scope => {
			if (!scope) return;
			scope.symbols?.forEach(symbol => {
				if (symbol?.forcedNamePointer !== true) return;
				const type = symbol.myType?.() ?? null;
				if (type?.kind !== 'pointer') return;
				/*
				`struct pt *byname p` is the NAME PACKET representation
				(#pragma optimize(struct_pointer)): the pointer carries the name
				of every member, which is a different mechanism with its own
				eligibility rules, and asking the name pointer analysis about it
				refused a program that was working.
				*/
				const pointee = type.pointerTo ?? null;
				if (pointee && (pointee.kind === 'struct' || pointee.kind === 'union')) return;
				/*
				`struct pt *p = &st` on a register struct is the name packet too,
				recorded on the pointer itself.
				*/
				if (symbol.addressedByName === true) return;
				found.set(symbol.getAssemblySymbol?.() ?? symbol.name, symbol);
			});
			scope.children?.forEach(visitScope);
		};
		visitScope(this.globalScope);
		return found;
	}

	/**
	 * Whether this program was given no memory block at all.
	 * @returns {boolean}
	 */
	hasNoMemoryBlock() {
		return (this.compiler?.memoryInfo?.length ?? 0) === 0;
	}

	/**
	 * A shared object, or a pointer to shared memory, is observable by another
	 * processor. Treat its accesses like `volatile` / `remote`: the compiler
	 * may not delete or cache them away.
	 *
	 * @param {any} symbol
	 * @returns {boolean}
	 */
	isSharedSymbol(symbol) {
		if (!symbol) return false;
		if (symbol.isSharedStorage === true || symbol.isSharedPointer === true) return true;
		const type = symbol.myType?.() ?? null;
		return type?.isShared?.() === true;
	}

	/**
	 * Say once that a pointer cannot hold a name.
	 *
	 * The analysis runs once per optimization round, so the same complaint
	 * would otherwise be repeated up to ten times.
	 *
	 * @param {any} symbol
	 * @param {string} message
	 */
	reportNamePointerProblem(symbol, message) {
		this.reportedNamePointerProblems ??= new Set();
		if (this.reportedNamePointerProblems.has(message)) return;
		this.reportedNamePointerProblems.add(message);
		this.addError(message, symbol?.location ?? null);
	}

	/**
	 * Whether the symbol belongs to a recursive function.
	 * @param {any} symbol
	 * @returns {boolean}
	 */
	isRecursiveSymbol(symbol) {
		if (!symbol || symbol.isStatic || symbol.isPersistent) return false;
		const region = symbol.getFunctionRegion?.() ?? null;
		return !!region && this.recursiveFunctions?.has(region);
	}

	/**
	 * Record that the variable called `assemblyName` is only ever reached
	 * through name pointers, so it may stay in a register.
	 * @param {string} assemblyName
	 */
	markNameOnlyTarget(assemblyName) {
		const visitScope = scope => {
			if (!scope) return;
			scope.symbols?.forEach(symbol => {
				if ((symbol.getAssemblySymbol?.() ?? null) === assemblyName) {
					symbol.namePointersOnly = true;
				}
			});
			scope.children?.forEach(visitScope);
		};
		visitScope(this.globalScope);
	}

    analyzeScope(scope) {
        if (this.analyzedScopes.has(scope)) {
            return;
        }
        
        this.analyzedScopes.add(scope);
		
		// 进入当前作用域
        this.enterScope(scope);
        /*
        // 首先分析子作用域（从内到外）
        scope.children.forEach(childScope => {
            this.analyzeScope(childScope);
        });
        */
        // 分析当前作用域的AST节点
        if (scope.astNode) {
            this.analyzeNode(scope.astNode);
        }
        
        // 进行作用域特定的优化
        this.optimizeScope(scope);
        
        // 退出作用域
        this.exitScope();
    }

    enterScope(scope) {
        this.scopeStack.push(this.currentScope);
        this.currentScope = scope;
		// 初始化当前作用域的常量表和变量使用统计
        const scopePath = scope.getPath();
        // this.localConstants.set(scopePath, new Map());	// Can be removed
        // this.variableUses.set(scopePath, new Map());
    }

    exitScope() {
		const scopePath = this.currentScope.getPath();
        this.currentScope = this.scopeStack.pop();
    }

	/**
	 * 
	 * @param {string} name 
	 */
	enterFunction(name) {
		this.callStack.push(this.currentFunction);
		this.currentFunction = name;
	}

	exitFunction() {
		this.currentFunction = this.callStack.pop();
	}

    getCurrentScopePath() {
        return this.currentScope ? this.currentScope.getPath() : 'g';
    }

	/**
	 * 
	 * @param {Scope} scope 
	 * @param {string} varName 
	 * @param {Scope} targetScope
	 * @param {string} targetName 
	 * @remarks Duplicating a variable does not mean duplicating its variable name reference.
	 */
	duplicateVariable(scope, varName, targetScope, targetName) {
		let varRef = scope.lookupCurrent(varName);
		if (!varRef) {
			return;
		}
		varRef = varRef.duplicate();
		varRef.name = targetName;
		varRef.variableReferrer = new VariableLinker(targetName, varRef);
		targetScope.addSymbol(varRef);
		const scopePath = scope.getPath();
		const targetPath = targetScope.getPath();
		const variableScope = this.variableUses.get(scopePath);
		let targetVariableScope = this.variableUses.get(targetPath);
		if (!variableScope) {
			return;
		}
		if (!targetVariableScope) {
			targetVariableScope = new Map();
			this.variableUses.set(targetPath, targetVariableScope);
		}
		let varState = variableScope.get(varName);
		if (!varState || !varState.reads || !varState.writes ) {
			varState = {
				reads: 1,
				writes: 1,
				canOptimize: true
			};	// Prevent unexpected optimizing
		}
		targetVariableScope.set(targetName, { ...varState });
	}

    // =============== 节点分析 ===============

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {*} info 
	 * @returns 
	 */
    analyzeNode(node, info = null) {
        if (!node) return;

		const inheritances = ['hasBreak', 'hasContinue', 'returnCount'];	// Use OR-merge
		const copies = ['isLoop', 'isUnsure', 'firstLoopRun', 'inFunction', 'actualCalling', 'optimizingLoop', 'cannotCascade', 'fromCallNodeAnalysis', 'strangeLoop', 'modifiedVars',
				'atLoop', 'atUnsure', 'atFunction'	// at-components are about the scopes.
		];
		const clarifications = ['hasBreak', 'hasContinue', 'isLoop', 'isUnsure', 'firstLoopRun', 'inFunction', 'actualCalling', 'optimizingLoop', 'cannotCascade', 'fromCallNodeAnalysis', 'strangeLoop'];
        
		if (info && info.parentInfo) {
			for (const att of copies) {
				info[att] = info[att] ?? info.parentInfo[att];
			}
			for (const att of inheritances) {
				info[att] = info[att] ?? info.parentInfo[att];
			}
			for (const att of clarifications) {
				info[att] = Boolean(info[att]);
			}
		}
		if (info && info.disposeReturn) {
			node.setAttribute('disposeReturn', true);
			let copiedInfo = { ...info };
			copiedInfo.disposeReturn = false;
			copiedInfo.parentInfo = info;
			info = copiedInfo;
		}
		
		// Make replacements before analysis
		const assessment = (info && info.strangeLoop) ? false : this.shouldRunEvaluation(node, info);
		// !!! TODO: Bugs here !!!
		this.restrictiveVariables = null;
		if (!(info && (info.optimizingLoop))) {
			if (assessment) {
				this.replaceConstantAtPresent(node);
			} else if (assessment === null) {
				if (info.firstLoopRun) {
					if (info.modifiedVars && !info.modifiedVars.has("unrecognized")) {
						this.replaceConstantAtPresent(node, false, info.modifiedVars);
					} else {
						this.replaceConstantAtPresent(node, true);
					}
				} else {
					this.replaceConstantAtPresent(node);
				}
			} else {
				this.replaceConstantAtPresent(node, true);
			}
		}

		try {
			switch (node.type) {
				case 'Program':
					// this.functionInfo.clear();	// Reserved for further use
					if (node.globalDeclarations) {
						node.globalDeclarations.forEach(decl => this.analyzeNode(decl, info));
					}
					if (node.functions) {
						node.functions.forEach(func => {
							if (func.scope) {
								func.scope.recursivelyGetAllSymbols().forEach(
									/**
									 * 
									 * @param {SymbolEntry} symb 
									 */
								symb => {
									if (symb.isArray()) this.loadArrayForSymbol(symb);	// Do this first, and sth else later!
								});
							}
						});
						node.functions.forEach(func => {
							if (func.name === 'main') {
								this.analyzeNode(func, {
									actualCalling: true,
									parentInfo: info
								});
							}
						});	// Starting just from main function to prevent all those strange problems!
						const recursiveGraph = this.findRecursiveFunctions(this.functionCallGraph);
						node.functions.forEach(func => {
							const relevantSymbol = this.globalScope.lookup(func.name);
							/*
							Gone means it was inlined everywhere and dropped:
							there is nothing left to analyse. (A function built
							by the compiler -- an `auto` instantiation -- is
							dropped the same way once every call was inlined.)
							*/
							if (!relevantSymbol) return;
							/*
							Pragma handlers are reached by the generated stack /
							remote code, not by a call the analyzer can see. They
							are roots just like an addressed function, and
							analyzing their bodies is what records the calls
							they make, so `liveFunctionNames` can keep those
							callees as well.
							*/
							if (relevantSymbol.isAddressed || recursiveGraph.has(func.name)
								|| this.protectedHandlerNames().has(func.name)) {
								this.analyzeNode(func, {
									actualCalling: false,
									parentInfo: info
								});
							}
						});
					}
					break;
				
				case 'FunctionDeclaration':
					this.analyzeFunction(node, info);
					break;
					
				case 'VariableDeclaration':
					this.analyzeVariableDeclaration(node, info);
					break;
					
				case 'CompoundStatement':
					this.analyzeCompoundStatement(node, info);
					break;
					
				case 'ExpressionStatement':
					//this.analyzeExpressionStatement(node, info);
					break;
					
				case 'AssignmentExpression':
					this.analyzeAssignmentExpression(node, info);
					break;
					
				case 'Identifier':
					this.analyzeIdentifier(node, info);
					break;
					
				case 'BinaryExpression':
					this.analyzeBinaryExpression(node, info);
					break;
					
				case 'UnaryExpression':
					this.analyzeUnaryExpression(node, info);
					break;
					
				case 'IfStatement':
				case 'ConditionalExpression':
					this.analyzeIfStatement(node, info);
					break;
					
				case 'WhileStatement':
					this.analyzeWhileStatement(node, info);
					break;

				case 'DoWhileStatement':
					this.analyzeDoWhileStatement(node, info);
					break;

				case 'SwitchStatement':
					this.analyzeSwitchStatement(node, info);
					break;

				case 'CaseClause':
					if (node.test) this.analyzeNode(node.test, info);
					break;
					
				case 'ForStatement':
					this.analyzeForStatement(node, info);
					break;
					
				case 'ReturnStatement':
					this.analyzeReturnStatement(node, info);
					break;
					
				case 'FunctionCall':
					this.analyzeFunctionCall(node, info);
					break;
					
				case 'BreakStatement':
					this.analyzeBreakStatement(node, info);
					break;
					
				case 'ContinueStatement':
					this.analyzeContinueStatement(node, info);
					break;

				case 'CastExpression':
					this.analyzeCastExpression(node, info);
					break;
				
				case 'BuiltinCall':
					/*
					An array the intrinsics STORE cannot stay an encoded constant, for
					the same reason one given to a pointer cannot: its contents stop
					being known from here on. The arguments are walked as well -- a
					subscript in either position is a write this pass has to see.
					*/
					if (STORING_INTRINSICS.includes(node.functionName)) {
						this.discardArrayWrittenByIntrinsic(node);
					}
					const builtins = info ? { ...info } : {};
					builtins.callNode = node;
					node.arguments.forEach(args => {
						this.analyzeNode(args, builtins);
					});
					break;
					
				case 'MemberExpression':
					// Don't further analyze them!!!
					this.analyzeNode(node.children[0], info);
					if (node.getAttribute('computed')) {
						this.analyzeNode(node.children[1], info);
					}
					// Otherwise it is NOT a valid variable!!
					return;
					break;
					
				default:
					// 递归分析子节点
					
					break;
			}
		} catch (err) {
			if (err instanceof RangeError) {
				console.log(`Exceeding maximum range of iteration: `, err);
			} else {
				throw err;
			}
		}

		if (node.declarators) {
			this.analyzeVariableDeclaration(node, info);
		}
		if (node.children) {
			this.analyzeStatementList(node, node.children, info,
				node.type === 'ExpressionStatement');
		}
		if (info && info.parentInfo) {
			for (const att of inheritances) {
				info.parentInfo[att] = info[att] || info.parentInfo[att];
			}
		}
    }

    // =============== 具体分析函数 ===============
	
	/**
	 * Analyse a list of child nodes.
	 *
	 * The list is snapshotted first: analysing a statement can REMOVE it (a
	 * folded `if`, a dead assignment) and `replaceNode` splices the array we
	 * are iterating. Iterating the live array then skips the statement that
	 * moved into the removed one's place -- which is how the `while (true)` in
	 * `main` of example7a went unanalysed, leaving the call graph empty and
	 * every other function looking unused.
	 *
	 * @param {ASTNode} owner
	 * @param {ASTNode[]} list
	 * @param {any} info
	 * @param {boolean} [disposeReturnAllButLast]
	 */
	analyzeStatementList(owner, list, info, disposeReturnAllButLast = false) {
		if (!list) return;
		const snapshot = [...list];
		const last = snapshot[snapshot.length - 1];
		for (const child of snapshot) {
			if (!child) continue;
			// Gone in the meantime (removed, or replaced by something else)
			if (!list.includes(child)) continue;
			this.analyzeNode(child, {
				parentInfo: info,
				disposeReturn: disposeReturnAllButLast && child !== last
			});
		}
	}

	// These functions are manually implemented as I have reached maximum conversation length of Deepseek:
	
	// ! Manually added scope entrance !
	analyzeCompoundStatement(node, info = null) {
		let enteredScope = false;
		if (node.scope && node.scope.getPath() !== this.currentScope.getPath()) {
			enteredScope = true;
			this.enterScope(node.scope);
		}
		if (node.statements) {
			this.analyzeStatementList(node, node.statements, info);
		}
		if (enteredScope) {
			this.exitScope();
		}
	}
	
	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {*} info 
	 * @deprecated
	 */
	analyzeExpressionStatement(node, info = null) {
		if (node.children) {
			node.children.forEach(child => this.analyzeNode(child, info));
		}
	}
	
	/**
	 * 
	 * @param {CastExpression} node 
	 * @param {*} info 
	 */
	analyzeCastExpression(node, info = null) {
		this.analyzeNode(node.expression, info);

		if (node.dataType && (node.dataType.isVolatile() || node.dataType.isPointerImpl()
			|| node.dataType.isShared?.() === true)) {
			this.markNodeAsWithSideEffects(node);
		}
	}

	// TODO: Value assignment might be a kind of writing !!!
	analyzeBinaryExpression(node, info = null) {
		//const scopePath = this.getCurrentScopePath();
		//const localConstants = this.localConstants.get(scopePath);
		this.analyzeNode(node.left, info);
		this.analyzeNode(node.right, info);

		const downgradeArray = subNode => {
			if (subNode.symbol && subNode.symbol.isArray()) {
				this.arrayState.downgrade(subNode.symbol.getAssemblySymbol());
			}
		};

		downgradeArray(node.left);
		downgradeArray(node.right);

		if (node.operator.includes('=') && node.operator !== '==' && node.operator !== '>=' && node.operator !== '<=' && node.operator !== '!=') {
			// Assignment
			if (node.left.type === 'Identifier') {
				this.addWriteForCurrentScope(node.left.name, 
					(info.isUnsure || !info.actualCalling) ? null : this.evaluateConstantExpression(node), 
					this.shouldRunEvaluation(node, info));
			} else {
				// Something special -- this component will have side effect
				// ! New attribute label !
				node.setAttribute('maybeHasSideEffects', true);
			}
		}
	}
	
	// Return whether value should be updated right away (the exception is in the pre-analysis of loop)
	// This is a manually-added function
	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {*} info 
	 * @param {SymbolEntry?} [symbol=null] 
	 * @returns {boolean?} `null` means 'do not make changes on variable states'.
	 */
	/**
	 * --------------------------------------------------------------------
	 * How much is known about an expression?
	 * --------------------------------------------------------------------
	 *
	 * Every place that decides "may I rely on what this expression does?"
	 * answers one of exactly three things:
	 *
	 *   EVAL_DEFINITE -- the value is known for sure, and recording it is safe.
	 *                    Constant folding, branch pruning, loop unrolling.
	 *
	 *   EVAL_TRACKED  -- the VALUE is not known, but the ACCESSES are: we know
	 *                    that a read/write happens and to which symbol. Good
	 *                    enough for usage counting and dead-store removal, NOT
	 *                    good enough to write a value into the constant table.
	 *
	 *   EVAL_UNKNOWN  -- nothing can be relied upon at all: the code may not
	 *                    even run (an unsure branch), or it runs an unknown
	 *                    number of times (a loop). Not even "this variable is
	 *                    written here" is trustworthy.
	 *
	 * `shouldRunEvaluation` below answers with one of these; the helpers
	 * `isDefinite` / `isTracked` are what callers should test with, so that the
	 * three states are never conflated with true/false.
	 */
	static EVAL_DEFINITE = 'definite';
	static EVAL_TRACKED = 'tracked';
	static EVAL_UNKNOWN = 'unknown';

	/**
	 * @param {any} state One of EVAL_DEFINITE / EVAL_TRACKED / EVAL_UNKNOWN
	 * @returns {boolean} Whether the value is known and may be recorded.
	 */
	isDefinite(state) {
		return state === Optimizer.EVAL_DEFINITE;
	}

	/**
	 * @param {any} state One of EVAL_DEFINITE / EVAL_TRACKED / EVAL_UNKNOWN
	 * @returns {boolean} Whether the accesses are known, even if the value is not.
	 */
	isTracked(state) {
		return state === Optimizer.EVAL_DEFINITE || state === Optimizer.EVAL_TRACKED;
	}

	/**
	 * Turn an evaluation state into the `doUpdate` argument of
	 * `addWrittenSymbol`: DEFINITE records the value, TRACKED records only that
	 * a write happens, UNKNOWN records nothing at all.
	 *
	 * @param {any} state
	 * @returns {boolean?}
	 */
	updateFlagFor(state) {
		if (state === Optimizer.EVAL_DEFINITE) return true;
		if (state === Optimizer.EVAL_TRACKED) return null;
		return false;
	}

	/**
	 * How much may be relied upon for `node`.
	 *
	 * @param {ASTNode} node
	 * @param {any} info The analysis context (loop / unsure / function state)
	 * @param {SymbolEntry?} symbol The symbol being touched, if any -- a symbol
	 *        declared *outside* the unsure region keeps its state even inside one
	 * @returns {string} EVAL_DEFINITE, EVAL_TRACKED or EVAL_UNKNOWN
	 */
	evaluationState(node, info = null, symbol = null) {
		const state = Optimizer;
		if (info) {
			/*
			Inside an "unsure" region (a branch we cannot decide): we know the
			code may run, so accesses to symbols declared OUTSIDE the region are
			still known -- but nothing has a definite value.
			*/
			if (info.isUnsure) {
				if (symbol && symbol.scope.isParent(info.atUnsure)) return state.EVAL_DEFINITE;
				return state.EVAL_UNKNOWN;
			}
			/*
			A function that is not actually called (or is called from somewhere
			we do not track): accesses inside it are known, values are not --
			unless the symbol lives outside that function.
			*/
			if (info.inFunction && !info.actualCalling) {
				if (symbol && symbol.scope.isParent(info.atFunction)) return state.EVAL_DEFINITE;
				return state.EVAL_UNKNOWN;	// i.e. uncertain calls
			}
			if (info.optimizingLoop) return state.EVAL_DEFINITE;	// High priority!
			/*
			Inside a loop: a symbol declared outside survives every iteration,
			so its accesses are known; on the first run we can even fold values,
			afterwards nothing is definite.
			*/
			if (info.isLoop) {
				/*
				A symbol declared outside the loop survives every iteration, so
				its ACCESSES are known -- but its VALUE is not, as soon as the
				loop writes to it: `i = i + 1` is not `i = 1`. Matching by name as
				well as by symbol, because a body moved here by inlining may
				still name the symbol it used to have.
				*/
				if (symbol && this.loopModifies(info, symbol)) {
					return info.firstLoopRun ? state.EVAL_TRACKED : state.EVAL_UNKNOWN;
				}
				if (symbol && symbol.scope.isParent(info.atLoop)) return state.EVAL_DEFINITE;
				if (info.firstLoopRun) return state.EVAL_TRACKED;	// Priority relevantly lower
				return state.EVAL_UNKNOWN;
			}
		}
		return state.EVAL_DEFINITE;
	}

	/**
	 * Whether this loop writes to `symbol`.
	 *
	 * @param {any} info the analysis context of the loop
	 * @param {import('./mindcSemantic.js').SymbolEntry} symbol
	 * @returns {boolean}
	 */
	loopModifies(info, symbol) {
		const modified = info?.modifiedVars;
		if (!modified || !symbol) return false;
		for (const entry of modified) {
			if (!entry || typeof entry !== 'object') continue;
			if (entry.symbol === symbol) return true;
			// Fall back on the name: an inlined body may carry a stale symbol
			if (entry.varName && symbol.name && entry.varName === symbol.name) return true;
		}
		return false;
	}

	/**
	 * Legacy boolean entry point, kept because it is used in many places:
	 * `true` means "the value can be trusted".
	 *
	 * @param {ASTNode} node
	 * @param {any} [info]
	 * @param {SymbolEntry?} [symbol]
	 * @returns {boolean}
	 */
	shouldRunEvaluation(node, info = null, symbol = null) {
		const state = this.evaluationState(node, info, symbol);
		/*
		`EVAL_TRACKED` used to come back as `null` from here, and several callers
		distinguish it from `false` (see `addWrittenSymbol`). Keep that: return
		the flag that says how much may be recorded.
		*/
		return this.updateFlagFor(state);
	}

	// Some unary expressions have side	effects of writing (++ and --):
	// ! Manually adjusted !
	analyzeUnaryExpression(node, info = null) {
		const curStat = this.shouldRunEvaluation(node, info);
		if ((node.operator === '++' || node.operator === '--')) {
			/*
			`a++` / `++a` reads `a` as well as writing it. When the RESULT of
			the update is used (`b = a++`), that read is observable: deleting
			the declaration because "nothing reads a" removed the only source
			of b's value and then crashed trying to delete the initializer.
			A discarded update (`a++;`) still only has to count as a write.
			*/
			if (!this.isDiscardedValue(node)) {
				this.analyzeNode(node.argument, info);
			}
			if (node.argument.type === 'Identifier') {
				const scopePath = this.currentScope.lookupScopeOf(node.argument.name).getPath();
				const localConstants = this.localConstants.get(scopePath);
				let newConstant = localConstants.get(node.argument.name);
				if (this.canHaveConstantEval(newConstant)) {
					// ! TODO: Only do this for: !
					if (node.operator === '++') newConstant++;
					if (node.operator === '--') newConstant--;
				}
				this.addWriteForCurrentScope(node.argument.name, 
					(info?.isUnsure || !info?.actualCalling) ? null : newConstant,
					curStat);
			}
		} else if (node.operator === '&') {
			if (node.argument.type === 'Identifier') {
				const scopePath = this.currentScope.lookupScopeOf(node.argument.name).getPath();
				const localConstants = this.localConstants.get(scopePath);
				if (curStat) {
					if (localConstants.has(node.argument.name)) {
						localConstants.delete(node.argument.name);
					}
					this.addWriteForCurrentScope(node.argument.name, null, curStat);
				}
				if (node.symbol && node.symbol.isArray()) {
					this.arrayState.downgrade(node.symbol.getAssemblySymbol());
				}
			} else {
				/*
				`&a[i]`: the address of an ELEMENT. The element itself is not
				read, but the object and the index are -- and the index is
				exactly what a slice (`int b[] = &a[i];`) packs into the handle
				later. Skipping it here deleted `int i = 1;` as unused, and the
				handle then carried a start offset of 0.
				*/
				this.analyzeNode(node.argument, info);
			}
		} else {
			// Using '*' toward a simple array will be considered fetching its first element, so this won't
			// result in downgrading.
			this.analyzeNode(node.argument, info);
		}
	}
	
	
	// (End)
	// ! Manually added scope entrance !
	// The condition for inlining has been adjusted.
    analyzeFunction(funcNode, info = null) {
        const funcName = funcNode.name;
		if (!(info && !info.actualCalling)) {
			this.visitedFunction.add(funcName);
		}
        //this.currentFunction = funcName;
		this.enterFunction(funcName);
        // 记录函数信息
		/**
		 * @type {functionInfoEntry}
		 */
		let myFunc;
        if (!this.functionInfo.has(funcName)) {
			myFunc = {
                calls: 0,
                hasSideEffects: false,
				isAddressed: false,
                isDefinition: funcNode.body !== null,
                isInline: funcNode.isInline || false,
				canInline: true,
                node: funcNode,
                scope: funcNode.scope,
				writtenVarsUnknown: true,
				writtenVars: []
            };
            this.functionInfo.set(funcName, myFunc);
        } else {
			myFunc = this.functionInfo.get(funcName);
			myFunc.isDefinition = true;
			myFunc.node = funcNode;
			myFunc.scope = funcNode.scope;
			myFunc.writtenVarsUnknown = true;
			myFunc.writtenVars = [];
		}
        
		let enteredScope = false;
		if (funcNode.scope && funcNode.scope.name !== this.currentScope.name) {
			enteredScope = true;
			this.enterScope(funcNode.scope);
		}
		
		const funcInfo = {
			inFunction: true,
			returnCount: new ReturnRegistry(),
			atFunction: funcNode.body.scope ?? funcNode.scope,
			parentInfo: info
		};
		
        // 分析函数体
		const analyzedBody = Boolean(funcNode.body && (!info.fromCallNodeAnalysis 
			|| !this.findRecursiveFunctions(this.functionCallGraph).has(funcNode.name)));
        if (analyzedBody) {
            this.analyzeNode(funcNode.body, funcInfo);
        }
		if (enteredScope) {
			this.exitScope();
		}
		
		// Consider whether this can be inlined
		
		if (analyzedBody) {
			if (!this.functionInfo.get(funcName).isAddressed) {
				/*
				Counting through `info.returnCount` MISSES the returns that sit
				inside a nested block (`if`, `while`): those are analysed with a
				child `info`, and the child's registry never merges back. A
				function whose only *counted* return is the one at the end then
				looks inlinable -- and inlining it drops the earlier exits,
				which is exactly what cannot be reproduced without a goto.

				So count them by looking at the body itself.
				*/
				const returns = [];
				const seenReturns = new Set();
				const collectReturns = node => {
					if (!node || typeof node !== 'object' || seenReturns.has(node)) return;
					seenReturns.add(node);
					if (node.type === 'ReturnStatement') { returns.push(node); return; }
					for (const key of Object.keys(node)) {
						if (key === 'parent') continue;	// back edge
						const child = node[key];
						if (Array.isArray(child)) child.forEach(collectReturns);
						else if (child && typeof child === 'object' && child.type) collectReturns(child);
					}
				};
				collectReturns(funcNode.body);
				if (returns.length > 1) {
					this.functionInfo.get(funcName).canInline = false;
				} else if (returns.length === 1) {
					const last = funcNode.body.statements[funcNode.body.statements.length - 1];
					this.functionInfo.get(funcName).canInline = returns[0] === last;
				} else {
					this.functionInfo.get(funcName).canInline = true;
				}
			}
			myFunc.writtenVarsUnknown = false;
		}
		
		this.exitFunction();
    }

	/**
	 * 
	 * @param {SymbolEntry} symbol 
	 */
	loadArrayForSymbol(symbol) {
		let arrPrototype = this.arrayState.defaultState;
		
		const extracted = symbol.extractType();
		// This might happen as those arrays are "no longer pointerImpl() but still have pointerTo" -- so we have to be ready.
		if (!extracted.pointerTo) {
			return;
		}
		if (extracted.isVolatile()) {
			return;
		}
		if ((!['basic', 'device', 'null'].includes(extracted.pointerTo.kind)) || extracted.pointerTo.isPointerImpl()) {
			this.arrayState.load(symbol.getAssemblySymbol(), {
				type: 'traditional',
				mutable: !symbol.isConst,
				implement: null
			});
			return;
		}

		if (this.optimizeConfig["doArrayOptimize"]) {
			if (symbol.isConst) {
				arrPrototype = this.optimizeConfig["constArrayOptimize"] ?? this.optimizeConfig["arrayOptimize"] ?? {
					type: 'encoded',
					mutable: false,
					implement: null
				};
			} else {
				arrPrototype = this.optimizeConfig["arrayOptimize"] ?? {
					type: 'embedded',
					mutable: true,
					implement: null
				};
			}
		} 
		this.arrayState.load(symbol.getAssemblySymbol(), arrPrototype);
	}

	/**
	 * 
	 * @param {VariableDeclarationNode} node 
	 * @param {*} info 
	 */
    analyzeVariableDeclaration(node, info = null) {
        // Must be in current scope, so it's correct
		if (this.shouldRunEvaluation(node, info) && !(info && info.optimizingLoop)) {
			// Copy to prevent deletion
			[...node.declarators].forEach(declarator => {
				this.replaceConstantAtPresent(declarator);
			});
			// This will delete useless declarators
		}
        node.declarators.forEach(declarator => {
            if (!declarator.name) return;
			/**
			 * @type {SymbolEntry}
			 */
			const symbol = this.currentScope.lookup(declarator.name);
			const scopePath = symbol ? symbol.scope.getPath() : this.getCurrentScopePath();
			const localConstants = this.localConstants.get(scopePath);
			const variableUses = this.variableUses.get(scopePath);
			
			const canOptimizeThis = !(symbol.isVolatile || symbol.isStatic || symbol.isPersistent || symbol.isExtern
				|| symbol.isRemoteTarget || symbol.isSharedStorage || symbol.isSharedPointer
				|| symbol.isNoInit);
            symbol.variableReferrer.rejecting = !canOptimizeThis;

            // 初始化使用统计
            variableUses.set(declarator.name, {
                reads: 0,
                writes: 0, // 初始化算作一次写入
				canOptimize: canOptimizeThis,	// False: already symbolized as no-optimize
                location: declarator.location,
                node: declarator
            });
            
            // 检查常量初始化
            if (declarator.initializer) {
                this.analyzeNode(declarator.initializer, info);
				/*
				An array initialised with constants: remember every element, so
				that a constant subscript can be folded later.
				*/
				this.discardArrayGivenToPointer(declarator, declarator.initializer);
				if (canOptimizeThis && this.isFoldableArray(symbol)
					&& declarator.initializer.type === 'InitializerList') {
					const elements = (declarator.initializer.children ?? []).map(
						item => this.evaluateConstantExpression(item));
					this.recordConstantArray(symbol, elements);
				}
                if (canOptimizeThis && this.shouldRunEvaluation(node, info, symbol)) {
					const constValue = this.evaluateConstantExpression(declarator.initializer);
					const storedValue = constValue === undefined
						? undefined : this.contentValueForType(constValue, symbol.myType());
					if (storedValue !== undefined) {
						localConstants.set(declarator.name, storedValue);
						const shouldEval = this.shouldRunEvaluation(node, info);	// For compatibility
						this.addWrittenSymbol(symbol, storedValue, shouldEval);
						// 标记符号为常量
						// symbol.markAsConstant(constValue);

						// Same reasoning: a simulation knowing the value is no
						// reason to delete the declaration.
						if (shouldEval && !(info && info.optimizingLoop)) {
							declarator.setAttribute('candidateRemoval', 1);
						}
						
					} else if (constValue === undefined
						&& declarator.initializer.type === 'Identifier'
						&& !declarator.initializer.name.startsWith('@')) {
						// Can't be builtin constant, or already optimized in the past component
						const relevantSymbol = this.currentScope.lookup(declarator.initializer.name);
						if (symbol.variableReferrer && relevantSymbol
							&& !this.contentConversionBetween(symbol.myType(), relevantSymbol.myType())
							&& !this.boolConversionBetween(symbol.myType(), relevantSymbol.myType())) {
							symbol.variableReferrer.linkTo(relevantSymbol.variableReferrer);
							symbol.variableReferrer.registerCandidate(declarator);
						}
					}
				}
                // Regardless of whether the assignment really occurs:
				/**
				 * @type {string?}
				 */
				let arrayRooted = null, arrayMutable = true;
				if (declarator.initializer.type === 'Identifier' || declarator.initializer.type === 'InitializerList') {
					if (declarator.initializer.symbol && declarator.initializer.symbol.isArray()) {
						arrayRooted = declarator.initializer.symbol.getAssemblySymbol();
					}
				}
				/**
				 * @type {TypeInfo?}
				 */
				const initType = declarator.initializer.dataType;
				if (symbol.isArray()) {
					/**
					 * @type {arrayStyle}
					 */
					let arrPrototype = {
						type: 'traditional',
						mutable: !symbol.isConst,
						implement: null
					};
					if (arrayRooted) {
						this.arrayState.assign(symbol.getAssemblySymbol(), arrayRooted);
					} else if ((initType && initType.annotations.getAttribute('hasArrayState'))) {
						arrPrototype = initType.annotations.getAttribute('arrayState');
						arrPrototype.mutable = arrPrototype.mutable || (!symbol.isConst);
					}
					
					if (!arrayRooted)
						this.arrayState.load(symbol.getAssemblySymbol(), arrPrototype);
					
				} else if (arrayRooted) {
					this.arrayState.downgrade(arrayRooted);
				}
            } else if (symbol.isArray()) {
				this.loadArrayForSymbol(symbol);
			}
        });
    }

	// Something might be to do here:
	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {Object} info
	 * @remark Notice: this also handles function pointers. 
	 */
    analyzeIdentifier(node, info = null) {
		if (node.name.length && node.name[0] === '@') {
			return;
		}
        /*
        A name the scope chain cannot resolve is not ours to complain about:
        semantic analysis reports undeclared identifiers, and by this point a
        block may already have been rewritten (an empty inlined function, a
        folded-away `if`), which can leave a reference whose scope is gone.
        Crashing here only produced an internal error with no message at all.
        */
        const owningScope = this.currentScope.lookupScopeOf(node.name);
        if (!owningScope) {
            return;
        }
        const scopePath = owningScope.getPath();
        const variableUses = this.variableUses.get(scopePath);
        
        // 记录变量读取
        const usage = variableUses.get(node.name);
        if (usage) {
            usage.reads++;
        }
        
        // 检查是否为函数调用
		// A function pointer
        const symbol = this.currentScope.lookup(node.name);
        if (symbol && symbol.kind === 'function') {
            // 函数调用统计在analyzeFunctionCall中处理
			// Debug:
			//console.log('identifier being called on function: node:');
			//console.log(node);
			symbol.isAddressed = true;	// Function doesn't need 'access-through-pointer'
			const funcInfo = this.functionInfo.get(node.name);
			this.recordFunctionCall(this.currentFunction.name ?? 'anonymous', node.name);
			if (funcInfo) {
				funcInfo.isAddressed = true;
				funcInfo.canInline = false;
			}
        }
    }

	/**
	 * `p = a` (or `int *p = a`): the array's address escapes into a pointer, so
	 * it can be written through `p[i]` with any subscript. Forget its contents.
	 *
	 * @param {ASTNode} left
	 * @param {ASTNode} right
	 * @returns {void}
	 */
	discardArrayGivenToPointer(left, right) {
		// Only when the destination is (or holds) a pointer
		const leftSymbol = this.baseSymbolOf(left);
		const leftType = leftSymbol?.myType?.() ?? left?.dataType ?? null;
		const leftIsPointer = !!leftType && (leftType.kind === 'pointer'
			|| (left.dataType && left.dataType.kind === 'pointer'));
		if (!leftIsPointer) return;
		const source = this.baseSymbolOf(right);
		/*
		`int *q = a;` decays the array to its address. A register layout has
		no address, so this is exactly the same fact as `&a` for the purpose
		of choosing a layout -- record it before the generator decides.
		*/
		if (source?.myType?.()?.kind === 'array') source.isAddressed = true;
		if (this.isFoldableArray(source)) this.invalidateConstantArray(source);
	}

	/**
	 * `a = mem;` where `a` is an unbound handle (`int a[];`): the array now
	 * answers to a second name, and every write through `a[i]` is a write to
	 * `mem` that this pass never sees. Its contents stop being known from here
	 * on -- the same reason an array handed to a pointer, or to a function,
	 * does. Without this a constant array would be turned into an encoded
	 * table (a value, not storage) while a handle to it was live, and every
	 * write through that handle would have nowhere to go.
	 *
	 * @param {ASTNode} left
	 * @param {ASTNode} right
	 * @returns {void}
	 */
	discardArrayBoundToHandle(left, right) {
		/*
		Two spellings of a handle cell: a declared handle variable and a
		handle MEMBER (`q.data = src;`). Both make `src` reachable under a
		second name, so a constant array must stop being folded into a table
		with no storage for writes through the handle to land in.
		*/
		const isHandleMember = left?.type === 'MemberExpression'
			&& left.memberInfo?.isHandleMember === true;
		const target = left?.type === 'Identifier'
			? this.currentScope.lookup(left.name) : null;
		if (target?.isUnboundHandle !== true && !isHandleMember) return;
		const source = this.baseSymbolOf(right);
		if (this.isFoldableArray(source)) this.invalidateConstantArray(source);
	}

	/**
	 * `vecalias(&a, b)` and `veccpy(a, b)`: the same forgetting as the two
	 * assignment forms, for the same reasons, reached through an intrinsic.
	 *
	 * `vecalias` hands `b` a second name, so every later `a[i] = ...` is a write
	 * to `b` -- the situation `discardArrayBoundToHandle` describes for
	 * `a = b;`. `veccpy` writes the elements itself, so the DESTINATION is the
	 * array whose contents stop being known; the source is only read and stays
	 * as it is.
	 *
	 * @param {ASTNode} node A `vecalias` / `veccpy` BuiltinCall
	 * @returns {void}
	 */
	discardArrayWrittenByIntrinsic(node) {
		/*
		Which side is the WRITTEN one differs between the two, and neither is the
		same side twice: `veccpy` writes the first argument, while `vecalias`
		writes the handle it is given and leaves the second array reachable under
		a new name -- which makes it writable all the same.
		*/
		const written = (node.functionName === 'veccpy') ? 0 : 1;
		const symbol = this.baseSymbolOf(node.arguments?.[written] ?? null);
		if (this.isFoldableArray(symbol)) this.invalidateConstantArray(symbol);
	}

	/**
	 * Apply the effect of an assignment on a constant array: update one element
	 * when both subscript and value are known, forget everything otherwise.
	 *
	 * @param {ASTNode} node An AssignmentExpression
	 * @param {any} info
	 * @returns {void}
	 */
	applyArrayWrite(node, info) {
		const left = node.left;
		if (!left || left.type !== 'MemberExpression') return;
		const owner = left.children?.[0] ?? left.object ?? null;
		const subscript = left.children?.[1] ?? left.property ?? null;
		if (!owner || owner.type !== 'Identifier' || !subscript) return;
		let symbol = this.currentScope.lookup(owner.name);
		/*
		`int al[] = mem;` is an ALIAS: a write through `al` is a write to
		`mem`. Follow the chain before touching the constant bookkeeping, or
		the target keeps its constant contents -- and may even be promoted to
		an encoded table -- while the real write lands in it at run time.
		*/
		while (symbol?.arrayAliasOf) symbol = symbol.arrayAliasOf;
		if (!symbol || !this.isFoldableArray(symbol)) return;
		if (!this.getConstantArray(symbol)) return;

		// `+=` and friends: evaluate the whole expression; `=`: just the value
		const plain = !node.operator || node.operator === '=';
		const value = this.evaluateConstantExpression(plain ? node.right : node);
		const index = this.evaluateConstantExpression(subscript);
		const definite = this.isDefinite(this.evaluationState(node, info, symbol));
		if (definite && value !== undefined && typeof index === 'number' && Number.isInteger(index)) {
			const elements = this.getConstantArray(symbol);
			if (elements && index >= 0 && index < elements.length) {
				this.writeConstantArrayElement(symbol, index, value);
				/*
				The element is known now, but a real `write` instruction is still
				emitted for it. Remember that, so the array is not later turned
				into an immutable constant -- that would leave the write with
				nowhere to go.
				*/
				symbol.arrayHasRuntimeWrite = true;
				return;
			}
		}
		// Unknown subscript, unknown value, or an unsure write
		this.invalidateConstantArray(symbol);
		/*
		The value is unknown, but the write is real: keep the array out of the
		"nothing writes to it, so store it as a constant" promotion too. (The
		definite branch above already does this.)
		*/
		symbol.arrayHasRuntimeWrite = true;
	}

	// !! This has manual changes !!
    analyzeAssignmentExpression(node, info = null) {
		/*
		Two ways an array stops being ours alone. Handed to a POINTER, it can
		be written through `p[anything]`. Bound to an UNBOUND HANDLE, every
		`a[i] = x` is a write to it under another name. Either way its contents
		are unknown from here on.
		*/
		this.discardArrayGivenToPointer(node.left, node.right);
		this.discardArrayBoundToHandle(node.left, node.right);

		/*
		Writing into an array. When BOTH the subscript and the value are known
		at compile time the element is simply updated -- that is what makes
		`a[2] = 7; print(a[2]);` fold. Anything else (an unknown subscript, an
		unknown value, or a write we are not sure even happens) throws the known
		contents away.
		*/
		this.applyArrayWrite(node, info);

		/*
		A member/array-element write changes the value of the aggregate's base
		variable without assigning to that identifier directly. That has to
		break any "this variable is just an alias of another one" link (for
		example the temporary alias an inlined function creates for a struct
		parameter or a `struct T r = p;` copy). Otherwise a later read of the
		modified value -- such as `return p;` after `p.x = 5;` -- is replaced
		by the caller's unchanged variable.
		*/
		if (node.left && node.left.type === 'MemberExpression') {
			let base = node.left;
			while (base && base.type === 'MemberExpression') {
				base = base.object ?? base.children?.[0] ?? null;
			}
			if (base && base.type === 'Identifier') {
				const baseSymbol = this.currentScope.lookup(base.name) ?? base.symbol;
				baseSymbol?.variableReferrer?.modify();
			}
		}

        // 分析右值
        this.analyzeNode(node.right, info);
		
		// 分析左值
		// If there's no side effect, still consider optimizing.
		// Logic manually adjusted !
        if (node.left.type === 'Identifier') {
			/*
			A generated assignment (an inlined return temporary, say) can name
			a symbol that is not a source-level variable. There is no scope to
			look its value up in; record the write and leave it at that.
			*/
			const leftScope = this.currentScope.lookupScopeOf(node.left.name);
			/*
			A store to an inlining temporary whose scope is no longer on the
			path (the loop that owned it was optimized away) cannot be read:
			the generated name is not a source variable, so nothing else can
			name it. Drop the dead store, keeping the right side when it does
			something.
			*/
			if (!leftScope && node.left.name.includes(':')) {
				this.replaceNode(node, this.hasFoldSideEffects(node.right)
					? node.right : null);
				return;
			}
			if (this.hasSideEffects(node.right) || !leftScope) {
				this.addWriteForCurrentScope(node.left.name);
			} else {
				const symbol = this.currentScope.lookup(node.left.name);
				const scopePath = leftScope.getPath();
				const localConstants = this.localConstants.get(scopePath);
				const variableUses = this.variableUses.get(scopePath);
				const usage = variableUses?.get(node.left.name);
				/*
				Fold the assignment when the variable may be tracked -- or when
				we are SIMULATING a loop. There the constants were planted by
				`simulateLoop` on purpose, and these writes are exactly what
				computes the final values the loop is then replaced by.

				`canOptimize` is false for anything written inside a loop body
				(`evaluationState` returns TRACKED there, so that `i = i + 1` is
				not folded into `i = 1`). That is right for ordinary analysis but
				must not stop the simulation, which runs in a `optimizingLoop`
				context where every value really is known.
				*/
				/*
				A write in an unsure region is not definite: the branch may
				not run, and the value it computes comes from a state we do
				not trust. Never fold it; the fallback below still records
				the write and drops the stale constant.
				*/
				const unsureWrite = !!(info && info.isUnsure);
				let foldedWrite = false;
				if (usage && !unsureWrite && (usage.canOptimize || (info && info.optimizingLoop))) {
					// ! Manually modified (now constant expression also consider '+=') !
					let constValue = undefined;
					if (node.operator && node.operator !== '=') {
						constValue = this.evaluateConstantExpression(node);	// left might be unavailable!
					} else {
						constValue = this.evaluateConstantExpression(node.right);
					}
					if (constValue !== undefined) {
						//localConstants.set(node.left.name, constValue);
						const symbol = this.currentScope.lookup(node.left.name);
						if (symbol && this.shouldRunEvaluation(node, info, symbol)) {	// Not considering symbol currently!
							// symbol.markAsConstant(constValue);
							this.addWrittenSymbol(symbol, constValue, true);
							foldedWrite = true;
							/*
							The write folded, so the assignment looks redundant
							-- but NOT while we are SIMULATING a loop. There the
							constants describe one imagined iteration, while the
							statement has to survive for the real loop (which is
							only replaced when it can be fully optimized).
							Dropping `i = i + 1` here is what left a loop that
							never advanced.
							*/
							if (this.shouldRunEvaluation(node, info)
								&& !(info && info.optimizingLoop))
								node.setAttribute('candidateRemoval', 1);
						}
						
					} else if (node.operator === '=' &&
						this.shouldRunEvaluation(node, info, symbol) && node.right.type === 'Identifier' && !node.right.name.startsWith('@')) {
						const relevantSymbol = this.currentScope.lookup(node.right.name);
						if (relevantSymbol
							&& !this.boolConversionBetween(symbol.myType(), relevantSymbol.myType())) {
							symbol.variableReferrer.linkTo(relevantSymbol.variableReferrer);
							symbol.variableReferrer.registerCandidate(node);
						}
					}
					/*
					While SIMULATING, the value really is known even though
					`actualCalling` is not set on the simulation context. Passing
					`null` here used to erase the value that was just recorded,
					which is what stopped `sum = sum + i` from folding.
					*/
					const writeValue = (info && info.optimizingLoop)
						? constValue
						: (((info && info.isUnsure) || !(info && info.actualCalling)) ? null : constValue);
					// Manually added
					this.addWriteForCurrentScope(node.left.name, 
						writeValue, 
						this.shouldRunEvaluation(node, info));
				}
				/*
				When the write could NOT be folded at all (inside a loop, or in a
				branch we cannot decide) nothing above recorded it -- so an alias
				established earlier, `int t = b;`, would survive a later write to
				`b` and make `a = t` compile into `a = b`. Record the write
				anyway; its VALUE stays unknown, only the access is known.

				But a write that DID fold already recorded its value: running
				the pessimistic branch afterwards would erase it again.
				*/
				if (!foldedWrite && (unsureWrite || !(usage && usage.canOptimize))) {
					const written = this.currentScope.lookup(node.left.name);
					if (written) {
						this.addWrittenSymbol(written, null,
							this.evaluationState(node, info, written));
					}
				}
				
				if (symbol && symbol.isArray()) {
					if (node.right.symbol && node.right.symbol.isArray()) {
						this.arrayState.assign(symbol.getAssemblySymbol(), node.right.symbol.getAssemblySymbol());
					} else {
						this.arrayState.downgrade(symbol.getAssemblySymbol());
					}
				}
			}
		} else {
			this.analyzeNode(node.left, info);
			// If the right side is array
			if (node.right.symbol && node.right.symbol.isArray()) {
				this.arrayState.downgrade(node.right.symbol.getAssemblySymbol());
			}
		}
		if (node.right.type === 'Identifier' && node.right.symbol && node.right.symbol.kind === 'function') {
			this.recordFunctionCall(this.currentFunction, node.right.name);
		}
    }

	/**
	 * Functions that must be kept even when no call to them is visible: the
	 * stack helpers reach them through `#pragma stackcheck(fn)` /
	 * `#pragma stackunderflow(fn)`, and the remote check through
	 * `#pragma checkRemote(fn)`. None of those is a call the optimizer can see.
	 *
	 * @returns {Set<string>}
	 */
	protectedHandlerNames() {
		const config = this.optimizeConfig ?? {};
		const names = new Set();
		['stackCheck', 'stackUnderflow', 'checkRemote'].forEach(key => {
			const value = config[key];
			if (typeof value === 'string' && value.length > 0) names.add(value);
		});
		return names;
	}

	/**
	 * Every function this program can actually reach.
	 *
	 * The call graph only contains edges from bodies the scope analysis walked
	 * -- main and what is reached from it -- plus the functions whose address
	 * was taken or that a pragma names as a handler. Following the graph from
	 * those roots gives the whole live set; anything else is dead, including
	 * an uncalled `inline` helper from a header.
	 *
	 * @returns {Set<string>}
	 */
	liveFunctionNames() {
		const live = new Set();
		/**
		 * @param {string?} name
		 */
		const mark = name => {
			if (!name || live.has(name)) return;
			live.add(name);
			(this.functionCallGraph.get(name) ?? []).forEach(mark);
		};
		mark('main');
		this.functionInfo?.forEach((info, name) => {
			if (info.isAddressed) mark(name);
		});
		(this.protectedHandlerNames?.() ?? []).forEach(mark);
		return live;
	}

	/**
	 * The name of the function a scope belongs to, or null at file scope.
	 *
	 * A function's body and its nested blocks are scopes of their own, and
	 * `walkScope` walks them independently of the FunctionDeclaration node.
	 * Climbing to the nearest FunctionDeclaration is what lets an analysis
	 * skip the whole subtree of a function the program cannot reach.
	 *
	 * @param {any} scope
	 * @returns {string?}
	 */
	functionOfScope(scope) {
		for (let current = scope; current; current = current.parent) {
			if (current.astNode?.type === 'FunctionDeclaration') {
				return current.astNode.name ?? null;
			}
		}
		return null;
	}

	recordFunctionCall(callerName, funcName) {
		if (!this.functionCallGraph.has(callerName)) {
			this.functionCallGraph.set(callerName, new Set());
		}
		this.functionCallGraph.get(callerName).add(funcName);
	}

    analyzeFunctionCall(node, info = null) {
		const shouldRun = this.shouldRunEvaluation(node, info);
		const valid = shouldRun || (info && (info.firstLoopRun || info.isUnsure || info.inFunction));

		/**
		 * @type {string?[]}
		*/
		let arrCallMapper = [];
		let arrCallFail = false;

		/*
		An array handed to a function may be written there. So may a GLOBAL one:
		the callee can name it directly without it appearing in the argument
		list. Since we do not analyse what a call does to globals, every global
		array becomes unknown at every call site; locals are only affected when
		they are actually passed.
		*/
		(node.arguments ?? []).forEach(argument => {
			const argumentSymbol = this.baseSymbolOf(argument);
			if (this.isFoldableArray(argumentSymbol)) this.invalidateConstantArray(argumentSymbol);
		});
		if (this.constantArrays && this.constantArrays.size > 0) {
			const visit = scope => {
				if (!scope) return;
				(scope.getAllSymbols?.() ?? []).forEach(symbol => {
					if (symbol.isGlobal && this.isFoldableArray(symbol)) this.invalidateConstantArray(symbol);
				});
				scope.children?.forEach(visit);
			};
			visit(this.globalScope);
		}

        if (node.callee.type === 'Identifier') {
            const funcName = node.callee.name;
            
            // 更新函数调用计数
			/**
			 * @type {functionInfoEntry?}
			 */
			let funinfo;
			if (this.functionInfo.has(funcName)) {
				funinfo = this.functionInfo.get(funcName);
				if (funinfo) {
					if (valid) {
						funinfo.calls++;	// The number of call sites
					}
					//if (shouldRun) {
					
					//}
				}
			} else {
				// When function call is being analyzed, it is possible that the function body hasn't undergone
				// optimizer's analysis!
				let foundNode = null;
				this.ast.functions.forEach(func => {
					if (func.name === funcName) {
						foundNode = func;
					}
				});
				/*
				`foundNode` is null when the name is not one of this program's
				functions -- a builtin that the parser left as a plain call, or
				a function that has already been taken out of the AST.
				Registering `scope: foundNode.scope` then threw much later, in a
				completely unrelated place. Keep the entry (so the call is
				counted) but make it plainly unusable.
				*/
				this.functionInfo.set(funcName, {
					calls: valid ? 1 : 0,
					hasSideEffects: false,
					isAddressed: false,
					isDefinition: false,
					canInline: false,
					writtenVarsUnknown: true,
					writtenVars: [],
					node: foundNode,
					scope: foundNode ? foundNode.scope : null
				});	// Other information given as undefined
				funinfo = this.functionInfo.get(funcName);
			}
			// 记录调用关系
			if (this.currentScope && this.currentScope.astNode) {
				const callerName = this.currentFunction || 'anonymous';
				this.recordFunctionCall(callerName, funcName);
			}

			// [TODO: Consider recursive functions ...?]
			if (funinfo.node) {
				this.analyzeNode(funinfo.node, {
					actualCalling: Boolean(info.actualCalling && (shouldRun || info.optimizingLoop)),
					fromCallNodeAnalysis: true,
					parentInfo: info
				});
			}

			const funcSymbol = this.currentScope.lookup(funcName);
			const parameters = funcSymbol?.type?.parameters ?? null;
			(parameters ?? []).forEach(param => {
				const resolvedType = this.semantic.getTypeInfo(param.type);
				const resolvedSymbol = funinfo.scope?.lookupCurrent(param.name);
				if (resolvedType.kind === 'array') {
					arrCallMapper.push(resolvedSymbol.getAssemblySymbol());
				} else {
					arrCallMapper.push(null);
				}
			});
			
        } else {
			arrCallFail = true;
		}

		for (let i = 0; i < node.arguments.length; i++) {
			this.analyzeNode(node.arguments[i], info);
			if (node.arguments[i].symbol) {
				const assemblyName = node.arguments[i].symbol.getAssemblySymbol();
				if (arrCallFail) {
					this.arrayState.downgrade(assemblyName);
				} else if (arrCallMapper.length > i && arrCallMapper[i]) {
					this.arrayState.assign(assemblyName, arrCallMapper[i]);
				}
			}
		}
    }
	// ! Manually updated !
	analyzeIfStatement(node, info = null) {
		/*
		A `?:` whose test is a compile-time constant becomes the branch that is
		actually taken -- the BRANCH EXPRESSION, not its value, so anything the
		chosen branch does is kept. (`int y = 1 ? (x = 5) : 7;` must still
		assign x.) The test itself must be free of effects for this to be safe.
		*/
		if (node.type === 'ConditionalExpression' && node.test) {
			const testTruth = this.truthinessOfConstant(
				this.evaluateConstantExpression(node.test));
			if (testTruth !== null && this.isSafeConstantReplacement(node.test)) {
				const chosen = testTruth ? node.consequent : node.alternate;
				if (chosen) {
					this.replaceNode(node, chosen);
					this.modified = true;
					this.analyzeNode(chosen, info);
					return;
				}
			}
		}
		// 分析条件表达式
		let conditionValue;
		if (node.test) {
			this.analyzeNode(node.test, info);
			
			// 检查条件是否为常量
			conditionValue = this.evaluateConstantExpression(node.test);
			
			// 记录条件信息用于优化
			if (this.shouldRunEvaluation(node, info)) {
				if (conditionValue !== undefined) {
					/*
					Only a condition whose evaluation has nothing to lose may be
					used to delete a branch: `if ((x = 5)) ...` must keep the
					assignment.
					*/
					if (this.isSafeConstantReplacement(node.test)) {
						node.setAttribute('constantCondition', conditionValue);
					}
					if (!(info && info.optimizingLoop)) {
						if (conditionValue) {
							// 条件总是为真，可以标记then分支总是执行
							this.addWarning(`Condition always true in if statement`, node.test.location);
						} else {
							// 条件总是为假，可以标记else分支总是执行（如果有）
							this.addWarning(`Condition always false in if statement`, node.test.location);
						}
					}			
					
				}
			}
			
			
			// 检查条件是否有副作用
			if (this.hasSideEffects(node.test) || this.hasFoldSideEffects(node.test)
				|| this.controlExpressionHasCall(node.test)) {
				node.setAttribute('conditionHasSideEffects', true);
			}
		}
		if (conditionValue != undefined && conditionValue != null && this.shouldRunEvaluation(node, info)) {
			if (!conditionValue) {
				if (node.alternate) this.analyzeNode(node.alternate, info);
			} else {
				if (node.consequent) this.analyzeNode(node.consequent, info);
			}
		} else {
			// 分析then分支
			const hasNoCondit = conditionValue == null || conditionValue == undefined;
			/*
			An enclosing unsure region stays unsure. A condition that
			happens to evaluate (from a stale/loop-written value) must not
			turn one branch into a definite execution: that is how
			`switch (i) { case 1: if (i == 1) i = i + 1; }` inside a loop
			was folded to `i = 1`.
			*/
			const parentUnsure = !!(info && info.isUnsure);
			const ifInfo = {
				isUnsure: parentUnsure || ((hasNoCondit) && !(info && info.firstLoopRun)),
				hasNoCondit: hasNoCondit,
				parentInfo: info
			};
			if (node.consequent) {
				this.analyzeNode(node.consequent, {
					...ifInfo,
					atUnsure: node.consequent.scope ?? node.scope
				});
				
				// 检查then分支是否有副作用
				if (this.hasSideEffects(node.consequent)) {
					node.setAttribute('consequentHasSideEffects', true);
				}
			}
			
			// 分析else分支
			if (node.alternate) {
				this.analyzeNode(node.alternate, {
					...ifInfo,
					atUnsure: node.alternate.scope ?? node.scope
				});
				
				// 检查else分支是否有副作用
				if (this.hasSideEffects(node.alternate)) {
					node.setAttribute('alternateHasSideEffects', true);
				}
			}
		}
	}
	
	analyzeWhileStatement(node, info = null) {
		const loopInfo = {
			isLoop: true,
			firstLoopRun: true,
			parentLoop: node,
			hasBreak: false,
			hasContinue: false,
			parentInfo: info
		};
		const testInfo = {
			isLoop: true,
			firstLoopRun: true,
			parentLoop: node,
			cannotCascade: true,
			parentInfo: info
		};
		node.setAttribute('hasSideEffects', false);
		// 分析条件表达式
		if (node.test) {
			this.analyzeNode(node.test, testInfo);
			
			// 检查条件是否为常量
			const conditionValue = this.evaluateConstantExpression(node.test);
			
			// 记录条件信息用于优化
			if (conditionValue !== undefined && this.isSafeConstantReplacement(node.test)) {
				//node.setAttribute('constantCondition', conditionValue);
				
				if (conditionValue == 0) {
					// 条件总是为假，循环永远不会执行
					node.setAttribute('neverExecuted', true);
					this.addWarning(`Loop never executed (while(false))`, node.test.location);
				}
			}
			
			// 检查条件是否有副作用
			if (this.hasSideEffects(node.test) || this.hasFoldSideEffects(node.test)) {
				node.setAttribute('conditionHasSideEffects', true);
			}
		}

		// 尝试分析while循环是否可以优化
		if (!(info && info.optimizingLoop)) {
			/*
			The loop variable's value has to be captured BEFORE the body is
			analysed. A `switch` body is analysed as unsure, which drops the
			constants it writes (`i`) -- so `simulateLoop` would otherwise
			start from `undefined` and never model a single round. Values of
			the OTHER variables the loop writes are captured for the same
			reason: a simulation can only fold `n = n + 1` if it knows what
			`n` was before the loop.
			*/
			let loopInitConstants = null;
			// 分析循环体
			if (node.body) {
				// 进入循环体作用域
				node.setAttribute('bodyHasSideEffects', node.getAttribute('confirmedSideEffects') || this.hasSideEffects(node.body));
				
				// 如果循环永远不会执行，不需要分析循环体 (But what if the side effect is necessary?)
				if (node.getAttribute('neverExecuted')) {
					return;
				}

				const modifieds = (info ? info.modifiedVars : null) ?? this.collectModifiedVariablesInLoop(node);
				let weird = false;
				if (modifieds.has("unrecognized")) {
					weird = true;
					modifieds.delete("unrecognized");
				}
				/*
				Snapshot the constants the loop may overwrite, before the body
				analysis can drop them (see above). Only loop-written variables
				are kept: those are the ones the simulation is going to model,
				so no unrelated constant is resurrected.

				The variables do not all live in one scope: `for (int i = ...)`
				puts `i` in the synthesized `forinit` scope while an accumulator
				declared before the loop stays in the enclosing block. Store the
				snapshot per scope, and seed each scope's table separately.
				*/
				if (!weird) {
					const byScope = new Map();
					for (const entry of modifieds) {
						if (!entry || typeof entry !== 'object' || !entry.varName) continue;
						const symbol = entry.symbol ?? this.currentScope.lookup(entry.varName);
						const scope = symbol?.scope
							?? this.currentScope.lookupScopeOf(entry.varName)
							?? entry.scope;
						const path = scope?.getPath?.();
						if (!path) continue;
						const initial = this.localConstants.get(path);
						if (!initial || !initial.has(entry.varName)) continue;
						if (!byScope.has(path)) byScope.set(path, new Map());
						byScope.get(path).set(entry.varName, initial.get(entry.varName));
					}
					if (byScope.size > 0) loopInitConstants = byScope;
				}
				// 分析循环体
				this.analyzeNode(node.body, {
					...loopInfo,
					atLoop: weird ? null : (node.body.scope ?? node.scope),
					strangeLoop: node.getAttribute('hasUnknownSideEffects') || weird,
					modifiedVars: modifieds
				});
				// 检查循环体是否有副作用
				
				
				// 记录是否有break/continue
				if (loopInfo.hasBreak) {
					node.setAttribute('hasBreak', true);
					node.setAttribute('infiniteLoop', false);
				}
				if (loopInfo.hasContinue) {
					node.setAttribute('hasContinue', true);
				}
			}

			let optimized = false;
			if ((!node.getAttribute('bodyHasSideEffects')) && (!node.getAttribute('conditionHasSideEffects'))
				&& (!node.getAttribute('infiniteLoop'))) {
				if (!info || !info.isLoop) {
					/*
					An "endless" loop is worth a try too: `while (true) { ...;
					if (done) break; }` does end, it just does not say where. The
					simulation finds the `break`. Nothing observable happens here
					(the body was checked to be free of side effects), so a loop
					that never reaches its `break` may simply be dropped.
					*/
					const optimizeInfo = {
						...(info ?? {}),
						loopInitConstants: loopInitConstants
					};
					const tried = this.analyzeWhileLoopForOptimization(node, optimizeInfo)
						|| this.analyzeEndlessLoopForOptimization(node, optimizeInfo);
					if (tried) {
						if ((!info || !info.optimizingLoop) && this.optimizeDeterministicWhileLoop(node)) {
							this.modified = true;
							optimized = true;
						}
					}
				}
			}
			if (!optimized && !(info && info.isLoop)) {	// If not fully optimized, then there's something that we don't know
				this.markLoopAsPotentiallyWithSideEffects(node);
			}
			
			if (node.getAttribute('infiniteLoop')) {
				this.addWarning(`Infinite loop detected (while(true))`, node.test.location);
			}
		} else {
			if (!node.getAttribute('iteration')) {
				this.analyzeWhileLoopForOptimization(node, {
					...info,
					noRunning: true
				});
			}
			const prefetch = node.getAttribute('iteration');
			if (prefetch) {
				this.simulateLoop(node, prefetch.varName, prefetch.varInit, prefetch.condition, prefetch.update, Infinity, info);
			} else {
				this.markLoopAsPotentiallyWithSideEffects(node);
			}
		}
	}
	

	/**
	 * `switch (disc) { ... }`
	 *
	 * The body is a block; analyze it so its writes invalidate outer constants.
	 * `break` belongs to the switch, so it must not throw a loop
	 * `BreakException` even when the switch is inside a simulated loop; loops
	 * containing a switch are kept conservative (see `containsSwitch`).
	 *
	 * @param {ASTNode} node
	 * @param {*} info
	 */
	analyzeSwitchStatement(node, info = null) {
		if (node.discriminant) this.analyzeNode(node.discriminant, info);
		/*
		A constant discriminant means only one path can run. Replace the switch
		with that path before the conservative whole-body analysis; the loop
		optimizers then see straight-line code and `containsSwitch` no longer
		has anything to disable.
		*/
		if (this.foldConstantSwitch(node, info)) return;
		/*
		Inside a loop simulation the AST must not be rewritten per round; if
		the discriminant is known in this round, analyse only the taken path.
		*/
		if (info && info.optimizingLoop && this.simulateSwitch(node, info)) return;
		if (node.body) {
			/*
			A switch is a set of mutually-exclusive branches that the linear
			constant pass cannot order: which case runs depends on the
			discriminant at run time. `isUnsure` is the same treatment `if`
			gives an unknown condition -- writes inside become UNKNOWN instead
			of "the last one wins", so a `print(r)` after the switch is not
			folded to whichever case happened to be analysed last.
			*/
			this.analyzeNode(node.body, {
				...(info ?? {}),
				isLoop: false,
				optimizingLoop: false,
				isUnsure: true,
				hasNoCondit: true,
				parentInfo: info
			});
		}
	}

	/**
	 * Replace a switch whose discriminant is a known constant with the path it
	 * actually takes. Kept deliberately narrow:
	 *
	 *  - a declaration at the switch's FLAT level keeps the switch (the jump
	 *    would skip its initializer and dropping it could lose storage);
	 *  - a `break` that belongs to this switch must be a top-level statement
	 *    (a conditional break cannot be removed without a goto);
	 *  - nested loops/switches are kept whole; their breaks are their own.
	 *
	 * @param {ASTNode} node
	 * @param {*} info
	 * @returns {boolean} Whether the switch was replaced.
	 */
	foldConstantSwitch(node, info) {
		if (info && info.optimizingLoop) return false;
		let disc = this.evaluateConstantExpression(node.discriminant);
		if (typeof disc === 'boolean') disc = disc ? 1 : 0;
		if (typeof disc !== 'number' || !Number.isFinite(disc)) return false;
		if (this.hasSideEffects(node.discriminant)) return false;
		const body = node.body;
		if (!body || !Array.isArray(body.statements)) return false;
		const statements = body.statements;
		/*
		A declaration's `type` is a TypeSpecifier OBJECT, not the string
		'VariableDeclaration' (the visitor translates it). Treat any non-string
		type in a statement list as a declaration.
		*/
		const isDeclaration = s => s.type === 'VariableDeclaration'
			|| (s.type && typeof s.type === 'object');
		if (statements.some(isDeclaration)) return false;

		let taken = -1;
		let fallback = -1;
		for (let i = 0; i < statements.length; i++) {
			const s = statements[i];
			if (s.type !== 'CaseClause') continue;
			if (!s.test) { fallback = i; continue; }
			if (taken < 0 && s.getAttribute('caseValue') === disc) taken = i;
		}
		if (taken < 0) taken = fallback;
		if (taken < 0) {
			/* Nothing matches and there is no default: the switch does nothing. */
			this.replaceNode(node, null);
			return true;
		}

		const takenStatements = [];
		for (let i = taken + 1; i < statements.length; i++) {
			const s = statements[i];
			if (s.type === 'CaseClause') continue;
			if (s.type === 'BreakStatement') break;
			if (this.containsSwitchOwnedBreak(s)) return false;
			takenStatements.push(s);
		}
		if (takenStatements.length === 0) {
			this.replaceNode(node, null);
			return true;
		}

		const replacement = ASTBuilder.compoundStatement();
		replacement.location = node.location;
		/* Keep the switch body's scope: the moved statements point at it. */
		replacement.scope = body.scope ?? node.scope;
		for (const s of takenStatements) {
			s.parent = replacement;
			replacement.statements.push(s);
		}
		this.replaceNode(node, replacement);
		this.analyzeNode(replacement, info);
		return true;
	}

	/**
	 * Whether a statement contains a `break` that would belong to a switch
	 * being removed. Breaks inside a nested loop or switch belong to those,
	 * so the walk stops there.
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	containsSwitchOwnedBreak(node) {
		let found = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || found) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'WhileStatement' || n.type === 'ForStatement'
				|| n.type === 'DoWhileStatement' || n.type === 'SwitchStatement') {
				return;
			}
			if (n.type === 'BreakStatement') { found = true; return; }
			for (const key of ['children', 'statements', 'body', 'consequent',
				'alternate', 'test', 'update', 'init', 'expression', 'argument',
				'left', 'right']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * Non-mutating switch simulation for the loop optimizer: when the
	 * discriminant is known in the current simulation round, analyse only the
	 * path it takes (fallthrough up to a top-level break).
	 *
	 * Only a simple body is handled (`canSimulateSwitch`). Anything else
	 * falls back to the conservative `isUnsure` analysis, which normally
	 * leaves the loop alone.
	 *
	 * @param {ASTNode} node
	 * @param {*} info
	 * @returns {boolean} Whether the switch was simulated.
	 */
	simulateSwitch(node, info) {
		if (!this.canSimulateSwitch(node)) return false;
		let disc = this.evaluateConstantExpression(node.discriminant);
		if (typeof disc === 'boolean') disc = disc ? 1 : 0;
		if (typeof disc !== 'number' || !Number.isFinite(disc)) return false;
		const statements = node.body?.statements ?? [];
		let taken = -1;
		let fallback = -1;
		for (let i = 0; i < statements.length; i++) {
			const s = statements[i];
			if (s.type !== 'CaseClause') continue;
			if (!s.test) { fallback = i; continue; }
			if (taken < 0 && s.getAttribute('caseValue') === disc) taken = i;
		}
		if (taken < 0) taken = fallback;
		if (taken < 0) return true;  // no case and no default: nothing runs
		for (let i = taken + 1; i < statements.length; i++) {
			const s = statements[i];
			if (s.type === 'CaseClause') continue;
			if (s.type === 'BreakStatement') break;
			this.analyzeNode(s, info);
		}
		return true;
	}

	/**
	 * Whether a switch body is simple enough to simulate per round: no
	 * declaration at the flat level, and no nested loop/switch or `break`
	 * inside a statement. A top-level `break` is fine (it ends the path).
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	canSimulateSwitch(node) {
		const statements = node.body?.statements ?? [];
		const isDeclaration = s => s.type === 'VariableDeclaration'
			|| (s.type && typeof s.type === 'object');
		if (statements.some(isDeclaration)) return false;
		for (const s of statements) {
			if (s.type === 'CaseClause' || s.type === 'BreakStatement') continue;
			if (this.containsNestedControlOrBreak(s)) return false;
		}
		return true;
	}

	/**
	 * Whether a statement contains a nested loop/switch, a `break`, a
	 * `continue` or a `return`. The switch simulator only handles
	 * straight-line case bodies: the other control transfers belong to the
	 * loop or function and would leave the simulation (and its scope stack)
	 * mid-round.
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	containsNestedControlOrBreak(node) {
		let found = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || found) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'BreakStatement' || n.type === 'ContinueStatement'
				|| n.type === 'ReturnStatement'
				|| n.type === 'WhileStatement' || n.type === 'ForStatement'
				|| n.type === 'DoWhileStatement' || n.type === 'SwitchStatement') {
				found = true;
				return;
			}
			for (const key of ['children', 'statements', 'body', 'consequent',
				'alternate', 'test', 'update', 'init', 'expression', 'argument',
				'left', 'right']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * Whether a loop body contains a switch the simulator cannot handle. Those
	 * keep the loop out of the deterministic optimizations; simulatable ones
	 * no longer do.
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	containsUnsafeSwitch(node) {
		let unsafe = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || unsafe) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'SwitchStatement' && !this.canSimulateSwitch(n)) {
				unsafe = true;
				return;
			}
			for (const key of ['children', 'statements', 'body', 'consequent',
				'alternate', 'test', 'update', 'init', 'expression', 'argument',
				'left', 'right', 'discriminant']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return unsafe;
	}

	/**
	 * `do body while (test);`
	 *
	 * The body runs at least once, so it is analyzed as a loop body (writes,
	 * break/continue). The deterministic while model is reused only when the
	 * entry test is TRUE: then the body/test sequence and the final values are
	 * exactly a while loop's, and `simulateLoop` can be used unchanged.
	 * When the entry test is false the body still runs once, which the while
	 * model does not express; the loop is left alone.
	 *
	 * @param {ASTNode} node
	 * @param {*} info
	 */
	analyzeDoWhileStatement(node, info = null) {
		node.setAttribute('hasSideEffects', false);
		let entryTest = undefined;
		if (node.test) {
			/*
			Evaluate the ENTRY condition before analyzing the test: the analysis
			can set `restrictiveVariables` (cannotCascade) and make a known loop
			variable look unknown. This value decides whether the while model
			applies.
			*/
			entryTest = this.evaluateConstantExpression(node.test);
			this.analyzeNode(node.test, {
				isLoop: true,
				firstLoopRun: true,
				parentLoop: node,
				cannotCascade: true,
				optimizingLoop: false,
				parentInfo: info
			});
			if (this.hasSideEffects(node.test) || this.hasFoldSideEffects(node.test)) {
				node.setAttribute('conditionHasSideEffects', true);
			}
		}
		let loopInitConstants = null;
		if (node.body) {
			/*
			Also cached before analysis, for the same reason -- this is the
			value `analyzeWhileStatement` reads for its bodyHasSideEffects.
			*/
			node.setAttribute('bodyHasSideEffects',
				node.getAttribute('confirmedSideEffects') || this.hasSideEffects(node.body));
			const modifieds = (info ? info.modifiedVars : null) ?? this.collectModifiedVariablesInLoop(node);
			let weird = false;
			if (modifieds.has('unrecognized')) {
				weird = true;
				modifieds.delete('unrecognized');
			}
			/*
			Snapshot the pre-loop values of every variable the body writes,
			before the analysis can drop them. The simulation seeds the
			accumulators from these, so `sum = sum + i` folds like `sum += i`.
			*/
			if (!weird) {
				const byScope = new Map();
				for (const entry of modifieds) {
					if (!entry || typeof entry !== 'object' || !entry.varName) continue;
					const symbol = entry.symbol ?? this.currentScope.lookup(entry.varName);
					const scope = symbol?.scope
						?? this.currentScope.lookupScopeOf(entry.varName)
						?? entry.scope;
					const path = scope?.getPath?.();
					if (!path) continue;
					const initial = this.localConstants.get(path);
					if (!initial || !initial.has(entry.varName)) continue;
					if (!byScope.has(path)) byScope.set(path, new Map());
					byScope.get(path).set(entry.varName, initial.get(entry.varName));
				}
				if (byScope.size > 0) loopInitConstants = byScope;
			}
			this.analyzeNode(node.body, {
				isLoop: true,
				firstLoopRun: true,
				parentLoop: node,
				atLoop: weird ? null : (node.body.scope ?? node.scope),
				strangeLoop: node.getAttribute('hasUnknownSideEffects') || weird,
				modifiedVars: modifieds,
				/*
				An outer loop being simulated must not mistake this loop's
				`break` for its own; `optimizingLoop` is inherited otherwise.
				*/
				optimizingLoop: false,
				parentInfo: info
			});
		}
		let optimized = false;
		if (!(info && info.optimizingLoop)) {
			optimized = this.tryOptimizeDoWhile(node,
				{ ...(info ?? {}), loopInitConstants }, entryTest);
		}
		if (!optimized) this.markLoopAsPotentiallyWithSideEffects(node);
	}

	/**
	 * Try the deterministic model on a `do ... while` loop.
	 *
	 * Only the case where the FIRST test is true is a plain while loop; a
	 * false first test runs the body once and then leaves. Break/continue and
	 * nested loops make the update search unreliable, so they keep the loop.
	 *
	 * @param {ASTNode} node
	 * @param {*} info
	 * @returns {boolean}
	 */
	tryOptimizeDoWhile(node, info, entryTest) {
		// See analyzeWhileLoopForOptimization: the body analysis leaves a
		// stale restriction set behind.
		this.restrictiveVariables = null;
		if (!node.test) return false;
		if (node.getAttribute('bodyHasSideEffects')
			|| node.getAttribute('conditionHasSideEffects')) return false;
		/* The first test is true, so the body/test sequence is a while's. */
		if (!entryTest) return false;
		/*
		A switch's own break targets and dispatch are not modelled by the
		do-while simulation; keep such a loop as it is, as the while/for
		optimizers do.
		*/
		if (this.containsSwitch(node.body)) return false;
		if (this.containsLoopJumpOrLoop(node.body)) return false;
		if (!this.isSafeConstantReplacement(node.test)) return false;

		const fallback = () => this.tryOptimizeComplexDoWhile(node, info);
		if (node.test.type !== 'BinaryExpression') return fallback();

		let loopVarName = null;
		let comparisonOp = null;
		let constValue = null;
		if (node.test.left.type === 'Identifier') {
			loopVarName = node.test.left.name;
			comparisonOp = node.test.operator;
			constValue = this.evaluateConstantExpression(node.test.right);
		} else if (node.test.right.type === 'Identifier') {
			loopVarName = node.test.right.name;
			comparisonOp = this.reverseComparisonOperator(node.test.operator);
			constValue = this.evaluateConstantExpression(node.test.left);
		}
		if (!loopVarName) return fallback();
		const updateInfo = this.findLoopVariableUpdateInBody(node.body, loopVarName);
		if (!updateInfo) return fallback();
		const scope = this.currentScope.lookupScopeOf(loopVarName);
		if (!scope) return fallback();
		const localConstants = this.localConstants.get(scope.getPath());
		if (!localConstants) return fallback();
		const initValue = localConstants.get(loopVarName);
		if (initValue === undefined) return fallback();
		const conditionInfo = { comparisonOp, constValue };
		const iterationCount = (constValue === undefined) ? null
			: this.calculateLoopIterations(initValue, conditionInfo, updateInfo);
		if (iterationCount === null || iterationCount < 1 || iterationCount > 250) return fallback();
		node.setAttribute('loopVarName', loopVarName);
		const tried = this.runWhileSimulation(node, loopVarName, initValue,
			conditionInfo, updateInfo, iterationCount, info,
			info && info.loopInitConstants);
		if (!tried) return fallback();
		return this.optimizeDeterministicWhileLoop(node);
	}

	/**
	 * The general-condition path for `do ... while`.
	 *
	 * The caller has already established that the first test is true, so the
	 * do-while is exactly a while loop over the same body/test pair. Reuse the
	 * complex-condition simulation, then apply the do-while replacement.
	 *
	 * @param {ASTNode} node
	 * @param {any} info
	 * @returns {boolean}
	 */
	tryOptimizeComplexDoWhile(node, info) {
		if (!this.tryOptimizeComplexWhileCondition(node, info)) return false;
		// A do-while always runs its body once; never delete it as "never".
		if (node.getAttribute('neverExecuted')) return false;
		return this.optimizeDeterministicWhileLoop(node);
	}

	/**
	 * Whether a loop body contains a break/continue or a nested loop. The
	 * do-while deterministic model only handles a straight-line body.
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	containsLoopJumpOrLoop(node) {
		let found = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || found) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'BreakStatement' || n.type === 'ContinueStatement'
				|| n.type === 'WhileStatement' || n.type === 'ForStatement'
				|| n.type === 'DoWhileStatement') {
				found = true;
				return;
			}
			for (const key of ['children', 'statements', 'body', 'consequent',
				'alternate', 'test', 'update', 'init', 'expression', 'argument',
				'left', 'right']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * Whether a loop body contains a switch. A switch's `break` belongs to the
	 * switch, and its dispatch is not part of the loop simulation, so a loop
	 * containing one is kept out of the deterministic loop optimizations.
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	containsSwitch(node) {
		let found = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || found) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'SwitchStatement') { found = true; return; }
			for (const key of ['children', 'statements', 'body', 'consequent',
				'alternate', 'test', 'update', 'init', 'expression', 'argument',
				'left', 'right', 'discriminant']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * 分析while循环是否可以优化
	 * @param {ASTNode} whileNode - while语句节点
	 */
	analyzeWhileLoopForOptimization(whileNode, info) {
		/*
		The body analysis leaves `restrictiveVariables` pointing at the loop's
		modified variables. That flag exists to stop the AST rewrite from
		folding a loop-written variable to its PRE-loop value; here we are
		about to read values for simulation, where the current table is exactly
		what should be read.
		*/
		this.restrictiveVariables = null;
		// while循环的优化比for循环更复杂
		// 这里我们只处理简单情况：条件中的变量在循环体中被简单修改
		/*
		A switch is now simulated per round when its body is simple; only the
		ones the simulator cannot handle keep the loop out of the optimizer.
		*/
		const hasSwitch = this.containsSwitch(whileNode.body);
		if (hasSwitch && this.containsUnsafeSwitch(whileNode.body)) return false;
		
		// 检查条件是否为简单比较
		if (whileNode.test.type === 'BinaryExpression') {
			// 尝试识别循环变量
			let loopVarName = null;
			let comparisonOp = null;
			let constValue = null;
			
			/*
			Both sides being identifiers used to be given up on at once. It
			should not be: the other side may still be a variable whose value is
			known here (`while (i < sum)` with `sum` folded to 5). Only the VALUE
			matters, and `evaluateConstantExpression` below answers that.
			*/
			if (whileNode.test.left.type === 'Identifier') {
				loopVarName = whileNode.test.left.name;
				comparisonOp = whileNode.test.operator;
				constValue = this.evaluateConstantExpression(whileNode.test.right);
			} else if (whileNode.test.right.type === 'Identifier') {
				loopVarName = whileNode.test.right.name;
				comparisonOp = this.reverseComparisonOperator(whileNode.test.operator);
				constValue = this.evaluateConstantExpression(whileNode.test.left);
			}
			
			if (loopVarName) {
				// 检查循环体中是否对循环变量有简单修改
				const updateInfo = this.findLoopVariableUpdateInBody(whileNode.body, loopVarName);
				
				if (updateInfo) {
					// 获取循环变量的初始值
					const scopePath = this.currentScope.lookupScopeOf(loopVarName).getPath();
					const localConstants = this.localConstants.get(scopePath);
					/*
					`localConstants` may have lost the variable while the body
					was analysed (a switch body is analysed as unsure); the
					snapshot taken in `analyzeWhileStatement` still has it.
					*/
					const initValue = localConstants.get(loopVarName)
						?? (info && info.loopInitConstants
							? info.loopInitConstants.get(scopePath)?.get(loopVarName) : undefined);
					
					if (initValue !== undefined) {
						// Successful to make registrations
						whileNode.setAttribute('loopVarName', loopVarName);
						const conditionInfo = { comparisonOp, constValue };
						/*
						The bound need not be a compile-time constant. When it
						is not, the loop is still simulated -- the simulation
						stops by itself when the condition becomes false.
						*/
						const iterationCount = (constValue === undefined) ? null
							: this.calculateLoopIterations(initValue, conditionInfo, updateInfo);
						const MAX_OPTIMIZE_ITERATIONS = 250; // 最大优化循环次数

						/*
						A switch may advance the loop variable by a different
						amount on each case, so the single `updateInfo` step is
						only a hint. Let the simulation stop on the test instead
						of trusting the static count. Seed the other loop-written
						variables from their pre-loop values for the same reason
						the loop variable is seeded.
						*/
						if (hasSwitch) {
							return this.runWhileSimulation(whileNode, loopVarName, initValue,
								conditionInfo, updateInfo, MAX_OPTIMIZE_ITERATIONS, info,
								info && info.loopInitConstants);
						}

						if (iterationCount !== null && iterationCount >= 0) {
							whileNode.setAttribute('iterationCount', iterationCount);
							if (iterationCount === 0) {
								whileNode.setAttribute('neverExecuted', true);
								return true;
							} else if (iterationCount <= MAX_OPTIMIZE_ITERATIONS) {
								/*
								Seed every loop-written variable, not only the
								loop counter: an accumulator like `sum = sum + i`
								otherwise looks like a side effect (`canOptimize`
								is false for loop-written variables) and the
								simulation cannot fold it.
								*/
								return this.runWhileSimulation(whileNode, loopVarName, initValue,
									conditionInfo, updateInfo, iterationCount, info,
									info && info.loopInitConstants);
							}
						} else if (constValue === undefined) {
							/*
							Unknown bound (`while (i < f())`, or a bound that is
							only known while simulating). Give the simulation a
							budget and let the condition decide when it ends.
							*/
							const nowFalse = this.evaluateConstantExpression(whileNode.test);
							if (nowFalse === 0) {
								whileNode.setAttribute('neverExecuted', true);
								return true;
							}
							return this.runWhileSimulation(whileNode, loopVarName, initValue,
								conditionInfo, updateInfo, MAX_OPTIMIZE_ITERATIONS, info,
								info && info.loopInitConstants);
						}
					}
				}
			}
		}
		/*
		The simple `identifier op constant` shape did not fit (or did not
		finish). Try the general path: the simulator evaluates the WHOLE test
		each round anyway, so `i < 5 && sum < 100`, `!(i >= 5)` and
		`i < 3 || i == 7` can use the same compile-time iteration without any
		loop unrolling.
		*/
		return this.tryOptimizeComplexWhileCondition(whileNode, info);
	}

	/**
	 * The pre-loop value of a variable the loop writes.
	 *
	 * @param {{varName: string, scope?: any, symbol?: any}} varInfo
	 * @param {any} info
	 * @returns {{scopePath: string, value: any}?}
	 */
	loopInitialValueOf(varInfo, info) {
		if (!varInfo || !varInfo.varName) return null;
		const symbol = varInfo.symbol ?? this.currentScope.lookup(varInfo.varName);
		const scope = symbol?.scope
			?? varInfo.scope
			?? this.currentScope.lookupScopeOf(varInfo.varName);
		const path = scope?.getPath?.();
		if (!path) return null;
		const snapshot = info && info.loopInitConstants;
		const saved = snapshot?.get(path);
		if (saved && saved.has(varInfo.varName)) {
			return { scopePath: path, value: saved.get(varInfo.varName) };
		}
		const live = this.localConstants.get(path);
		if (live && live.has(varInfo.varName)) {
			return { scopePath: path, value: live.get(varInfo.varName) };
		}
		return null;
	}

	/**
	 * Try the deterministic loop model on a condition the simple comparison
	 * recognizer does not understand.
	 *
	 * Nothing is unrolled: the loop is simulated round by round at compile
	 * time (with the existing budget) and, when it provably ends, replaced by
	 * the final values of the variables it writes.
	 *
	 * @param {ASTNode} whileNode
	 * @param {any} info
	 * @returns {boolean}
	 */
	tryOptimizeComplexWhileCondition(whileNode, info) {
		if (!whileNode || !whileNode.test) return false;
		if (whileNode.getAttribute('bodyHasSideEffects')
			|| whileNode.getAttribute('conditionHasSideEffects')) return false;
		/*
		Replacing the loop deletes the test, so the test must not do anything
		an assignment or a call would.
		*/
		if (!this.isSafeConstantReplacement(whileNode.test)) return false;
		const entry = this.evaluateConstantExpression(whileNode.test);
		if (entry === undefined || (typeof entry === 'object' && entry !== null)) {
			return false;
		}
		if (!entry) {
			whileNode.setAttribute('neverExecuted', true);
			return true;
		}

		const modifiedVars = this.collectModifiedVariablesInLoop(whileNode);
		let loopVarName = null;
		let initValue = undefined;
		for (const varInfo of modifiedVars) {
			if (varInfo === 'unrecognized') return false;
			const initial = this.loopInitialValueOf(varInfo, info);
			if (initial) {
				loopVarName = varInfo.varName;
				initValue = initial.value;
				break;
			}
		}
		if (!loopVarName) return false;

		const MAX_OPTIMIZE_ITERATIONS = 250;
		const conditionInfo = { comparisonOp: null, constValue: undefined };
		const updateInfo = { type: 'none', step: 0 };
		const tried = this.runWhileSimulation(whileNode, loopVarName, initValue,
			conditionInfo, updateInfo, MAX_OPTIMIZE_ITERATIONS, info,
			info && info.loopInitConstants);
		if (!tried) return false;
		/*
		`runWhileSimulation` was given a budget, not the real count. The
		simulator knows how many rounds it actually ran; use that number for
		the partial-optimization paths and for the log.
		*/
		const actual = whileNode.getAttribute('simulatedIterations');
		if (typeof actual === 'number' && actual >= 0) {
			whileNode.setAttribute('iterationCount', actual);
		}
		return true;
	}

	/**
	 * 在循环体中查找循环变量的更新
	 * @param {ASTNode} body - 循环体
	 * @param {string} loopVarName - 循环变量名
	 * @returns {Object|null} - 更新信息
	 */
	findLoopVariableUpdateInBody(body, loopVarName) {
		if (!body) return null;
		
		let updateInfo = null;
		
		const searchForUpdate = (node) => {
			if (!node || updateInfo) return;
			
			if (node.type === 'AssignmentExpression' &&
				node.left.type === 'Identifier' &&
				node.left.name === loopVarName) {
				
				if (node.operator === '+=' || node.operator === '-=') {
					const stepValue = this.evaluateConstantExpression(node.right);
					if (stepValue !== undefined) {
						updateInfo = {
							type: 'assignment',
							operator: node.operator,
							step: node.operator === '+=' ? stepValue : -stepValue
						};
					}
				} else if (node.operator === '=' && node.right
					&& node.right.type === 'BinaryExpression'
					&& node.right.left && node.right.left.type === 'Identifier'
					&& node.right.left.name === loopVarName
					&& (node.right.operator === '+' || node.right.operator === '-')) {
					/*
					`i = i + 1` (and `i = i - 1`): the same thing as `i += 1`,
					just written out. `analyzeLoopUpdate` (used by `for`) already
					knows this shape; a `while` body needs it too, or
					`while (i < n) { ... i = i + 1; }` is never optimized.
					*/
					const stepValue = this.evaluateConstantExpression(node.right.right);
					if (stepValue !== undefined) {
						updateInfo = {
							type: 'binary',
							operator: node.right.operator,
							step: node.right.operator === '+' ? stepValue : -stepValue
						};
					}
				}
			} else if (node.type === 'UnaryExpression' &&
					   (node.operator === '++' || node.operator === '--') &&
					   node.argument.type === 'Identifier' &&
					   node.argument.name === loopVarName) {
				
				updateInfo = {
					type: 'unary',
					operator: node.operator,
					step: node.operator === '++' ? 1 : -1
				};
			}
			
			// 递归搜索
			/*
			if (node.children && !updateInfo) {
				for (const child of node.children) {
					searchForUpdate(child);
					if (updateInfo) break;
				}
			}
			
			// 搜索特定字段
			if (!updateInfo) {
				const fields = [
					'functions', 'globalDeclarations', 'typeDefinitions',
					'statements', 'expression', 'test', 'consequent', 'alternate',
					'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
					'declarators', 'arguments', 'callee', 'initializer'
				];
				
				for (const field of fields) {
					if (node[field] && !updateInfo) {
						if (Array.isArray(node[field])) {
							for (const item of node[field]) {
								searchForUpdate(item);
								if (updateInfo) break;
							}
						} else if (typeof node[field] === 'object') {
							searchForUpdate(node[field]);
						}
					}
					if (updateInfo) break;
				}
			}
				*/
			this.further(node, searchForUpdate, () => updateInfo);
		};
		
		searchForUpdate(body);
		return updateInfo;
	}
	
	// ! Manually modified !
	analyzeForStatement(node, info = null) {
		// 进入循环体作用域
		node.setAttribute('hasSideEffects', false);
		const loopInfo = {
			isLoop: true,
			firstLoopRun: true,
			parentLoop: node,
			hasBreak: false,
			hasContinue: false,
			parentInfo: info
		};
		const testInfo = {
			isLoop: true,
			firstLoopRun: true,
			cannotCascade: true,
			parentLoop: node,
			parentInfo: info
		};
		// 分析初始化部分
		if (node.init) {
			let initInfo = {
				...(info ?? {}),
				cannotCascade: true,
				isLoopInit: true
			};
			initInfo.isLoop = false;				// Ensure initializer
			this.analyzeNode(node.init, initInfo);
			node.init.setAttribute('candidateRemoval', 0);	// Suppress potential removal
			
			// 检查初始化是否有副作用
			node.setAttribute('initHasSideEffects', this.hasSideEffects(node.init));
		}
		
		// 分析条件部分
		if (node.test) {
			// ! Always make changes for initialization !
			this.analyzeNode(node.test, testInfo);
			
			// 检查条件是否为常量
			const conditionValue = this.evaluateConstantExpression(node.test);
			
			// 记录条件信息用于优化
			if (conditionValue !== undefined && this.isSafeConstantReplacement(node.test)) {
				//node.setAttribute('constantCondition', conditionValue);
				
				if (conditionValue) {
					// 条件总是为真
					// !! The relevant changes, if necessary, will be done in 'break' check !!
					if (!node.update) {
						// 没有更新表达式，可能是无限循环
						node.setAttribute('infiniteLoop', true);
					}
				} else {
					// 条件总是为假，循环永远不会执行
					node.setAttribute('neverExecuted', true);
					this.addWarning(`Loop never executed (for with constant false condition)`, node.test.location);
				}
			}
			
			// 检查条件是否有副作用
			/*
			A call in the condition counts as a side effect even when the call
			looks harmless: if it were inlined, the loop simulator would count
			iterations without ever running what it does. Assignments and
			`++`/`--` count too: the loop optimizers delete the test.
			*/
			node.setAttribute('conditionHasSideEffects',
				Boolean(this.hasSideEffects(node.test) || this.hasFoldSideEffects(node.test)
					|| this.controlExpressionHasCall(node.test)));
		} else {
			// 没有条件表达式，是无限循环 (for(;;))
			// ! Notice that there might be 'break' !
			node.setAttribute('infiniteLoop', true);
		}
		
		// 分析更新部分
		if (node.update) {
			this.analyzeNode(node.update, testInfo);
			
			// 检查更新是否有副作用
			node.setAttribute('updateHasSideEffects',
				Boolean(this.hasSideEffects(node.update) || this.controlExpressionHasCall(node.update)));
		}
		
		// 分析循环体
		if (!(info && info.optimizingLoop)) {
			if (node.body) {
				// 检查循环体是否有副作用
				node.setAttribute('bodyHasSideEffects', node.getAttribute('confirmedSideEffects') || this.hasSideEffects(node.body));
				
				// 分析循环体
				const modifieds = (info ? info.modifiedVars : null) ?? this.collectModifiedVariablesInLoop(node);
				let weird = false;
				if (modifieds.has("unrecognized")) {
					weird = true;
					modifieds.delete("unrecognized");
				}
				// 分析循环体
				this.analyzeNode(node.body, {
					...loopInfo,
					atLoop: weird ? null : (node.body.scope ?? node.scope),
					strangeLoop: node.getAttribute('hasUnknownSideEffects') || weird,
					modifiedVars: modifieds
				});
				
				
				// 记录是否有break/continue
				if (loopInfo.hasBreak) {
					node.setAttribute('hasBreak', true);
					node.setAttribute('infiniteLoop', false);
				}
				if (loopInfo.hasContinue) {
					node.setAttribute('hasContinue', true);
				}
			}

			let optimized = false;
			// (Manually added) Do optimize afterwards
			if ((!node.getAttribute('initHasSideEffects')) && (!node.getAttribute('bodyHasSideEffects'))
				&& (!node.getAttribute('updateHasSideEffects'))
				&& (!node.getAttribute('conditionHasSideEffects'))
				&& (!node.getAttribute('infiniteLoop'))) {
				if (!info || !info.isLoop) {
					if (this.analyzeAndOptimizeForLoop(node, info)) {
						if ((!info || !info.optimizingLoop) && this.optimizeDeterministicForLoop(node)) {
							this.modified = true;
							optimized = true;
						}
					}
				}
			}
			if (!optimized && !(info && info.isLoop)) {
				this.markLoopAsPotentiallyWithSideEffects(node);
			}
			// Warning for infinite for loop
			if (node.getAttribute('infiniteLoop')) {
				this.addWarning(`Infinite loop detected (for with constant true condition)`, node.location);
			}
		} else {
			if (!node.getAttribute('iteration')) {
				this.analyzeAndOptimizeForLoop(node, {
					...info,
					noRunning: true
				});
			}
 			const prefetch = node.getAttribute('iteration');
			if (prefetch) {
				this.simulateLoop(node, prefetch.varName, prefetch.varInit, prefetch.condition, prefetch.update, Infinity, info);
			} else {
				this.markLoopAsPotentiallyWithSideEffects(node);
			}
		}
		
	}
	
	// Refer to for/while:
	
	/**
	 * 分析并尝试优化for循环
	 * @param {ASTNode} forNode - for语句节点
	 * @returns {boolean} - 返回是否进行了优化
	 * @bug Seems that this function is not called now...
	 */
	 // ! Manually modified !
	analyzeAndOptimizeForLoop(forNode, info = null) {
		if (!forNode || forNode.type !== 'ForStatement') return false;
		
		// 获取当前作用域路径
		//const scopePath = this.getCurrentScopePath();
		//const localConstants = this.localConstants.get(scopePath);
		
		// 分析初始化部分
		let initValue = null;
		let initVarName = null;
		
		if (forNode.init) {
			if (forNode.init.type === 'VariableDeclaration' && 
				forNode.init.declarators && 
				forNode.init.declarators.length > 0) {
				// 简单的变量声明初始化
				const declarator = forNode.init.declarators[0];
				initVarName = declarator.name;
				
				if (declarator.initializer) {
					initValue = this.evaluateConstantExpression(declarator.initializer);
				}
			} else if (forNode.init.type === 'AssignmentExpression' &&
					   forNode.init.left.type === 'Identifier') {
				// 赋值表达式初始化
				initVarName = forNode.init.left.name;
				initValue = this.evaluateConstantExpression(forNode.init.right);
			} else if (forNode.init.type === 'ExpressionStatement' && forNode.init.children.length >= 1 &&
					   forNode.init.children[0].type === 'AssignmentExpression' &&
					   forNode.init.children[0].left.type === 'Identifier') {
						   // ! Manually modified !
						   // This is seemingly the only place where children nodes are used.
						   // TODO: Only consider the first variable
				// 表达式语句中的赋值
				initVarName = forNode.init.children[0].left.name;
				initValue = this.evaluateConstantExpression(forNode.init.children[0].right);
			}
		}
		
		// 如果没有找到初始化变量，无法优化
		if (!initVarName) {
			// 标记循环可能有副作用
			this.markLoopAsPotentiallyWithSideEffects(forNode);
			return false;
		}
		
		// 分析条件表达式
		let conditionInfo = this.analyzeLoopCondition(forNode.test, initVarName);
		if (!conditionInfo) {
			this.markLoopAsPotentiallyWithSideEffects(forNode);
			return false;
		}
		
		// 分析更新表达式
		let updateInfo = this.analyzeLoopUpdate(forNode.update, initVarName);
		if (!updateInfo) {
			this.markLoopAsPotentiallyWithSideEffects(forNode);
			return false;
		}
		
		// 尝试计算循环次数
		const iterationCount = this.calculateLoopIterations(
			initValue, 
			conditionInfo, 
			updateInfo
		);
		
		if (iterationCount !== null && iterationCount >= 0) {
			// 循环次数可以确定
			forNode.setAttribute('iterationCount', iterationCount);
			forNode.setAttribute('iterationCountKnown', true);
			// 检查循环次数是否超过优化限制
			const MAX_OPTIMIZE_ITERATIONS = 250; // 最大优化循环次数
			if (iterationCount <= MAX_OPTIMIZE_ITERATIONS) {
				// 可以优化这个循环
				forNode.setAttribute('canOptimize', true);
				
				// 模拟循环，更新变量的常量值
				if (iterationCount > 0) {
					forNode.setAttribute('iteration', {
						node: forNode,
						type: 'for',
						varName: initVarName,
						varInit: initValue,
						condition: conditionInfo,
						update: updateInfo,
						count: iterationCount,
						info: info
					});
					if (info && info.noRunning) return true;
					if (!this.simulateLoop(forNode, initVarName, initValue, 
									 conditionInfo, updateInfo, iterationCount, info)) {
						// Failures in it...
						forNode.setAttribute('iterationOptimized', false);
						return true;
					}
				} else {
					// 循环次数为0，永远不会执行
					forNode.setAttribute('neverExecuted', true);
				}
				forNode.setAttribute('iterationOptimized', !forNode.getAttribute('maybeHasSideEffects'));
				return true;
			} else {
				// 循环次数太多，不进行优化，但标记为可确定循环次数
				forNode.setAttribute('iterationOptimized', false);
				return true;
			}
		}
		
		// 如果不能优化，标记可能有副作用
		this.markLoopAsPotentiallyWithSideEffects(forNode);
		return false;
	}

	/**
	 * 分析循环条件
	 * @param {ASTNode} condition - 条件表达式
	 * @param {string} loopVarName - 循环变量名
	 * @returns {Object|null} - 条件信息，或null如果无法分析
	 */
	analyzeLoopCondition(condition, loopVarName) {
		if (!condition) return null;
		
		// 简单条件：loopVar < constant 或 loopVar <= constant 等
		if (condition.type === 'BinaryExpression') {
			// 检查左边是否是循环变量，右边是否是常量
			let varSide = null;
			let constSide = null;
			let comparisonOp = condition.operator;
			
			if (condition.left.type === 'Identifier' && 
				condition.left.name === loopVarName) {
				varSide = 'left';
				constSide = 'right';
			} else if (condition.right.type === 'Identifier' && 
					   condition.right.name === loopVarName) {
				varSide = 'right';
				constSide = 'left';
				// 调整比较操作符
				comparisonOp = this.reverseComparisonOperator(comparisonOp);
			} else {
				return null;
			}
			
			// 获取常数值
			const constValue = this.evaluateConstantExpression(
				varSide === 'left' ? condition.right : condition.left
			);
			
			if (constValue !== undefined) {
				return {
					comparisonOp: comparisonOp,
					constValue: constValue,
					varSide: varSide
				};
			}
		}
		
		return null;
	}

	/**
	 * 分析循环更新表达式
	 * @param {ASTNode} update - 更新表达式
	 * @param {string} loopVarName - 循环变量名
	 * @returns {Object|null} - 更新信息，或null如果无法分析
	 * @remark Notice that multiple/division updates are not analyzed currently.
	 */
	analyzeLoopUpdate(update, loopVarName) {
		if (!update) return null;
		
		// 检查更新表达式类型
		if (update.type === 'UnaryExpression' && 
			(update.operator === '++' || update.operator === '--') &&
			update.argument.type === 'Identifier' &&
			update.argument.name === loopVarName) {
			// i++ 或 i--
			return {
				type: 'unary',
				operator: update.operator,
				step: update.operator === '++' ? 1 : -1
			};
		} else if (update.type === 'AssignmentExpression') {
			// i += constant, i -= constant 等
			if (update.left.type === 'Identifier' && 
				update.left.name === loopVarName) {
				
				const operator = update.operator;
				if (operator === '+=' || operator === '-=' || 
					operator === '*=' || operator === '/=' || operator === '%=') {
					
					const stepValue = this.evaluateConstantExpression(update.right);
					if (stepValue !== undefined) {
						let step = stepValue;
						if (operator === '-=') {
							step = -step;
						} else if (operator === '/=' || operator === '%=') {
							// 除法和取模操作可能导致非整数步长，我们暂时不处理
							return null;
						}
						
						return {
							type: 'assignment',
							operator: operator,
							step: step
						};
					}
				} else if (operator === '=') {
					// i = i + constant 等模式
					if (update.right.type === 'BinaryExpression' &&
						update.right.left.type === 'Identifier' &&
						update.right.left.name === loopVarName) {
						
						const binOp = update.right.operator;
						const stepValue = this.evaluateConstantExpression(update.right.right);
						
						if (stepValue !== undefined && 
							(binOp === '+' || binOp === '-' || binOp === '*' || binOp === '/')) {
							
							let step = stepValue;
							if (binOp === '-') {
								step = -step;
							} else if (binOp === '/' || binOp === '*') {
								// TODO: (I guess they are in far future...)
								// 乘除可能导致非整数步长，暂时不处理
								return null;
							}
							
							return {
								type: 'binary',
								operator: binOp,
								step: step
							};
						}
					}
				}
			}
		}
		
		return null;
	}

	/**
	 * 计算循环迭代次数
	 * @param {number} initValue - 初始值
	 * @param {Object} conditionInfo - 条件信息
	 * @param {Object} updateInfo - 更新信息
	 * @returns {number|null} - 迭代次数，或null如果无法计算
	 */
	calculateLoopIterations(initValue, conditionInfo, updateInfo) {
		if (initValue === undefined || !conditionInfo || !updateInfo) {
			return null;
		}
		
		const { comparisonOp, constValue } = conditionInfo;
		const step = updateInfo.step;
		
		// 检查步长是否为0
		if (step === 0) {
			// 步长为0可能导致无限循环或一次也不执行
			return null;
		}
		
		// 根据比较操作符计算迭代次数
		let iterations = 0;
		let currentValue = initValue;
		
		if (step > 0) {
			// 递增循环
			switch (comparisonOp) {
				case '<':
					while (currentValue < constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '<=':
					while (currentValue <= constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '>':
					while (currentValue > constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '>=':
					while (currentValue >= constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '!=':
					while (currentValue != constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				default:
					return null;
			}
		} else {
			// 递减循环（step < 0）
			switch (comparisonOp) {
				case '<':
					while (currentValue < constValue) {
						iterations++;
						currentValue += step; // step为负
					}
					break;
				case '<=':
					while (currentValue <= constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '>':
					while (currentValue > constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '>=':
					while (currentValue >= constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				case '!=':
					while (currentValue != constValue) {
						iterations++;
						currentValue += step;
					}
					break;
				default:
					return null;
			}
		}
		
		return iterations;
	}

	/**
	 * 模拟循环执行，更新变量常量值
	 * @param {ASTNode} loopNode - 循环节点
	 * @param {string} loopVarName - 循环变量名
	 * @param {number} initValue - 初始值
	 * @param {Object} conditionInfo - 条件信息
	 * @param {Object} updateInfo - 更新信息
	 * @param {number} iterationCount - 迭代次数
	 * @return {boolean} True for successful or false for unsuccessful (too many loops)
	 */
	simulateLoop(loopNode, loopVarName, initValue, conditionInfo, updateInfo, iterationCount, envInfo = null, seedConstants = null) {
		
		// User configuration
		const configuredMaxSimulation = 300;
		const configuredMaxGrossSimulation = 50000;
		// End
		/*
		`configuredMaxGrossSimulation` bounds how many rounds are simulated in
		total over one optimization round. Without it, a program with several
		(or nested) loops of 300 rounds each spends a long time simulating. When
		the budget is gone the simulation reports that it did not finish and the
		loop is left alone.
		*/
		if (this.grossSimulationBudget === undefined || this.grossSimulationBudget === null) {
			this.grossSimulationBudget = configuredMaxGrossSimulation;
		}
		
		const loopVarSymbol = this.currentScope.lookup(loopVarName);
		const scopePath = this.currentScope.lookupScopeOf(loopVarName).getPath();
		const localConstants = this.localConstants.get(scopePath);
		const variableUses = this.variableUses.get(scopePath);
		
		/*
		Normalize the seed to `scopePath -> (name -> value)`. The loop's
		variables may live in several scopes: `for (int i = ...)` makes a
		`forinit` scope for `i`, while an accumulator declared before the
		loop stays in the enclosing block. Seeding only the loop variable's
		scope leaves the accumulator unknown after the switch pre-analysis.
		*/
		const seedScopes = new Map();
		if (seedConstants) {
			for (const [key, value] of seedConstants) {
				if (value instanceof Map) {
					seedScopes.set(key, value);
				} else {
					// Backward-compatible flat `name -> value` map
					if (!seedScopes.has(scopePath)) seedScopes.set(scopePath, new Map());
					seedScopes.get(scopePath).set(key, value);
				}
			}
		}

		// 保存循环前的常量状态（所有会被播种的作用域）
		const savedConstants = [];
		const saveScope = path => {
			if (!path || savedConstants.some(entry => entry.scopePath === path)) return;
			const live = this.localConstants.get(path);
			if (live) savedConstants.push({ scopePath: path, constants: new Map(live) });
		};
		saveScope(scopePath);
		for (const path of seedScopes.keys()) saveScope(path);
		/*
		If the simulation does NOT end in the loop being replaced (the body
		reads memory, say, so no final value is known), these imagined constants
		must not survive: a later pass would then treat `i` as a compile-time
		constant and delete the very `i = i + 1` that advances the real loop.
		*/
		loopNode.setAttribute('savedConstants', savedConstants);
		loopNode.setAttribute('savedConstantsScopePath', scopePath);
		/*
		Seed the constants the loop overwrites. A switch body is analysed as
		unsure, which drops them -- but the simulation is about to recompute
		each round, so their pre-loop values are the true starting point.
		They are deliberately added AFTER `savedConstants`, so a simulation
		that does not end in replacement puts the tables back as they were.
		*/
		for (const [path, values] of seedScopes) {
			const target = this.localConstants.get(path);
			if (!target) continue;
			const uses = this.variableUses.get(path);
			for (const [name, value] of values) {
				target.set(name, value);
				/*
				The pre-analysis marked a switch body's writes as not
				foldable. During simulation each round is known, so the same
				rule as for the loop variable applies: an `n = n + 1` may be
				folded, and `n` must not look like it has side effects just
				because it is loop-written.
				*/
				const usage = uses?.get(name);
				if (usage) usage.canOptimize = true;
			}
		}
		/*
		Ordinary analysis marks everything written inside a loop as not
		foldable (`canOptimize` false, see `evaluationState`). That is what stops
		`i = i + 1` from being folded into `i = 1`. Here, though, it would also
		stop the simulation after zero rounds. Lift it for the loop variable
		while we simulate; if the loop is not replaced afterwards,
		`markLoopAsPotentiallyWithSideEffects` puts the mark back.
		*/
		const loopUsage = variableUses.get(loopVarName);
		if (loopUsage) loopUsage.canOptimize = true;
		
		// ! Currently, new information might override old ones in combined loop !
		const info = {
			conditionInfo: conditionInfo,
			updateInfo: updateInfo,
			iterationCount: iterationCount,
			optimizingLoop: true,	/* Specially consider this in evaluations !!! */
			tryingAssignment: true,
			currentRound: 0,
			currentLoopVar: null,
			currentLoopVarName: loopVarName,
			grossIterationCount: iterationCount,
			parentInfo: envInfo
			// No atloop information
		};
		
		// 初始化循环变量
		loopVarSymbol.variableReferrer.modify();
		localConstants.set(loopVarName, initValue);
		loopNode.setAttribute('loopVarName', loopVarName);
		
		// 如果有循环体，尝试分析它
		if (loopNode.body && iterationCount > 0) {
			// 对于简单循环，我们可以模拟少量迭代来传播常量
			let maxSimulatedIterations = Number.isFinite(iterationCount)
				? Math.min(iterationCount, configuredMaxSimulation)
				: configuredMaxSimulation;
			maxSimulatedIterations = Math.max(0,
				Math.min(maxSimulatedIterations, this.grossSimulationBudget ?? 0));
			let i = 0;
			let broken = false, continuing = false;
			for (i = 0; i < maxSimulatedIterations; i++) {
				// 分析循环体
				// This will result in an execution
				let currentValue = localConstants.get(loopVarName) || initValue;
				
				info.currentRound = i;
				info.currentLoopVar = currentValue;
				
				try {
					this.analyzeNode(loopNode.body, info);
				} catch (error) {
					switch (error.type) {
						case 'BreakException':
							broken = true;
							break;
						case 'ContinueException':
							continuing = true;	// No special handler
							break;
						default:
							throw error;
							break;
					}
				}
				
				// 更新循环变量
				/*
				Only a `for` keeps its update OUTSIDE the body. `while` and
				`do-while` already applied it by analysing the body; applying it
				again would double-step them.
				*/
				if (loopNode.type !== 'WhileStatement' && loopNode.type !== 'DoWhileStatement') {
					currentValue = localConstants.get(loopVarName) || initValue;
					const newValue = currentValue + updateInfo.step;
					localConstants.set(loopVarName, newValue);	// Should be done inside otherwise!
					this.addWrittenSymbol(loopVarSymbol, newValue, true);
				}
				
				
				// Manually added: quit also when the condition is no longer satisfied:
				if (loopNode.test) {
					const testEval = this.evaluateConstantExpression(loopNode.test);
					if (testEval == 0) {
						break;
					}
				}
				if (broken) {
					break;
				}
				
				// 如果循环变量不再可优化，停止模拟
				const usage = variableUses.get(loopVarName);
				if (usage && !usage.canOptimize) {
					loopNode.setAttribute('maybeHasSideEffects', true);
					break;
				}
			}
			
			/*
			Did the simulation actually reach the end of the loop? Only then may
			its results be used. `broken` (a `break` we ran into) and a condition
			that has become false both count as reaching the end; running out of
			iterations does not.
			*/
			let completed = broken;
			if ((!broken) && loopNode.test) {
				const testEval = this.evaluateConstantExpression(loopNode.test);
				if (testEval != 0) {
					// Still can be evaluated!!!
					loopNode.setAttribute('maybeHasSideEffects', true);
				} else {
					completed = true;
				}
			} else if (!broken && !loopNode.test) {
				// `while (true)`: never ends by itself
				completed = false;
			}
			this.grossSimulationBudget = (this.grossSimulationBudget ?? 0) - i;
			loopNode.setAttribute('simulationComplete', completed);
			
			// 设置循环后的变量值
			// const finalValue = initValue + (iterationCount * updateInfo.step);
			// localConstants.set(loopVarName, finalValue);
			
			// 标记循环已被优化
			// !! WARNING: Some rounds of loops might REMAIN UNOPTIMIZED !!
			loopNode.setAttribute('optimized', true);
			
			// !! In further generation, let it begin from i instead of its preset value !!
			loopNode.setAttribute('simulatedIterations', i);
			loopNode.setAttribute('simulatedTermination', info.currentLoopVar);
		}
		return true;
	}

	/**
	 * 反转比较操作符（当变量在右边时）
	 * @param {string} op - 原始操作符
	 * @returns {string} - 反转后的操作符
	 */
	reverseComparisonOperator(op) {
		switch (op) {
			case '<': return '>';
			case '<=': return '>=';
			case '>': return '<';
			case '>=': return '<=';
			case '==': return '==';
			case '!=': return '!=';
			default: return op;
		}
	}

	/**
	 * 
	 * @param {ASTNode} loopNode 
	 */
	markNodeAsWithSideEffects(loopNode) {
		// 收集循环中可能被修改的变量
		const modifiedVars = this.collectModifiedVariablesInLoop(loopNode);
		
		// 标记这些变量为不可优化
		modifiedVars.forEach(varInfo => {
			if (varInfo === 'unrecognized') return;
			const varName = varInfo.varName;
			const varSymbol = varInfo.scope.lookup(varName);
			const scopePath = ((
				varInfo ? varInfo.scope.lookupScopeOf(varName) : null
			) ?? this.currentScope.lookupScopeOf(varName)).getPath();			// This is because variable collector will not seriously consider scope information
			const variableUses = this.variableUses.get(scopePath);
			const constantList = this.localConstants.get(scopePath);
			const usage = variableUses.get(varName);
			if (usage) {
				usage.canOptimize = false;
			}
			if (constantList.has(varName)) {
				constantList.delete(varName);
			}
			if (varSymbol) {
				varSymbol.isConstant = false;
				varSymbol.constantValue = null;
			}
		});
		
		if (loopNode.getAttribute('hasUnknownSideEffects')) {
			console.log("Has undetermined side effects, clearing all variables!:", loopNode);
			// In particular, clearing out anything that could have been written in all functions
			[...(new Set([...this.functionInfo].flatMap(([name, data]) => data.writtenVars)))]
				.forEach(symb => {
					//const scopePath = symb.scope.getPath();
					//const localConstants = this.localConstants.get(scopePath);
					//const variableUses = this.variableUses.get(scopePath);
					this.addWrittenSymbol(symb);
			});
		}
		
		// 标记循环有副作用
		loopNode.setAttribute('hasSideEffects', true);
	}

	/**
	 * 标记循环可能有副作用
	 * @param {WhileStatementNode | ForStatementNode} loopNode - 循环节点
	 */
	markLoopAsPotentiallyWithSideEffects(loopNode) {
		this.markNodeAsWithSideEffects(loopNode);		
	}

	/**
	 * 收集循环中可能被修改的变量
	 * 
	 * @param {ASTNode} loopNode - 循环节点
	 * @returns {Set<variableModification | "unrecognized">} - 被修改的变量集合
	 * @remarks - Manually modified for side effect checkers
	 * @remarks - Can't be directly bound to symbols somehow
	 */
	collectModifiedVariablesInLoop(loopNode) {
		const modifiedVars = new Set();
		let callee;

		// 递归收集赋值表达式中的变量
		// There's no need to make this closure :(
		const collectFromNode = (node) => {
			if (!node) return;
			
			switch (node.type) {
				case 'Program':
					return;
				case 'AssignmentExpression':
					if (node.left.type === 'Identifier' && !node.left.name.startsWith('@')) {
						modifiedVars.add({
							varName: node.left.name,
							scope: (node.left.symbol ? node.left.symbol.scope : null) ?? node.scope,
							symbol: node.left.symbol
						});
					} else {
						// Unrecognized...
						console.log('Internal Error: Unrecognized variable in loop optimizer', node.left);
						modifiedVars.add("unrecognized");
					}
					break;
				
				case 'BinaryExpression':
					if (node.operator.includes('=') && node.operator !== '==' && node.operator !== '!='
					&& node.operator !== '>=' && node.operator !== '<=') {
						if (node.left.type === 'Identifier' && !node.left.name.startsWith('@')) {
							modifiedVars.add({
								varName: node.left.name,
								scope: (node.left.symbol ? node.left.symbol.scope : null) ?? node.scope,
								symbol: node.left.symbol
							});
						} else {
							console.log('Internal Error: Unrecognized variable in loop optimizer',node.left);
							modifiedVars.add("unrecognized");
						}
					}
					break;
				case 'UnaryExpression':
					if ((node.operator === '++' || node.operator === '--' || node.operator == '*' || node.operator == '&')) {
						if (node.argument.type === 'Identifier' && !node.argument.name.startsWith('@')) {
							modifiedVars.add({
								varName: node.argument.name,
								scope: (node.argument.symbol ? node.argument.symbol.scope : null) ?? node.scope,
								symbol: node.argument.symbol
							});
						} else {
							//console.log('Internal Error: Unrecognized variable in loop optimizer',node.left);
							collectFromNode(node.argument);
						}
					}
					break;
				case 'CastExpression':
					if (node.dataType && (node.dataType.isVolatile() || node.dataType.isPointerImpl()
						|| node.dataType.isShared?.() === true)) {
						if (node.expression.type === 'Identifier' && !node.expression.name.startsWith('@')) {
							modifiedVars.add({
								varName: node.expression.name,
								scope: (node.expression.symbol ? node.expression.symbol.scope : null) ?? node.scope,
								symbol: node.expression.symbol
							});
						} else {
							collectFromNode(node.expression);
						}
					}
					break;
				case 'FunctionCall':
					if (node.callee && node.callee.type === 'Identifier') {
						callee = node.callee.name;
					}
					// Deliberately pass down
				case 'BuiltinCall':
					if (node.functionName) {
						callee = node.functionName;
					}
					// 函数调用可能修改全局变量
					// Replaced manually !!
					const calleeInfo = this.functionInfo.get(callee);
					if (this.hasSideEffects(node)) {
						// 标记循环有副作用
						if (calleeInfo && !calleeInfo.writtenVarsUnknown) {
							[...new Set(calleeInfo.writtenVars ?? [])]
								.forEach(symb => {
									this.addWrittenSymbol(symb);			// I don't know whether this is correct
									modifiedVars.add({
										varName: symb.name,
										scope: symb.scope,
										symbol: symb
									});
								});
						} else if (calleeInfo) {
							collectFromNode(calleeInfo.node);
						} else {
							loopNode.setAttribute('hasUnknownSideEffects', true);
						}
						loopNode.setAttribute('hasFunctionCall', true);
					}
					break;
				
			}
			
			// 递归处理子节点
			if (node.children) {
				node.children.forEach(child => collectFromNode(child));
			}

			const fieldsToCheck = [
				'functions', 'globalDeclarations', 'typeDefinitions',
				'statements', 'expression', 'test', 'consequent', 'alternate',
				'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
				'declarators', 'arguments', 'callee', 'initializer'
			];

			for (const field of fieldsToCheck) {
				if (Array.isArray(node[field])) {
					node[field].forEach(elem => collectFromNode(elem));
				} else if (node[field] && typeof node[field] === 'object') {
					collectFromNode(node[field]);
				}
			}
		};
		
		collectFromNode(loopNode);
		return modifiedVars;
	}
	
		/**
	 * 优化可确定的循环，将其替换为直接赋值
	 * @param {ASTNode} node - 要处理的AST节点
	 * @returns {boolean} - 是否进行了优化
	 */
	optimizeDeterministicLoops(node) {
		if (!node) return false;
		
		let modified = false;
		
		switch (node.type) {
			case 'ForStatement':
				modified = this.optimizeDeterministicForLoop(node);
				break;
				
			case 'WhileStatement':
				modified = this.optimizeDeterministicWhileLoop(node);
				break;
				
			case 'SwitchStatement':
				modified = this.optimizeDeterministicLoops(node.body);
				break;
				
			case 'CompoundStatement':
				if (node.statements) {
					// 处理复合语句中的所有语句
					for (let i = 0; i < node.statements.length; i++) {
						const stmt = node.statements[i];
						if (this.optimizeDeterministicLoops(stmt)) {
							modified = true;
							// 重新检查当前索引，因为stmt可能已被替换
							i--;
						}
					}
				}
				break;
				
			case 'IfStatement':
				modified = this.optimizeDeterministicLoops(node.consequent) ||
						  (node.alternate ? this.optimizeDeterministicLoops(node.alternate) : false);
				break;
				
			default:
				// 递归处理子节点
				if (node.children) {
					node.children.forEach(child => {
						if (this.optimizeDeterministicLoops(child)) {
							modified = true;
						}
					});
				}
				break;
		}
		
		return modified;
	}

	/**
	 * Undo what `simulateLoop` planted, when the loop turned out not to be
	 * replaceable after all.
	 *
	 * @param {ASTNode} loopNode
	 */
	restoreLoopConstants(loopNode) {
		const saved = loopNode?.getAttribute?.('savedConstants');
		if (Array.isArray(saved)) {
			for (const entry of saved) {
				const live = this.localConstants.get(entry.scopePath);
				if (!live) continue;
				live.clear();
				for (const [key, value] of entry.constants) live.set(key, value);
			}
			loopNode.setAttribute('savedConstants', null);
			return;
		}
		// Legacy single-scope format
		const scopePath = loopNode?.getAttribute?.('savedConstantsScopePath');
		if (!saved || !scopePath) return;
		const live = this.localConstants.get(scopePath);
		if (!live) return;
		live.clear();
		for (const [key, value] of saved) live.set(key, value);
		loopNode.setAttribute('savedConstants', null);	// only once
	}

	/**
	 * 优化可确定的for循环
	 * @param {ASTNode} forNode - for语句节点
	 * @returns {boolean} - 是否进行了优化
	 * @remark Has manual changes !
	 */
	optimizeDeterministicForLoop(forNode) {
		if (!forNode || forNode.type !== 'ForStatement') return false;
		
		// 检查循环是否可优化
		const canOptimize = forNode.getAttribute('canOptimize');
		const iterationCount = forNode.getAttribute('iterationCount');
		// ! Manually adds !
		const simulatedIterations = forNode.getAttribute('simulatedIterations');
		const simulatedTerminations = forNode.getAttribute('simulatedTerminations');
		const loopVarName = forNode.getAttribute('loopVarName');
		
		const hasSideEffects = forNode.getAttribute('hasSideEffects');
		const neverExecuted = forNode.getAttribute('neverExecuted');
		
		if (!canOptimize && !neverExecuted) return false;
		
		// 如果循环永远不会执行
		if (neverExecuted) {
			return this.replaceLoopWithInitialization(forNode);
		}
		
		// 如果循环有副作用，不能完全删除
		if (hasSideEffects || forNode.getAttribute('maybeHasSideEffects')) {
			// 检查是否可以部分优化（减少循环次数）
			const done = this.partiallyOptimizeLoop(forNode, loopVarName, iterationCount);
			if (!done) this.restoreLoopConstants(forNode);
			return done;
		}
		
		// 完全可优化的循环
		const done = this.fullyOptimizeDeterministicLoop(forNode, iterationCount);
		if (!done) this.restoreLoopConstants(forNode);
		return done;
	}

	/**
	 * 用初始化语句替换循环（用于永远不会执行的循环）
	 * @param {ASTNode} forNode - for语句节点
	 * @returns {boolean} - 是否进行了替换
	 */
	replaceLoopWithInitialization(forNode) {
		// 创建替换语句
		const replacementStatements = [];
		
		// 保留初始化部分（如果有）
		if (forNode.init) {
			if (forNode.init.type === 'VariableDeclaration') {
				replacementStatements.push(forNode.init);
			} else if (forNode.init.type === 'ExpressionStatement') {
				replacementStatements.push(forNode.init);
			}
		}
		
		// 保留条件的副作用（如果有）
		const conditionHasSideEffects = forNode.getAttribute('conditionHasSideEffects');
		if (conditionHasSideEffects && forNode.test) {
			const exprStmt = new ASTNode('ExpressionStatement');
			exprStmt.addChild(forNode.test);
			replacementStatements.push(exprStmt);
		}
		
		// 创建替换节点
		let replacementNode;
		if (replacementStatements.length === 0) {
			replacementNode = null;
		} else if (replacementStatements.length === 1) {
			replacementNode = replacementStatements[0];
		} else {
			const compoundStmt = ASTBuilder.compoundStatement();
			compoundStmt.statements = replacementStatements;
			replacementNode = compoundStmt;
		}
		
		// 替换循环
		this.replaceNode(forNode, replacementNode);
		this.logOptimization(`Replaced never-executed loop with initialization only`);
		return true;
	}

	
	/**
	 * 优化可确定的while循环
	 * @param {ASTNode} whileNode - while语句节点
	 * @returns {boolean} - 是否进行了优化
	 * @todo -- Use the similar skill (partial execution) in FOR loops !
	 * @todo
		!!! THE CALL PARAMETER INSIDE THIS FUNCTION !!!
		(Must fetch the variable index)
	 */
	optimizeDeterministicWhileLoop(whileNode) {
		if (!whileNode || (whileNode.type !== 'WhileStatement'
			&& whileNode.type !== 'DoWhileStatement')) return false;
		
		// 检查循环是否可优化
		const canOptimize = whileNode.getAttribute('canOptimize');
		const iterationCount = whileNode.getAttribute('iterationCount');
		const hasSideEffects = whileNode.getAttribute('hasSideEffects');
		const neverExecuted = whileNode.getAttribute('neverExecuted');
		const loopVarName = whileNode.getAttribute('loopVarName');
		
		if (!canOptimize && !neverExecuted) return false;
		
		// 如果循环永远不会执行
		if (neverExecuted) {
			/*
			A do-while always runs its body once. `neverExecuted` should not be
			set for one, but deleting it here would be wrong if it ever were.
			*/
			if (whileNode.type === 'DoWhileStatement') return false;
			// while循环没有初始化部分，直接删除
			// 但需要保留条件的副作用（如果有）
			const conditionHasSideEffects = whileNode.getAttribute('conditionHasSideEffects');
			if (conditionHasSideEffects) {
				// 用条件表达式替换整个while循环
				const exprStmt = new ASTNode('ExpressionStatement');
				exprStmt.addChild(whileNode.test);
				this.replaceNode(whileNode, exprStmt);
			} else {
				// 完全删除
				this.replaceNode(whileNode, null);
			}
			return true;
		}
		
		// 如果循环有副作用，不能完全删除
		if (hasSideEffects || whileNode.getAttribute('maybeHasSideEffects')) {
			/*
			Trimming a do-while's iteration count would still have to keep the
			first, mandatory pass; leave it to the full path (which requires a
			side-effect-free body) or to the loop.
			*/
			if (whileNode.type === 'DoWhileStatement') return false;
			// 检查是否可以部分优化（减少循环次数）
			const done = this.partiallyOptimizeLoop(whileNode, loopVarName, iterationCount);
			if (!done) this.restoreLoopConstants(whileNode);
			return done;
		}
		
		// 完全可优化的循环
		const done = this.fullyOptimizeDeterministicLoop(whileNode, iterationCount);
		if (!done) this.restoreLoopConstants(whileNode);
		return done;
	}

	/**
	 * 完全优化确定性循环（替换为直接赋值）
	 * @param {ASTNode} loopNode - 循环节点
	 * @param {number} iterationCount - 迭代次数
	 * @returns {boolean} - 是否进行了优化
	 * @remark ! Has manual changes !
	 */
	fullyOptimizeDeterministicLoop(loopNode, iterationCount) {
		if (iterationCount === undefined || iterationCount < 0) return false;
		
		// 收集循环中修改的所有变量
		const modifiedVars = this.collectModifiedVariablesInLoop(loopNode);
		
		// 创建替换语句
		const replacementStatements = [];
		
		// 对于for循环，保留初始化部分（如果有）
		if (loopNode.type === 'ForStatement' && loopNode.init) {
			// 检查初始化部分是否是变量声明
			if (loopNode.init.type === 'VariableDeclaration') {
				replacementStatements.push(loopNode.init);
			} else if (loopNode.init.type === 'ExpressionStatement') {
				replacementStatements.push(loopNode.init);
			} else if (loopNode.init.type === 'AssignmentExpression') {
				const exprStmt = new ASTNode('ExpressionStatement');
				exprStmt.addChild(loopNode.init);
				replacementStatements.push(exprStmt);
			}
		}
		
		// After init!
		// 检查所有修改的变量在循环结束后是否有确定的常量值
		const varFinalValues = new Map();
		for (const varInfo of modifiedVars) {
			if (varInfo === 'unrecognized') {
				throw "Unexpected 'unrecognized'!";
			}
			const varName = varInfo.varName;

			const varSymbol = varInfo.symbol ?? this.currentScope.lookup(varName);
			/*
			A variable the outside world can also reach must not be pinned to a
			value: it may be changed by another processor (`extern`), it has to
			be stored in memory (`volatile`), it keeps its value between calls
			(`static`), or somebody took its address.
			*/
			if (varSymbol && (varSymbol.isVolatile || varSymbol.isExtern
				|| varSymbol.isStatic || varSymbol.isPersistent || varSymbol.isAddressed
				|| this.isSharedSymbol(varSymbol))) {
				return false;
			}
			const scopePath = (varInfo.scope ?? this.currentScope.lookupScopeOf(varName)).getPath();
			const localConstants = this.localConstants.get(scopePath);
			const variableUses = this.variableUses.get(scopePath);
			const finalValue = localConstants.get(varName);
			if (finalValue === undefined) {
				// 变量没有确定的最终值，不能完全优化
				return false;
			}
			/*
			Emit the assignment for EVERY variable the loop writes, not only for
			those declared in the loop's own scope. Skipping the others used to
			drop writes to outer/global variables silently: `while (i < 10) {
			sid++; i++; }` was replaced by nothing at all, leaving `sid` at 0.
			*/
			varFinalValues.set(varName, finalValue);
			
			// 检查变量的使用情况
			const usage = variableUses.get(varName);
			if (usage && !usage.canOptimize) {
				// 变量标记为不可优化
				// Side effect processor will be done in further operations
				// (Given that it has been side effects, how the values are adjusted
				// no longer matters)
				return false;
			}
			// Add information for these writes
			this.addWrittenSymbol(varSymbol, finalValue, true);
		}
		
		// 为每个修改的变量创建赋值语句
		for (const [varName, finalValue] of varFinalValues) {
			// 创建数值字面量
			const numericLiteral = ASTBuilder.numericLiteral(finalValue);
			
			// 创建标识符
			const identifier = ASTBuilder.identifier(varName);
			
			// 创建赋值表达式
			const assignmentExpr = ASTBuilder.assignmentExpression('=', identifier, numericLiteral);
			
			// 创建表达式语句
			const exprStmt = new ASTNode('ExpressionStatement');
			exprStmt.addChild(assignmentExpr);
			
			replacementStatements.push(exprStmt);
			
		}
		
		// 如果有多个语句，用复合语句包装
		let replacementNode;
		if (replacementStatements.length === 0) {
			// 没有语句要生成，完全删除循环
			replacementNode = null;
		} else if (replacementStatements.length === 1) {
			// 只有一个语句，直接使用
			replacementNode = replacementStatements[0];
		} else {
			// 多个语句，用复合语句包装
			const compoundStmt = ASTBuilder.compoundStatement();
			compoundStmt.statements = replacementStatements;
			replacementNode = compoundStmt;
			replacementStatements.forEach(stmt => stmt.parent = compoundStmt);
		}
		
		// 替换循环节点
		this.replaceNode(loopNode, replacementNode);
		
		this.logOptimization(`Optimized deterministic loop with ${iterationCount} iterations to direct assignments`);
		return true;
	}

	/**
	 * 部分优化循环（减少循环次数）
	 * @param {ASTNode} loopNode - 循环节点
	 * @param {string} loopVariable
	 * @param {number} totalIterations - 总迭代次数
	 * @returns {boolean} - 是否进行了优化
	 * @remark This is manually adjusted !
	 * @remark The function collectModifiedVariables() should be actually collectModifiedVariablesInLoop()
	 * @remark This function is currently not widely used
	 * @todo This might not be useful for WHILE loops !
	 * @todo The variables to collect might be more than loop variables themselves
	 */
	partiallyOptimizeLoop(loopNode, loopVariable, totalIterations) {
		if (!totalIterations || totalIterations <= 1) return false;
		
		// 获取当前作用域路径
		const scopePath = this.getCurrentScopePath();
		const localConstants = this.localConstants.get(scopePath);
		
		// 收集循环中修改的变量
		const modifiedVars = this.collectModifiedVariablesInLoop(loopNode);
		
		// 找到第一个有副作用的迭代
		const firstSideEffectIteration = loopNode.getAttribute('simulatedIterations');
		
		if (firstSideEffectIteration === 0) {
			// 第一轮就有副作用，不能优化
			return false;
		}
		
		// TODO: In fact, it might be because of UNEXPECTED CONDITION CHANGE INSIDE THE LOOP!
		/*
		if (firstSideEffectIteration >= totalIterations) {
			// 所有迭代都没有副作用，可以完全优化
			// Debug:
			console.log('unexpected side effect call');
			return this.fullyOptimizeDeterministicLoop(loopNode, totalIterations);
		}
		*/
		// 部分优化：展开没有副作用的部分，保留有副作用的部分
		const newLoopState = this.partiallyUnrollLoop(loopNode, loopVariable, totalIterations, firstSideEffectIteration, modifiedVars);
		this.markLoopAsPotentiallyWithSideEffects(loopNode);
		return newLoopState;
	}


	/**
	 * 部分展开循环
	 * @param {ASTNode} loopNode - 循环节点
	 * @param {string} loopVariable - The loop index variable
	 * @param {number} totalIterations - 总迭代次数
	 * @param {number} firstSideEffect - 第一个有副作用的迭代索引
	 * @param {Set<{varName: string, scope: Scope}>} modifiedVars - 修改的变量集合
	 * @returns {boolean} - 是否进行了优化
	 * @remark There are adjustements done manually to adapt to existing code
	 */
	partiallyUnrollLoop(loopNode, loopVariable, totalIterations, firstSideEffect, modifiedVars) {
		const indexAtSideEffect = loopNode.getAttribute('simulatedTermination');	// This is a value
		
		// 创建替换语句
		const replacementStatements = [];
		
		// 对于for循环，保留初始化部分
		if (loopNode.type === 'ForStatement' && loopNode.init) {
			if (loopNode.init.type === 'VariableDeclaration') {
				replacementStatements.push(loopNode.init);
			} else if (loopNode.init.type === 'ExpressionStatement') {
				replacementStatements.push(loopNode.init);
			}
		}
		
		// 展开没有副作用的部分（通过直接赋值）
		if (firstSideEffect > 0) {
			
			modifiedVars.forEach(varInfo => {
				if (varInfo === 'unrecognized') {
					throw "Unexpected 'unrecognized' when partially unrolling loop!";
				}
				const varName = varInfo.varName;
				const scopePath = (varInfo.scope ?? this.currentScope).lookupScopeOf(varName).getPath();
				const localConstants = this.localConstants.get(scopePath);
				const value = localConstants.get(varName);
				const numericLiteral = ASTBuilder.numericLiteral(value);
				const identifier = ASTBuilder.identifier(varName);
				const assignmentExpr = ASTBuilder.assignmentExpression('=', identifier, numericLiteral);
				const exprStmt = new ASTNode('ExpressionStatement');
				exprStmt.addChild(assignmentExpr);
				replacementStatements.push(exprStmt);
			});
			
			/*
			// 计算无副作用迭代后的变量值
			const optimizedValues = this.calculateValuesAfterIterations(loopNode, firstSideEffect, modifiedVars);
			
			// 为每个变量创建赋值语句
			for (const [varName, value] of optimizedValues) {
				const numericLiteral = ASTBuilder.numericLiteral(value);
				const identifier = ASTBuilder.identifier(varName);
				const assignmentExpr = ASTBuilder.assignmentExpression('=', identifier, numericLiteral);
				const exprStmt = new ASTNode('ExpressionStatement');
				exprStmt.expression = assignmentExpr;
				replacementStatements.push(exprStmt);
			}
			*/
			this.logOptimization(`Partially unrolled loop: ${firstSideEffect} side-effect-free iterations converted to direct assignments`);
		}
		
		// 修改原循环，减少迭代次数
		// 需要创建一个新的循环，执行剩余的有副作用迭代
		let modifiedLoop;
		if (loopNode.type === 'ForStatement') {
			modifiedLoop = this.createModifiedForLoop(loopNode, loopVariable, indexAtSideEffect);
		} else {
			modifiedLoop = this.createModifiedWhileLoop(loopNode, loopVariable, indexAtSideEffect);
		}
		
		if (modifiedLoop) {
			replacementStatements.push(modifiedLoop);
		}
		
		
		// 创建替换节点
		let replacementNode;
		if (replacementStatements.length === 0) {
			replacementNode = null;
		} else if (replacementStatements.length === 1) {
			replacementNode = replacementStatements[0];
		} else {
			const compoundStmt = ASTBuilder.compoundStatement();
			compoundStmt.statements = replacementStatements;
			replacementStatements.forEach(stmt => {
				stmt.parent = compoundStmt;
			});
			replacementNode = compoundStmt;
		}
		replacementStatements.forEach(stmt => {
			stmt.scope = loopNode.scope;
		});
		
		// 替换原循环
		this.replaceNode(loopNode, replacementNode);
		return true;
	}

	/**
	 * 创建修改后的for循环（减少迭代次数）
	 * @param {ASTNode} originalLoop - 原始循环
	 * @param {number} completedIterations - 已完成的迭代次数
	 * @param {number} remainingIterations - 剩余迭代次数
	 * @returns {ASTNode} - 修改后的循环
	 * @remark <NOTICE> WE MUST DEAL WITH SPECIAL INITIALIZATIONS !!!
	 * @remark Warning: data types there are not considered, which may result in problems.
	 */
	createModifiedForLoop(originalLoop, loopVariable, newInitValue) {
		// 复制原始循环
		const typeReference = this.currentScope.lookup(loopVariable).type.type;
		const newLoop = new ASTNode('ForStatement');
		newLoop.init = originalLoop.init;
		newLoop.test = originalLoop.test;
		newLoop.update = originalLoop.update;
		newLoop.body = originalLoop.body;
		newLoop.scope = originalLoop.scope;
		// Shallow copy only!!!
		
		// 修改初始化部分：将循环变量设置为已完成的迭代后的值
		if (loopVariable) {
			const initValue = newInitValue;
			if (initValue !== undefined) {
				const numericLiteral = ASTBuilder.numericLiteral(newInitValue);
				const identifier = ASTBuilder.identifier(loopVariable);
				numericLiteral.dataType = typeReference;
				identifier.dataType = typeReference;
				const assignmentExpr = ASTBuilder.assignmentExpression('=', identifier, numericLiteral);
				numericLiteral.parent = assignmentExpr;
				identifier.parent = assignmentExpr;

				if (originalLoop.init.type === 'VariableDeclaration') {
					// 修改变量声明的初始值
					const newDeclarator = ASTBuilder.variableDeclarator(loopVariable);
					newDeclarator.initializer = numericLiteral;
					numericLiteral.parent = newDeclarator;
					newLoop.init.declarators = [newDeclarator];
					newDeclarator.parent = newLoop;
				} else if (originalLoop.init.type === 'ExpressionStatement') {
					// To be verified
					originalLoop.init.addChild(assignmentExpr);
					assignmentExpr.parent = originalLoop;
				} else {
					// 创建赋值表达式语句
					const exprStmt = new ASTNode('ExpressionStatement');
					exprStmt.addChild(assignmentExpr);
					newLoop.init = exprStmt;
					exprStmt.parent = newLoop;
				}
			}
		}
		
		newLoop.setAttribute('confirmedSideEffects', true);
		return newLoop;
	}

	/**
	 * 
	 * @param {WhileStatementNode} originalLoop 
	 * @param {string} loopVariable 
	 * @param {number} newInitValue 
	 * @remark Scheisse! Deepseek had an illusion and didn't implement this
	 */
	createModifiedWhileLoop(originalLoop, loopVariable, newInitValue) {
		const typeReference = this.currentScope.lookup(loopVariable).type.type;
		const clonedLoop = this.cloneAST(originalLoop);
		const packer = ASTBuilder.compoundStatement();
		const ident = ASTBuilder.identifier(loopVariable);
		const numeric = ASTBuilder.numericLiteral(newInitValue);
		const assigner = ASTBuilder.assignmentExpression('=', ident, numeric);
		ident.parent = assigner;
		numeric.parent = assigner;
		ident.dataType = typeReference;
		numeric.dataType = typeReference;
		packer.statements.push(assigner);
		packer.statements.push(originalLoop);
		assigner.parent = packer;
		packer.scope = ident.scope = numeric.scope = assigner.scope = originalLoop.scope;
		originalLoop.parent = packer;
		originalLoop.setAttribute('confirmedSideEffects', true);
		return packer;
	}

	
	analyzeReturnStatement(node, info = null) {
		// 分析返回值表达式
		if (node.argument) {
			this.analyzeNode(node.argument, info);
		}
		
		// 标记当前函数有return语句
		if (this.currentScope && this.currentScope.astNode) {
			const funcName = this.currentScope.astNode.name;
			const funcInfo = this.functionInfo.get(funcName);
			if (funcInfo) {
				funcInfo.hasReturn = true;
			}
		}
		if (info && info.inFunction) {
			info.returnCount.record();
		}
	}

	analyzeBreakStatement(node, info = null) {
		// 标记在循环或switch中有break
		if (info && info.isLoop) {
			info.hasBreak = true;
		}
		if (info && info.optimizingLoop) {
			throw new BreakException(node);
		}
		// 也可以记录在其他结构中，如switch
	}

	analyzeContinueStatement(node, info = null) {
		// 标记在循环中有continue
		if (info && info.isLoop) {
			info.hasContinue = true;
		}
		if (info && info.optimizingLoop) {
			throw new ContinueException(node);
		}
	}

	/**
	 * Turn a content constant into the representation a type stores.
	 *
	 * `item_t` / `liquid_t` / `unit_t` / `block_t` are numeric ids, while
	 * `content_t` keeps the symbolic handle. Recording `@router` as the
	 * constant of a `block_t` was what made inlined reads and array elements
	 * compare a handle against an id.
	 *
	 * @param {any} value A value from `evaluateConstantExpression`
	 * @param {TypeInfo?} type The type that will hold it
	 * @returns {any}
	 */
	contentValueForType(value, type) {
		/*
		A `bool` constant is 0/1, whatever the initializer said: `bool b = 2;`
		tracks as 1, and a constant bool array stores 1 where the source had 2.
		*/
		if (type?.name === 'bool') {
			const number = this.numberOfTrackedValue(value);
			if (number !== null) return number !== 0 ? 1 : 0;
			if (typeof value === 'boolean') return value ? 1 : 0;
			return value;
		}
		/*
		`content_t` holds the HANDLE. A numeric value in that position is an
		id that still has to be converted with `lookup` at run time; folding it
		as a "known content constant" would store the number where the type
		expects a handle.
		*/
		if (type?.name === 'content_t') {
			return (value?.isBuiltinConstant === true) ? value : undefined;
		}
		if (value?.isBuiltinConstant !== true
			|| !SPECIAL_CONTENT_TYPES.includes(type?.name)) {
			return value;
		}
		const table = this.contentTable;
		if (!table) return value;
		for (const category of ['item', 'liquid', 'unit', 'block']) {
			const id = table.idOf(category, value.name);
			if (id !== undefined) return (id === null) ? value : id;
		}
		return value;
	}

	/**
	 * Whether copying between two types needs the content handle/id conversion.
	 *
	 * A plain alias (`cu = cu2`, `b = b2`) may share storage, but a `content_t`
	 * handle and a numeric id cannot: the value has to pass through `lookup` or
	 * `sensor @id`, so the variable must stay a real declaration.
	 *
	 * @param {TypeInfo?} left
	 * @param {TypeInfo?} right
	 * @returns {boolean}
	 */
	contentConversionBetween(left, right) {
		const l = left?.name ?? null;
		const r = right?.name ?? null;
		if (!l || !r) return false;
		const lContent = l === 'content_t';
		const rContent = r === 'content_t';
		const lSpecial = SPECIAL_CONTENT_TYPES.includes(l);
		const rSpecial = SPECIAL_CONTENT_TYPES.includes(r);
		return (lContent && rSpecial) || (lSpecial && rContent);
	}

	/**
	 * Whether a `bool` destination needs a value conversion from `right`.
	 *
	 * `bool b = i;` is NOT a storage alias: storing `i` into `b` has to
	 * normalise it to 0/1. Replacing later uses of `b` with `i` would skip
	 * that conversion (and a bool-typed variable could hold 2, 3, ...).
	 * A bool SOURCE is already 0/1, so `int i = b;` may still alias.
	 *
	 * @param {TypeInfo?} left The destination / declared type
	 * @param {TypeInfo?} right The source / alias target type
	 * @returns {boolean}
	 */
	boolConversionBetween(left, right) {
		return left?.name === 'bool' && right?.name !== 'bool';
	}

	// ! Manually adjusted !
	/**
	 * 
	 * @param {SymbolEntry} varSymbol 
	 * @param {*} value
	 * @param {boolean} doUpdate null: Record write count only; true: Try no side effect value; false: Label as with side effect
	 */
	/**
	 * Record that `varSymbol` is written, and how much we know about it.
	 *
	 * The third argument is one of the three evaluation states
	 * (`Optimizer.EVAL_*`), or the booleans that used to stand for them:
	 *
	 *   DEFINITE (true)  -- the value is known; it goes into the constant table.
	 *   TRACKED  (null)  -- only the WRITE is known: count it, but do not touch
	 *                       the constant table in either direction (leaving a
	 *                       stale constant would be wrong, deleting a good one
	 *                       would be pessimistic).
	 *   UNKNOWN  (false) -- nothing is reliable; drop whatever we thought we knew.
	 *
	 * A `value` of `null`/`undefined` means "the value is not known", which
	 * forces the pessimistic path even when the state is DEFINITE.
	 *
	 * @param {SymbolEntry} varSymbol
	 * @param {any} value The value written, or null/undefined if unknown
	 * @param {string|boolean?} [state] EVAL_DEFINITE / EVAL_TRACKED / EVAL_UNKNOWN
	 * @returns {void}
	 */
	addWrittenSymbol(varSymbol, value, state = Optimizer.EVAL_DEFINITE) {
		if (!varSymbol) return;
		/*
		A write to an array destroys whatever we knew about its elements: the
		subscript may be anything, and even a known one invalidates the rest.
		*/
		if (this.isFoldableArray(varSymbol)) this.invalidateConstantArray(varSymbol);
		// Accept the old `doUpdate` booleans: true -> DEFINITE, false -> UNKNOWN
		const resolved = this.resolveWriteState(state);
		const state_ = Optimizer;
		const valueKnown = (value != null && value != undefined);

		const varName = varSymbol.name;
		const scopePath = varSymbol.scope.getPath();
		const variableUses = this.variableUses.get(scopePath);
		const localConstants = this.localConstants.get(scopePath);

		if (!variableUses || !localConstants) return;

		/* ---- 1. The write itself is known, whatever the state ---- */
		const usage = variableUses.get(varName);
		if (usage) {
			usage.writes++;
			/*
			`canOptimize` gates whether a LATER READ of this variable may be
			folded to a constant, so it must be false whenever the value after
			this write is not actually known -- otherwise the read folds to a
			stale number and the program is silently miscompiled.

			That gives one rule per state, and each one is load-bearing:

			  DEFINITE + known value -> foldable; this is the ordinary case.
			  DEFINITE + unknown     -> not foldable; nothing to fold TO.
			  TRACKED  + known value -> foldable. A write whose occurrence is
			                         known but whose state is only "tracked"
			                         still carries a usable value.
			  TRACKED  + unknown     -> NOT foldable. This is the loop-body
			                         case, and it is the one that matters: if
			                         the flag survives here, a declaration
			                         inside a loop body is treated as
			                         foldable, its initialising store is
			                         dropped, and a later read of it takes
			                         whatever the register happened to hold.
			                         See t157_loop_local_init.c.
			  UNKNOWN               -> not foldable, always. Nothing about
			                         this write is reliable.

			Skipping the TRACKED case here (as `=== EVAL_DEFINITE` alone did)
			is what uninitialised the loop-local in t157 and looped forever in
			t10_big.
			*/
			if (resolved === state_.EVAL_UNKNOWN) {
				usage.canOptimize = false;
			} else {
				usage.canOptimize = valueKnown;
			}
		}

		// Record variable access in it
		if (this.currentFunction && this.functionInfo.has(this.currentFunction)) {
			const target = this.functionInfo.get(this.currentFunction);
			target.writtenVars.push(varSymbol);
		}

		/* ---- 2. What does this do to the constant table? ---- */
		if (resolved === state_.EVAL_TRACKED) {
			// Only the access is known: leave the constant table alone
			varSymbol.variableReferrer?.modify();
			return;
		}
		if (resolved === state_.EVAL_UNKNOWN || !valueKnown) {
			// The value is gone (or was never known): forget any constant
			localConstants.delete(varName);
			varSymbol.isConstant = false;
			varSymbol.constantValue = null;
			varSymbol.variableReferrer?.modify();
			return;
		}

		/* ---- 3. DEFINITE with a known value: record it ---- */
		let recorded = value;
		const varType = varSymbol.myType();
		/*
		`block_t b = @router` stores the content's numeric ID, so that is what
		a later read may be replaced with. Keeping the symbolic `@router`
		handle here made an inlined `(int)b` see a handle where the type says
		"number", and made `f(b)` pass a handle into an integral slot.
		*/
		recorded = this.contentValueForType(recorded, varType);
		if (recorded === undefined) {
			/*
			A content_t write whose value is only a numeric id is not a
			compile-time content handle: keep the conversion for run time.
			*/
			localConstants.delete(varName);
			varSymbol.isConstant = false;
			varSymbol.constantValue = null;
			varSymbol.variableReferrer?.modify();
			return;
		}
		if (this.semantic.isTypeCompatibleForAny(varType, ['int', 'long', 'unsigned', 'signed'], true)) {
			if (typeof recorded === 'number') recorded = Math.floor(recorded);
		}
		if (this.semantic.isSameType(varType, this.semantic.getTypeInfo('bool'))) {
			recorded = Boolean(recorded);
		}
		localConstants.set(varName, recorded);
		varSymbol.markAsConstant(recorded);
		varSymbol.variableReferrer?.modify();
	}

	/* ------------------------------------------------------------------ *
	 * Constant arrays
	 *
	 * An array whose every element is a compile-time constant, and that is
	 * never written again, can be folded at compile time just like a plain
	 * constant: `a[2]` becomes a number. The elements are kept per scope, and
	 * any write to the array (or taking its address) throws them away.
	 * ------------------------------------------------------------------ */

	/**
	 * The variable an lvalue ultimately refers to: `a` for `a`, `a` for `a[i]`
	 * and `a.b.c`, `p` for `*p`.
	 *
	 * @param {any} expr
	 * @returns {SymbolEntry?}
	 */
	baseSymbolOf(expr) {
		let current = expr;
		while (current) {
			if (current.type === 'Identifier') {
				return this.currentScope.lookup(current.name) ?? null;
			}
			if (current.type === 'MemberExpression') {
				current = current.children?.[0] ?? current.object ?? null;
				continue;
			}
			if (current.type === 'UnaryExpression' && current.operator === '*') {
				current = current.argument ?? null;
				continue;
			}
			return null;
		}
		return null;
	}

	/**
	 * @param {SymbolEntry} symbol
	 * @returns {string}
	 */
	constantArrayKey(symbol) {
		return `${symbol.scope.getPath()}|${symbol.name}`;
	}

	/**
	 * @param {SymbolEntry} symbol
	 * @returns {number[]?} The elements, or null when they are not known
	 */
	getConstantArray(symbol) {
		if (!symbol) return null;
		this.constantArrays = this.constantArrays ?? new Map();
		return this.constantArrays.get(this.constantArrayKey(symbol)) ?? null;
	}

	/**
	 * Remember the elements of an array.
	 * @param {SymbolEntry} symbol
	 * @param {any[]} values
	 * @returns {void}
	 */
	recordConstantArray(symbol, values) {
		if (!symbol || !Array.isArray(values) || values.length === 0) return;
		const elementType = this.constantArrayElementTypeOf(symbol);
		const normalized = values.map(value => this.contentValueForType(value, elementType));
		this.constantArrays = this.constantArrays ?? new Map();
		this.constantArrays.set(this.constantArrayKey(symbol), normalized);
	}

	/**
	 * The type of one element of a constant-tracked array.
	 * @param {SymbolEntry} symbol
	 * @returns {TypeInfo?}
	 */
	constantArrayElementTypeOf(symbol) {
		const type = symbol?.myType?.() ?? null;
		if (!type || type.kind !== 'array') return null;
		return this.semantic?.innermostArrayElementOf?.(type) ?? type.pointerTo ?? null;
	}

	/**
	 * Update ONE element of an array whose value we know.
	 *
	 * This is what makes `a[2] = 7;` followed by `print(a[2])` fold, instead of
	 * throwing the whole array away.
	 *
	 * @param {SymbolEntry} symbol
	 * @param {number} index
	 * @param {any} value
	 * @returns {void}
	 */
	writeConstantArrayElement(symbol, index, value) {
		const elements = this.getConstantArray(symbol);
		if (!elements) return;
		if (!Number.isInteger(index) || index < 0 || index >= elements.length) {
			// Out of bounds or not a constant: nothing can be assumed any more
			this.invalidateConstantArray(symbol);
			return;
		}
		if (value === undefined || value === null) {
			elements[index] = undefined;
			return;
		}
		elements[index] = this.contentValueForType(value,
			this.constantArrayElementTypeOf(symbol));
	}

	/**
	 * Whether every element of the array is known.
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	constantArrayComplete(symbol) {
		const elements = this.getConstantArray(symbol);
		if (!elements) return false;
		const length = this.arrayLengthOf(symbol);
		if (length > 0 && elements.length !== length) return false;
		return elements.every(item => item !== undefined && item !== null);
	}

	/**
	 * How many elements the array symbol has.
	 * @param {SymbolEntry} symbol
	 * @returns {number}
	 */
	arrayLengthOf(symbol) {
		const type = symbol.myType?.() ?? null;
		const sizes = (type && type.arraySize) ? type.arraySize : null;
		const asNumber = item => {
			if (item === null || item === undefined) return null;
			if (typeof item === 'number') return item;
			if (typeof item.value === 'number') return item.value;
			return null;
		};
		const list = Array.isArray(sizes) ? sizes : [sizes];
		const numbers = list.map(asNumber).filter(n => n !== null && n > 0);
		if (numbers.length > 0) return numbers.reduce((a, b) => a * b, 1);
		return type && type.size ? type.size : 0;
	}

	/**
	 * Promote arrays whose every element turned out to be a compile-time constant.
	 *
	 * After all the analysis rounds, an array may be left with a complete set of
	 * known elements -- because it was initialised with constants, or because
	 * every write to it could be folded (including writes that appeared inside an
	 * unrolled loop). Such an array IS a constant array, and is treated as one:
	 *
	 *  - its values are handed to the code generator, so a constant subscript
	 *    needs no memory access at all;
	 *  - when nothing writes to it at run time any more, it is stored the way a
	 *    `const` array is (a single encoded string instead of memory cells).
	 *
	 * An array that still has real `write` instructions is left in its current
	 * storage: it is the values that are known, not the array that is immutable.
	 *
	 * @returns {void}
	 */
	/**
	 * Turn one tracked constant into a number.
	 *
	 * @param {any} value
	 * @returns {number?} null when it is not a compile time number
	 */
	numberOfTrackedValue(value) {
		if (typeof value === 'number') return Number.isFinite(value) ? value : null;
		if (value && typeof value === 'object' && value.isBuiltinConstant && typeof value.name === 'string') {
			const table = this.contentTable;
			if (!table) return null;
			for (const category of ['item', 'liquid', 'unit', 'block']) {
				const id = table.idOf(category, value.name);
				if (id !== undefined) return (id === null) ? null : id;
			}
			return null;
		}
		if (typeof value === 'boolean') return value ? 1 : 0;
		return null;
	}

	finalizeConstantArrays() {
		if (!this.constantArrays || this.constantArrays.size === 0) return;
		const visit = scope => {
			if (!scope) return;
			(scope.getAllSymbols?.() ?? []).forEach(symbol => {
				if (!this.isFoldableArray(symbol)) return;
				if (!this.constantArrayComplete(symbol)) return;
				const elements = this.getConstantArray(symbol);
				if (!elements) return;
				symbol.isConstantArray = true;
				/*
				The tracked values are optimizer objects: a content constant such
				as `@lead` is `{isBuiltinConstant: ...}`, not a number. Turning an
				array into an encoded table needs real numbers, so translate (and
				when that is impossible, keep whatever the semantic pass recorded
				rather than overwriting it with garbage).
				*/
				const numbers = elements.map(v => this.numberOfTrackedValue(v));
				if (numbers.every(v => v !== null && Number.isFinite(v))) {
					symbol.arrayInitialValues = numbers;
				}
				if (!symbol.arrayHasRuntimeWrite) {
					/*
					Nothing writes to it any more, so it can live in the cheapest
					constant representation instead of in memory -- but `encoded`
					reads a base-57 string with the v150 string instructions, so
					below v150 the array keeps the layout the generator's
					conservative path picks (memory, or divided registers).
					*/
					const version = this.compiler?.config?.getAttribute('targetVersion') ?? 0;
					if (!symbol.requestedArrayImplementation && version >= 150) {
						symbol.requestedArrayImplementation = 'encoded';
						/*
						This is the compiler's choice, not an `array("encoded")`
						request. That distinction lets the generator use a
						formula for an arithmetic progression while an explicit
						request still has to produce a string table.
						*/
						symbol.arrayImplementationAuto = true;
					}
					symbol.isConst = true;
				}
			});
			scope.children?.forEach(visit);
		};
		visit(this.globalScope);
	}

	/**
	 * Forget the elements of an array: it has been written (or its address has
	 * been taken), so nothing about its contents is reliable any more.
	 * @param {SymbolEntry} symbol
	 * @returns {void}
	 */
	invalidateConstantArray(symbol) {
		if (!symbol) return;
		this.constantArrays = this.constantArrays ?? new Map();
		this.constantArrays.delete(this.constantArrayKey(symbol));
	}

	/**
	 * Whether an array symbol may be folded at compile time at all.
	 *
	 * Excluded are the arrays whose contents somebody else may change behind our
	 * back:
	 *  - `volatile` and `extern` are read and written by OTHER PROCESSORS, so
	 *    not even a single read can be folded -- `extern` says so explicitly;
	 *  - an array whose address is taken can be reached through a pointer we do
	 *    not track.
	 *
	 * A global array is allowed: it is only visible to this program. What makes
	 * it delicate is that any call may write it, so every call site throws the
	 * known contents away (see `analyzeFunctionCall`).
	 *
	 * @param {SymbolEntry} symbol
	 * @returns {boolean}
	 */
	isFoldableArray(symbol) {
		if (!symbol) return false;
		const type = symbol.myType?.() ?? null;
		if (!type || type.kind !== 'array') return false;
		/*
		A remote target is written by the OTHER processor, which this program
		cannot see -- so its elements are never known constants.
		*/
		if (symbol.isVolatile || symbol.isExtern || symbol.isRemoteTarget) return false;
		if (this.isSharedSymbol(symbol) || symbol.isNoInit === true) return false;
		if (symbol.isAddressed) return false;
		/*
		Passed to a function: the callee may write into it at any time, so its
		contents are not known constants any more.
		*/
		if (symbol.arrayEscapes === true) return false;
		return true;
	}

	/**
	 * Normalise the third argument of `addWrittenSymbol` into an evaluation
	 * state, accepting the legacy booleans.
	 *
	 * @param {string|boolean?} state
	 * @returns {string}
	 */
	resolveWriteState(state) {
		const state_ = Optimizer;
		if (state === true) return state_.EVAL_DEFINITE;
		if (state === false) return state_.EVAL_UNKNOWN;
		if (state === null || state === undefined) return state_.EVAL_TRACKED;
		return state;
	}

	addWriteForCurrentScope(varName, noSideEffectValue, doUpdate = true) {
		const varSymbol = this.currentScope.lookup(varName);
		// Manually changed (30 Sept.)
		this.addWrittenSymbol(varSymbol, noSideEffectValue, this.resolveWriteState(doUpdate));
	}

    // =============== 作用域优化 ===============

	// New feature added in 2. conv
	/**
	 * @param {Scope} scope 
	 * @bug Too many loops!
	 */
    optimizeScope(scope) {
        const scopePath = scope.getPath();
        const variableUses = this.variableUses.get(scopePath) || new Map();
        const localConstants = this.localConstants.get(scopePath) || new Map();

        // 1. 删除无用变量
        //this.removeUnusedVariablesInScope(scope, variableUses);
        
        // 2. 常量传播 -- Done in normal analyses now!
        this.constantPropagationInScope(scope, localConstants);
        
        // 3. 控制流优化（使用分析阶段收集的信息）-- Already done!
		//this.optimizeControlFlowInScope(scope);	// Not implemented
		
		// 4. 死代码消除 (Experimental)
		if (this.extraConfig.getAttribute('deleteDeadCode')) {
			this.deadCodeEliminationInScope(scope);
		}

		scope.children.forEach(child => this.optimizeScope(child));
    }

	/**
	 * 
	 * @param {string | SymbolEntry} varName 
	 */
	variableCanBeRemoved(varName) {
		let symbol = varName;
		if (typeof varName === 'string') {
			symbol = this.currentScope.lookup(varName);
		} else {
			varName = symbol.name;
		}
		if ((!symbol) || (!symbol.scope) || (symbol.myType().kind === 'function')) {
			return false;
		}
		const varState = this.variableUses.get(symbol.scope.getPath()).get(varName);
		const varOk = varState && (varState.reads == 0 && varState.canOptimize);
		/*
		A remote target is only mentioned by `remote(...)`, which is consumed in
		the semantic pass -- so it looks unused here, while the other processor
		does read it.
		*/
		/*
		A name-based struct pointer looks unused: the members are reached as
		`p.m` registers, so nothing ever reads `p` itself. Removing the
		declaration would drop the instructions that STORE those names, leaving
		every member pointing at an undefined register.
		*/
		if (symbol.addressedByName === true) return false;
		/*
		`&q.data` names a member register of a register struct, so q itself
		looks unused; removing it would drop the storage of every member and
		leave the name pointer pointing at registers nothing writes.
		*/
		if (symbol.memberAddressedByName === true) return false;
		/*
		A VLA bound is evaluated in generated code, so the optimizer's ordinary
		read counting cannot see the use. Keep the referenced symbol alive.
		*/
		if (symbol.usedByVlaDimension === true) return false;
		/*
		A `remote` variable is an import of another processor's state: writing it
		IS the side effect (the other processor sees it), even when this program
		never reads it back. Deleting the write would delete the message.
		*/
		if (symbol.isRemote) return false;
		return  (!symbol.isVolatile) && (!symbol.isExtern) && (!symbol.isStatic) && (!symbol.isPersistent)
			&& (!symbol.isAddressed) && (!symbol.isRemoteTarget)
			&& (!this.isSharedSymbol(symbol)) && symbol.isNoInit !== true && varOk;
	}

	/**
	 * 
	 * @param {Scope} scope 
	 * @param {Object} variableUses 
	 * @bug Maybe unused
	 */
    removeUnusedVariablesInScope(scope, variableUses) {
        const symbols = scope.getAllSymbols();
        
        symbols.forEach(symbol => {
            if (symbol.kind !== 'variable') return;
			if (symbol.isPointer()) return;
			if (!this.variableCanBeRemoved(symbol)) return;
            
            const usage = variableUses.get(symbol.name);
            if (!usage) return;
            
            // 检查变量是否被使用
            const isUsed = usage.reads > 0 || usage.writes > 1;	// Initialization is not considered!!!
            const hasSideEffects = this.hasSideEffects(usage.node);
            
            if (!isUsed && !hasSideEffects) {
                // 标记为可删除
                symbol.canBeEliminated = true;
                symbol.isDead = true;
                
                // 从AST中删除变量声明
                const astNode = usage.node;
                if (astNode && astNode.parent) {
                    this.removeNodeFromParent(astNode);
                    this.modified = true;
                    this.logOptimization(`Removed unused variable '${symbol.name}' in scope ${scope.getPath()}`);
                }
            }
        });
    }

	/**
	 * 
	 * @param {Scope} scope 
	 * @param {Map<string, any>} localConstants 
	 */
    constantPropagationInScope(scope, localConstants) {
        if (!scope.astNode) return;
        this.currentScope = scope;
        // 遍历作用域内的所有节点，传播常量
        this.traverseAndReplaceConstants(scope.astNode, localConstants);
    }

	/**
	 * 
	 * @param {number | boolean | string | extBuiltinConstant} value 
	 * @returns 
	 */
	getLiteral(value) {
		if (typeof value === 'number' || typeof value === 'boolean') {
			const result = ASTBuilder.numericLiteral(value);
			result.dataType = this.typeTable.get('int');
			return result;
		} else if (typeof value === 'string') {
			const result = ASTBuilder.stringLiteral(value);
			result.dataType = this.typeTable.get('char');
			return result;
		} else if (value == null) {
			// Rarely used
			console.log("Note: getting null literal");
			const result = ASTBuilder.nullLiteral();
			result.dataType = this.typeTable.get('null_t');
			return result;
		} else if (typeof value === 'object') {
			if (value.isBuiltinConstant) {
				const result = ASTBuilder.identifier(value.name);
				result.dataType = this.typeTable.get('content_t');
				return result;
			} else {
				return null;
			}
		} else {
			return null;
		}
	}

	/**
	 * Determine whether the node is literal.
	 * @param {ASTNode} node
	 * @returns {boolean} 
	 */
	isLiteralNode(node) {
		const literalTypes = ['NumericLiteral', 'StringLiteral', 'CharacterLiteral', 'NullLiteral'];
		if (literalTypes.includes(node.type)) return true;
		if (node.type === 'Identifier' && node.name[0] === '@' && !this.semantic.specialTypes[node.name]) return true;
		return false;
	}

	/**
	 * Whether the VALUE of this expression is thrown away by its parent.
	 *
	 * `a++;` and `for (...; ...; a++)` only need the write; `b = a++;` uses the
	 * value too, so the operand is a real read.
	 *
	 * @param {ASTNode} node
	 * @returns {boolean}
	 */
	isDiscardedValue(node) {
		const parent = node?.parent ?? null;
		if (!parent) return false;
		if (parent.type === 'ExpressionStatement') return true;
		if (parent.type === 'ForStatement' && parent.update === node) return true;
		return false;
	}

	/**
	 * @param {IdentifierNode} node
	 * @returns {boolean}
	 */
	isLeftValueIdentifier(node) {
		if (node.parent) {
			if (node.parent.type === 'AssignmentExpression' && node.parent.left === node) return true;
			if (node.parent.type === 'MemberExpression' && node.parent.children[0] === node) return true;
			if (node.parent.type === 'VariableDeclarator' || node.parent.type === 'Declarator') {
				if (node !== node.parent.initializer) return true;
			}
			if (node.parent.type === 'UnaryExpression'
				&& ['&', '++', '--'].includes(node.parent.operator)) return true;
		}
		return false;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 */
	replaceAliasAt(node) {
		switch (node.type) {
			case 'Identifier':
				if (this.isLeftValueIdentifier(node)) break;
				const symbol = this.currentScope.lookup(node.name);
				if (symbol && symbol.variableReferrer.parent) {
					/*
					Never replace through a value conversion. `bool b = i;`
					stores a normalised 0/1 in `b`, so using `i` in place of
					`b` would keep the raw int. A bool source is safe (it is
					already 0/1), so `int i = b;` may still alias.
					*/
					let linker = symbol.variableReferrer;
					while (linker.parent) linker = linker.parent;
					const targetType = linker.entry?.myType?.() ?? null;
					if (this.boolConversionBetween(symbol.myType?.(), targetType)) break;
					const target = symbol.variableReferrer.getName();
					console.log(`Replaced identifier for shrunk expression as:`,target,`at:`,node);
					node.setAttribute('originalName', node.name);
					node.setAttribute('originalSymbol', symbol);
					// node.setAttribute('performedReplacement', target);
					node.name = target;
					node.symbol = symbol.variableReferrer.parent.entry ?? node.symbol;
					// node.setAttribute('candidateRemoval', 2);
					// symbol.variableReferrer.registerCandidate(node);
					this.modified = true;				// This creates only candidate removal
					return true;
				}
		}
		return false;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {Map<string, any>} constants 
	 * @param {Set<SymbolEntry> | "strict"} restrictions
	 * Currently not tracking whether the node self is deleted.
	 */
	replaceConstantsAt(node, constants, restrictions = null) {
		if (!node) return false;
        // Maybe not numeric?
		let rightConstValue, modified = false;
        switch (node.type) {
            case 'Identifier':
				if (this.isLeftValueIdentifier(node)) break;
				/**
				 * @type {SymbolEntry?}
				 */
				const symbol = node.symbol;
				if (symbol && !this.isSharedSymbol(symbol)
						&& (!(symbol.isAddressed || symbol.isExtern || symbol.isVolatile))
						&& ((!( symbol.isGlobal || (restrictions && (restrictions === 'strict' || restrictions.has(symbol))) ))
						 || (symbol.isConst && symbol.type !== 'parameter'))) {
					const constValue = constants.get(node.name);
					/*
					The value must come from THIS symbol's own constant, not a
					same-named one in an enclosing scope: the map is keyed by
					name, and a shadowed loop variable would otherwise be folded
					to the OUTER variable's value (docs/OPEN_WORK.md 7.2).
					*/
					if (constValue !== undefined && symbol.isConstant) {
						// 替换为常量值
						console.log(`Prepare to replaced identifier as:`,constValue,`at:`,node);
						const replacement = this.getLiteral(constValue);
						replacement.location = node.location;
						replacement.dataType = node.dataType;
						this.replaceNode(node, replacement);
						modified = true;
						break;
					}
				}
                // Still possible to match aliases
				modified = modified || this.replaceAliasAt(node);
                break;
                
			case 'MemberExpression': {
				/*
				`a[3]` where every element of `a` is known becomes a literal --
				the array version of constant folding. Never on the left of an
				assignment: there the subscript is a destination, not a value.
				*/
				if (!node.getAttribute || !node.getAttribute('computed')) break;
				const owner = node.parent ?? null;
				const isTarget = owner && (
					(owner.type === 'AssignmentExpression' && owner.left === node) ||
					(owner.type === 'BinaryExpression' && owner.operator.includes('=')
						&& !['==', '!=', '>=', '<=', '>', '<'].includes(owner.operator) && owner.left === node));
				if (!isTarget) {
					const elementValue = this.evaluateConstantExpression(node);
					if (elementValue !== undefined) {
						const replacement = this.getLiteral(elementValue);
						replacement.location = node.location;
						replacement.dataType = node.dataType;
						this.replaceNode(node, replacement);
						modified = true;
						break;
					}
				}
				// The subscript itself may still contain constants
				const subscriptNode = node.children ? node.children[1] : null;
				if (subscriptNode) modified = this.replaceConstantsAt(subscriptNode, constants, restrictions) || modified;
				break;
			}
            case 'BinaryExpression': {
                // 常量折叠
                const leftValue = this.evaluateConstantExpression(node.left);
                const rightValue = this.evaluateConstantExpression(node.right);
				const isAssignment = node.operator.includes('=') && node.operator !== '==' && node.operator !== '!=' && node.operator !== '>=' && node.operator !== '<=';
				let folded = false;
				/*
				Never fold an assignment to a bare value: the store itself is
				the point. (The expression's VALUE is the right hand side, but
				replacing it with a literal would delete the write.)
				*/
				if (!isAssignment) {
					/*
					Evaluate the whole node, not just the two operands: that is
					what gives `&&` / `||` their lazy value, and it also keeps
					`0 && (x = 5)` foldable while refusing `(x = 5) && 0`.
					*/
					const result = this.evaluateConstantExpression(node);
					if (result !== undefined && this.isSafeConstantReplacement(node)) {
						const replacement = this.getLiteral(result);
						replacement.location = node.location;
						replacement.dataType = node.dataType;
						this.replaceNode(node, replacement);
						modified = true;
						folded = true;
					}
				}

				if (!folded) {
					if (isAssignment) {
						// Only the right hand side is a value here.
						if (!this.isLiteralNode(node.right) && rightValue !== undefined
							&& this.isSafeConstantReplacement(node.right)) {
							const replacement = this.getLiteral(rightValue);
							if (replacement) replacement.dataType = node.right.dataType;
							this.replaceNode(node.right, replacement);
						}
					} else {
						if (!this.isLiteralNode(node.left) && leftValue !== undefined
							&& this.isSafeConstantReplacement(node.left)) {
							console.log(`Replacing binary expression left`,node.left,`with value`,leftValue);
							const replacement = this.getLiteral(leftValue);
							if (replacement) replacement.dataType = node.left.dataType;
							this.replaceNode(node.left, replacement);
						}
						if (!this.isLiteralNode(node.right) && rightValue !== undefined
							&& this.isSafeConstantReplacement(node.right)) {
							console.log(`Replacing binary expression right`,node.right,`with value`,rightValue);
							const replacement = this.getLiteral(rightValue);
							if (replacement) replacement.dataType = node.right.dataType;
							this.replaceNode(node.right, replacement);
						}

						// 代数简化
						this.simplifyBinaryExpression(node, leftValue, rightValue);
					}
				}

                break;
			}
                
            case 'UnaryExpression':
                const argValue = this.evaluateConstantExpression(node.argument);
                if (!this.isLiteralNode(node.argument) && argValue !== undefined
					&& this.isSafeConstantReplacement(node.argument)) {
                    const result = this.evaluateUnaryOperation(node.operator, argValue);
                    if (result !== undefined) {
						console.log(`Replacing unary expression`,node,`with value`,result);
                        const replacement = this.getLiteral(result);
                        replacement.location = node.location;
						replacement.dataType = node.dataType;
                        this.replaceNode(node, replacement);
                        modified = true;
                    }
                }
                break;
                
            case 'IfStatement':
                const testValue = this.evaluateConstantExpression(node.test);
                /*
                Pruning the branch must not skip what the condition does. A
                condition like `(x = 5)` is constant, but replacing the whole
                statement with a branch would lose the assignment.
                */
                if (testValue !== undefined && this.isSafeConstantReplacement(node.test)) {
                    if (testValue) {
                        // 条件为真，只保留then分支
                        this.replaceNode(node, node.consequent);
						console.log(`Optimizing always-true if statement`);
                    } else {
                        // 条件为假，只保留else分支（如果有）
                        this.replaceNode(node, node.alternate || null);
						console.log(`Optimizing always-false if statement`);
                    }
                    modified = true;
                }
                break;
                
            case 'WhileStatement':
                const whileTestValue = this.evaluateConstantExpression(node.test);
                if (whileTestValue !== undefined && !whileTestValue
					&& this.isSafeConstantReplacement(node.test)) {
                    // 条件为假的while循环，直接删除
                    this.replaceNode(node, null);
                    modified = true;
					break;
                }
                break;
			
			case 'AssignmentExpression':
				// It is possible that assign value is given a constant
				rightConstValue = this.evaluateConstantExpression(node.right);
				if (!this.isLiteralNode(node.right) && rightConstValue != null
					&& this.isSafeConstantReplacement(node.right)) {
					// This is a constant, add it into constant set
					console.log(`Optimzing assignment expression right`,node.right);
					const replacement = this.getLiteral(rightConstValue);
					if (replacement) replacement.dataType = node.right.dataType;
					this.replaceNode(node.right, replacement);
				} else {
					// Consider removal
					// this.replaceConstantsAt(node.right, constants);
					return false;
				}
				break;
			
			case 'VariableDeclarator':
			case 'Declarator':
				if (node.initializer) {
					rightConstValue = this.evaluateConstantExpression(node.initializer);
					if (!this.isLiteralNode(node.initializer) && rightConstValue != null
					&& this.isSafeConstantReplacement(node.initializer)
					&& !(typeof rightConstValue === 'object' && rightConstValue.isBuiltinConstant && rightConstValue.category === 'unknown')) {
						// This is a constant, add it into constant set
						console.log(`Optimzing assignment expression right`,node.initializer);
						const replacement = this.getLiteral(rightConstValue);
						if (replacement) replacement.dataType = node.initializer.dataType;
						this.replaceNode(node.initializer, replacement);
					} else {
						// Consider removal
						// this.traverseAndReplaceConstants(node.initializer, constants);
						return false;
					}
				} else {
					return false;
				}
				
				break;

			case 'CompoundStatement':
				// Too stupid:
				break;
				// node.statements.forEach(stmt => this.traverseAndReplaceConstants(stmt, constants));
			default:
				break;
		}
		if (modified) {
			this.modified = true;
			return true;
		}
		return false;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {boolean} [currentOnly=false] 
	 * @param {Set<variableModification>?} [restriction] 
	 */
	replaceConstantAtPresent(node, currentOnly = false, restriction = new Set()) {
		let constants = new Map();
		let scope = this.currentScope;
		while (scope) {
			const scopePath = scope.getPath();
			scope.getAllSymbols().forEach(symb => {
				if (symb.isConstant && !constants.has(symb.name)) {
					constants.set(symb.name, symb.constantValue);
				}
			});
			// if (currentOnly) break;
			scope = scope.parent;
		}
		/**
		 * @type {Set<SymbolEntry?>}
		 */
		const restrictive = new Set([...restriction].map(val => val.symbol));
		/**
		 * @type {Set<SymbolEntry?> | 'strict' | null}
		 */
		this.restrictiveVariables = currentOnly ? 'strict' : restrictive;
		return this.replaceConstantsAt(node, constants, this.restrictiveVariables);
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {Map<string, any>} constants 
	 * No bug because only inside current scope (but time complexity might be a problem)
	 */
    traverseAndReplaceConstants(node, constants) {
        
		if (!node) return;
		let replaced = false;

		/**
		 * 
		 * @param {ASTNode} nodeTarget 
		 * @param {ASTNode} sideTarget 
		 */
		const tryReplacing = (nodeTarget, sideTarget) => {
			if (sideTarget && this.hasSideEffects(sideTarget)) {
				const expr = new ASTNode('ExpressionStatement', sideTarget.location);
				expr.addChild(sideTarget);
				sideTarget.parent = expr;
				expr.parent = nodeTarget.parent;
				this.replaceNode(nodeTarget, expr);
				console.log(`[ScopeOp Stage] reserving side effect expression`,expr);
			} else {
				this.replaceNode(nodeTarget, null);
			}
		};

		switch (node.type) {
			case 'VariableDeclarator':
			case 'Declarator':
				if (this.variableCanBeRemoved(node.name)) {
					console.log(`[ScopeOp Stage] Remove unused variable declarator:`,node);
					tryReplacing(node, node.initializer);
					replaced = true;
				}
				break;
			case 'AssignmentExpression':
				if (node.left.type === 'Identifier' && this.variableCanBeRemoved(node.left.name)) {
					console.log(`[ScopeOp Stage] Remove unused assignment expression:`,node);
					tryReplacing(node, node.right);
					replaced = true;
				}
				break;
			case 'UnaryExpression':
				/*
				Only a DISCARDED update may be deleted as dead. The old check
				removed `a++` even when it was the initializer of another
				variable, turning `int b = a++;` into an uninitialised b (and
				then crashing in replaceNode when the initializer was nulled).
				*/
				if ((node.operator === '++' || node.operator === '--')
					&& this.isDiscardedValue(node)
					&& node.argument.type === 'Identifier' && constants.has(node.argument.name) && this.variableCanBeRemoved(node.argument.name)) {
					console.log(`[ScopeOp Stage] Remove unused assignment expression:`,node);
					this.replaceNode(node, null);
					replaced = true;
				}
				break;
		}
		if (replaced) return;
		// this.replaceConstantsAt(node, constants);
		this.further(node, ast => {
			/*
			Never cross a scope boundary here. This pass runs once per scope
			(`optimizeScope` -> `constantPropagationInScope`), with the
			`constants` map and `variableCanBeRemoved` lookups keyed to the
			SCOPE being optimized. Descending into a nested block would
			resolve every name against the enclosing scope's symbols: a
			shadowed loop variable would be matched against the outer one,
			its known constant value folded into the outer symbol, and the
			loop's own `i++` deleted as a dead write -- leaving an infinite
			loop (docs/OPEN_WORK.md 7.2). Every child scope is reached by its
			own `optimizeScope` pass, so stopping here loses nothing.
			*/
			if (ast && ast.scope && ast.scope !== this.currentScope) return;
			this.traverseAndReplaceConstants(ast, constants);
		});
    }

    deadCodeEliminationInScope(scope) {
		if (!scope.astNode) return;
		
		// 移除死代码
		if (this.removeDeadCode(scope.astNode)) {
			this.modified = true;
		}
		
		// 清理空的复合语句
		this.cleanupEmptyStatements(scope.astNode);
	}

    // =============== 全局优化 ===============

    collectGlobalInfo() {
        this.functionCallGraph.clear();
        this.functionInfo.clear();
        
        // 从全局作用域开始收集函数信息
        this.collectFunctionInfoFromScope(this.globalScope);
    }

    collectFunctionInfoFromScope(scope) {
        // 收集当前作用域的函数
        const symbols = scope.getAllSymbols();
        symbols.forEach(symbol => {
            if (symbol.kind === 'function' && symbol.scope.astNode) {
                const funcNode = symbol.owningScope ? symbol.owningScope.astNode : symbol.scope.astNode;
                this.functionInfo.set(symbol.name, {
                    calls: 0,
                    hasSideEffects: false,
                    isDefinition: funcNode.body !== null,
                    isInline: funcNode.isInline || false,
					isAddressed: symbol.isAddressed,
					canInline: funcNode.body !== null,
                    node: funcNode,
                    scope: symbol.scope,
					writtenVarsUnknown: true,
					writtenVars: [],
					...this.estimateFunctionSize(funcNode)
                });	
            }
        });
        
        // 递归收集子作用域
        scope.children.forEach(childScope => {
            this.collectFunctionInfoFromScope(childScope);
        });
    }

	/**
	 * Drop the scope that belonged to a function just removed from the AST.
	 *
	 * `Scope.removeSymbol` drops the symbol only; the function's own scope
	 * stays in `globalScope.children`. Later rounds walk the scope tree
	 * separately from the AST, so leaving it there would keep the dead body
	 * visible to the analyses (and let `collectFunctionInfoFromScope` count it
	 * again).
	 *
	 * @param {any} funcNode
	 */
	removeScopeOfFunction(funcNode) {
		const prune = scope => {
			if (!scope) return;
			scope.children = (scope.children ?? []).filter(child => child?.astNode !== funcNode);
			scope.children.forEach(prune);
		};
		prune(this.globalScope);
	}

	// ! Has manual changes !
    removeUnusedFunctions() {
		/*
		An EMPTY call graph is a legitimate answer -- main calls nothing -- not
		a sign that the bodies have not been looked at. The scope analysis has
		already run, so treat it as "nothing else is reachable" and remove the
		rest. Returning early here kept every uncalled function alive, and the
		generator then emitted all of a header's helpers.
		*/
		const liveFunctions = this.liveFunctions ?? this.liveFunctionNames();
        
        // 删除未使用的函数定义
		// Manually use owningScope instead of scope
        const globalSymbols = this.globalScope.getAllSymbols();
		// Any change in this loop won't affect globalSymbols
        globalSymbols.forEach(symbol => {
            if (symbol.kind === 'function' && symbol.scope.astNode) {
                const funcName = symbol.name;
				if (symbol.owningScope) {
					const funcNode = symbol.owningScope.astNode;
                
					/*
					`main`, everything reachable from it, the addressed functions
					and the pragma handlers are live. `inline` is not a reason to
					keep a function: an uncalled inline helper is dead exactly
					like an ordinary one.
					*/
					if (funcName !== 'main' && 
						!liveFunctions.has(funcName) &&
						funcNode.body) {
						// For functions we use 'body (=== null)' instead of 'isDefinition'
						
						// Manually added: also remove symbols
						this.globalScope.removeSymbol(funcName);
						
						// 从AST中删除函数定义
						this.removeNodeFromParent(funcNode);
						this.removeScopeOfFunction(funcNode);
						this.modified = true;
						this.logOptimization(`Removed unused function '${funcName}'`);
						
					}
				}
                
            }
        });
    }

	/**
	 * Whether this expression (a loop condition or a for-update) contains a
	 * function call.
	 *
	 * @param {ASTNode?} node
	 * @returns {boolean}
	 */
	controlExpressionHasCall(node) {
		if (!node) return false;
		let found = false;
		const walk = n => {
			if (!n || typeof n !== 'object' || found) return;
			if (Array.isArray(n)) { n.forEach(walk); return; }
			if (n.type === 'FunctionCall') { found = true; return; }
			for (const key of ['children', 'test', 'update', 'argument', 'left', 'right',
				'expression', 'arguments', 'callee', 'consequent', 'alternate']) {
				const c = n[key];
				if (Array.isArray(c)) c.forEach(walk);
				else if (c && typeof c === 'object') walk(c);
			}
		};
		walk(node);
		return found;
	}

	/**
	 * Call nodes that sit in a loop's controlling position: the `test` of a
	 * while/for, or the `update` of a for.
	 *
	 * These decide how often the body runs. The loop simulator (`simulateLoop`)
	 * evaluates the condition to count iterations, but it does NOT re-run
	 * whatever the condition does -- so if a call with side effects were
	 * inlined there, the compiled loop would run it once per iteration while
	 * the simulation counted as if it never ran. Inlining at these positions is
	 * therefore simply not done.
	 *
	 * @returns {Set<ASTNode>}
	 */
	loopControlCallSites() {
		if (this._loopControlCallSites) return this._loopControlCallSites;
		/** @type {Set<ASTNode>} */
		const found = new Set();
		const isLoop = node => ['WhileStatement', 'DoWhileStatement', 'ForStatement']
			.includes(node?.type);
		const walk = (node, root) => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) { node.forEach(n => walk(n, root)); return; }
			if (isLoop(node)) {
				for (const field of ['test', 'update']) walk(node[field], node);
				walk(node.body, null);
				walk(node.init, null);
				return;
			}
			if (root && node.type === 'FunctionCall') {
				found.add(node);
				root.setAttribute('controlHasCall', true);
			}
			for (const key of ['children', 'statements', 'body', 'consequent', 'alternate',
				'test', 'init', 'update', 'expression', 'argument', 'left', 'right',
				'initializer', 'declarators', 'arguments', 'callee']) {
				const c = node[key];
				if (Array.isArray(c)) c.forEach(x => walk(x, root));
				else if (c && typeof c === 'object') walk(c, root);
			}
		};
		walk(this.ast, null);
		this._loopControlCallSites = found;
		return found;
	}

	/**
	 * Whether this call sits in a loop's controlling position, where inlining
	 * would break the loop computation.
	 *
	 * @param {ASTNode} callNode
	 * @returns {boolean}
	 */
	isLoopControlCall(callNode) {
		return this.loopControlCallSites().has(callNode);
	}

	/**
	 * `while (true) { ... }` -- a loop without a condition that names a
	 * variable. There is nothing to compute an iteration count from, so the
	 * body is simply simulated until it either hits a `break` or runs out of
	 * budget.
	 *
	 * Only attempted when the body is free of side effects, which the caller
	 * has already checked.
	 *
	 * @param {ASTNode} whileNode
	 * @param {any} info
	 * @returns {boolean}
	 */
	analyzeEndlessLoopForOptimization(whileNode, info) {
		if (this.containsSwitch(whileNode.body)) return false;
		const test = whileNode.test;
		// Only for a condition that is plainly true (or absent)
		if (test) {
			/*
			`true` may arrive as a keyword-like identifier, as `1`, or as
			something the constant folder already knows.
			*/
			const plainlyTrue = (test.type === 'Identifier' && test.name === 'true')
				|| (test.type === 'NumericLiteral' && test.value !== 0 && test.value !== null);
			const value = this.evaluateConstantExpression(test);
			const foldedTrue = (value !== undefined && value !== null && value !== 0 && value !== false);
			if (!plainlyTrue && !foldedTrue) return false;
		}
		const modifiedVars = this.collectModifiedVariablesInLoop(whileNode);
		// Pick any variable the body writes and whose value is known: it stands
		// in for the (missing) loop variable.
		let loopVarName = null, initValue = undefined;
		for (const varInfo of modifiedVars) {
			if (varInfo === 'unrecognized') return false;
			const scopePath = (varInfo.scope ?? this.currentScope.lookupScopeOf(varInfo.varName)).getPath();
			const value = this.localConstants.get(scopePath)?.get(varInfo.varName);
			if (value !== undefined) {
				loopVarName = varInfo.varName;
				initValue = value;
				break;
			}
		}
		if (!loopVarName) return false;

		const MAX_OPTIMIZE_ITERATIONS = 250;
		return this.runWhileSimulation(whileNode, loopVarName, initValue,
			{ comparisonOp: null, constValue: undefined },
			{ type: 'none', step: 0 }, MAX_OPTIMIZE_ITERATIONS, info,
			info && info.loopInitConstants);
	}

	/**
	 * Simulate a `while` loop and decide whether the result may be used.
	 *
	 * A `while` loop is flexible enough that a simulation which did NOT reach
	 * the end tells us nothing: the remaining rounds are exactly the ones we
	 * could not run. So when the simulation runs out of budget without the
	 * condition turning false, nothing is kept -- the loop is left as it was
	 * and the constants planted by the simulation are rolled back.
	 *
	 * @returns {boolean}
	 */
	runWhileSimulation(whileNode, loopVarName, initValue, conditionInfo, updateInfo,
		iterationCount, info, seedConstants = null) {
		whileNode.setAttribute('iterationCount', iterationCount);
		whileNode.setAttribute('iteration', {
			node: whileNode,
			type: 'while',
			varName: loopVarName,
			varInit: initValue,
			condition: conditionInfo,
			update: updateInfo,
			count: iterationCount,
			seedConstants: seedConstants,
			info: info
		});
		whileNode.setAttribute('canOptimize', true);
		if (info && info.noRunning) return true;
		if (!this.simulateLoop(whileNode, loopVarName, initValue, conditionInfo, updateInfo,
			iterationCount, info, seedConstants)) {
			whileNode.setAttribute('optimized', false);
			return false;
		}
		if (whileNode.getAttribute('simulationComplete') === false) {
			// Ran out of budget: keep the loop, forget the imagined values
			whileNode.setAttribute('optimized', false);
			whileNode.setAttribute('canOptimize', false);
			this.restoreLoopConstants(whileNode);
			return false;
		}
		whileNode.setAttribute('optimized', true);
		return true;
	}

	/**
	 * Rewrite every `for` loop into the `while` loop it means:
	 *
	 *     for (init; test; update) body
	 *   -->
	 *     init; while (test) { body; update; }
	 *
	 * Done once, before any analysis, so that the whole optimizer, the loop
	 * simulator and the generator only ever see one kind of loop. It also gets
	 * rid of the separate `for` code paths (whose `update` sits outside the
	 * body and is therefore easy to forget when the loop is replaced).
	 *
	 * A body containing `continue` is left alone: in a `for`, `continue` jumps
	 * to `update`, in a `while` it jumps to the test -- and there is no `goto`
	 * to repair that with.
	 */
	convertForLoopsToWhile() {
		if (this._forLoopsConverted) return;
		this._forLoopsConverted = true;
		let converted = 0;

		const containsContinue = (node, stopAt) => {
			let found = false;
			const walk = n => {
				if (!n || typeof n !== 'object' || found) return;
				if (Array.isArray(n)) { n.forEach(walk); return; }
				if (n.type === 'ContinueStatement') { found = true; return; }
				// A nested loop keeps its own `continue`
				if (n !== node && ['WhileStatement', 'ForStatement', 'DoWhileStatement'].includes(n.type)) return;
				for (const key of ['children', 'statements', 'body', 'consequent', 'alternate',
					'test', 'update', 'init', 'expression', 'argument', 'left', 'right']) {
					const c = n[key];
					if (Array.isArray(c)) c.forEach(walk);
					else if (c && typeof c === 'object') walk(c);
				}
			};
			walk(node);
			return found;
		};

		const scopeOf = node => node?.scope ?? node?.parent?.scope ?? this.globalScope;

		const walkStatements = node => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) { node.forEach(walkStatements); return; }

			// Depth first, so nested `for` loops are converted from the inside out
			for (const key of ['statements', 'body', 'consequent', 'alternate', 'functions']) {
				const c = node[key];
				if (Array.isArray(c)) c.forEach(walkStatements);
				else if (c && typeof c === 'object') walkStatements(c);
			}

			if (!Array.isArray(node.statements)) return;
			for (let i = 0; i < node.statements.length; i++) {
				const stmt = node.statements[i];
				if (!stmt || stmt.type !== 'ForStatement') continue;
				if (containsContinue(stmt.body ?? stmt)) {
					this.logOptimization(`Left a 'for' loop alone because its body uses 'continue'`);
					continue;
				}
				this.replaceForWithWhile(node, i, stmt, scopeOf);
				converted++;
			}
		};

		walkStatements(this.ast);
		// New scopes were introduced: make sure they get their constant tables
		if (converted > 0) this.modified = true;
	}

	/**
	 * Replace `statements[index]` (a ForStatement) with the equivalent
	 * `while` form.
	 *
	 * @param {ASTNode} holder the compound statement holding the loop
	 * @param {number} index
	 * @param {ASTNode} forNode
	 * @param {(node: ASTNode) => Scope} scopeOf
	 */
	replaceForWithWhile(holder, index, forNode, scopeOf) {
		const outerScope = scopeOf(forNode);
		const update = forNode.update;
		const body = forNode.body;

		// `body; update;` -- keep the body's own compound when there is one, so
		// that its scope (and any symbols in it) survive untouched.
		let newBody = body;
		if (body && body.type === 'CompoundStatement') {
			if (update) {
				const updStmt = new ASTNode('ExpressionStatement');
				updStmt.addChild(update);
				update.parent = updStmt;
				updStmt.parent = body;
				body.statements.push(updStmt);
			}
		} else {
			const compound = ASTBuilder.compoundStatement();
			if (body) { compound.statements.push(body); body.parent = compound; }
			if (update) {
				const updStmt = new ASTNode('ExpressionStatement');
				updStmt.addChild(update);
				update.parent = updStmt;
				updStmt.parent = compound;
				compound.statements.push(updStmt);
			}
			const bodyScope = new Scope(outerScope, 'l', compound, 'forbody');
			compound.scope = bodyScope;
			outerScope.children.push(bodyScope);
			newBody = compound;
		}

		/*
		`for (;;)` has no test at all, which is an INFINITE loop. The `while`
		it becomes must say so explicitly: a missing test is not the same as
		`true` to the code generator, which asks for the condition's type and
		crashes on a null node.
		*/
		const whileTest = forNode.test ?? ASTBuilder.numericLiteral(true);
		const whileNode = new WhileStatementNode(whileTest, newBody);
		whileNode.parent = holder;
		// A statement's scope is the one holding it (the `for` had the same)
		whileNode.scope = outerScope;
		if (newBody) newBody.parent = whileNode;
		whileTest.parent = whileNode;

		let replacement = whileNode;
		if (forNode.init) {
			const compound = ASTBuilder.compoundStatement();
			const initStmt = forNode.init.type === 'ExpressionStatement'
				? forNode.init
				: (() => {
					const st = new ASTNode('ExpressionStatement');
					st.addChild(forNode.init);
					forNode.init.parent = st;
					return st;
				})();
			initStmt.parent = compound;
			compound.statements.push(initStmt);
			whileNode.parent = compound;
			compound.statements.push(whileNode);
			const scope = new Scope(outerScope, 'l', compound, 'forinit');
			compound.scope = scope;
			outerScope.children.push(scope);
			compound.parent = holder;
			replacement = compound;
		}

		holder.statements[index] = replacement;
		this.modified = true;
	}

	/**
	 * Register that a function must not be inlined automatically.
	 *
	 * @param {string?} name null means "every function"
	 * @param {boolean} [soft=true] true when the request comes from
	 *        `#pragma noinline`, which the `inline` keyword outranks
	 */
	forbidAutoInline(name = null, soft = true) {
		const state = this.autoInlineForbidden;
		if (name === null) {
			if (soft) state.all = true;
			else state.allHard = true;
			return;
		}
		(soft ? state.soft : state.hard).add(name);
	}

	/**
	 * Whether automatic inlining of this function is allowed AT ALL.
	 *
	 * This is the "has anybody forbidden it" question. It says nothing about
	 * whether inlining is possible or worthwhile.
	 *
	 * @param {string} name
	 * @param {boolean} [declaredInline=false] whether `inline` was written
	 * @returns {boolean}
	 */
	autoInlineAllowed(name, declaredInline = false) {
		const state = this.autoInlineForbidden;
		if (state.allHard || state.hard.has(name)) return false;
		// An explicit `inline` outranks the pragma, but never a hard veto
		if (declaredInline) return true;
		if (state.all || state.soft.has(name)) return false;
		return true;
	}

	/**
	 * Apply the `#pragma noinline` requests of this program.
	 */
	applyNoInlinePragmas() {
		const config = this.optimizeConfig ?? {};
		if (config.noInlineAll === true) this.forbidAutoInline(null, true);
		for (const name of config.noInlineList ?? []) this.forbidAutoInline(name, true);
		/*
		The stack walkers jump to these with `set @counter`, so they must stay
		real functions: inlining them away would leave the jump with no target.
		*/
		for (const key of ['stackCheck', 'stackUnderflow']) {
			const handler = config[key];
			if (typeof handler === 'string' && handler) this.forbidAutoInline(handler, false);
		}
	}

	/**
	 * Whether inlining this function is POSSIBLE. Structure only: nothing here
	 * depends on whether it would be a good idea, and nothing depends on side
	 * effects -- moving a write from the function body to the call site is
	 * exactly what inlining means.
	 *
	 * @param {string} funcName
	 * @returns {boolean}
	 */
	canInlineFunction(funcName) {
		const info = this.functionInfo.get(funcName);
		if (!info) return false;
		if (funcName === 'main') return false;
		if (!info.node || !info.node.body) return false;
		/*
		A function with a `static` / `persistent` local owns one object per
		declaration. Inlining clones the body (and its scopes), which would
		create one object per call site: `static int s` then starts at 0 at
		each site. Keeping the function out of the inliner preserves the single
		object; the explicit `inline` keyword cannot override this hard veto.
		*/
		if (info.node.scope
			&& info.node.scope.recursivelyGetAllSymbols().some(s => s && (s.isStatic || s.isPersistent))) {
			return false;
		}
		/*
		A VLA function owns hidden runtime-length symbols and (later) dynamic
		frame state. Cloning its body would need per-instance copies of those
		symbols; keep it out of the inliner until that is implemented.
		*/
		if (info.node.scope
			&& info.node.scope.recursivelyGetAllSymbols().some(s =>
				s && ((s.kind === 'parameter' && s.myType?.()?.isVLA === true)
					|| s.isVLA === true || s.isVlaLength === true))) {
			return false;
		}
		// Reachable through a function pointer: the call sites are not all known
		if (info.isAddressed) return false;
		if (this.recuriveInfo?.has(funcName)) return false;
		// The body shape: no `return`, or a single one at the very end.
		// (No goto, so a `return` in the middle cannot be reproduced.)
		if (!info.canInline) return false;
		return true;
	}

	/**
	 * Whether the function is STRICTLY free of side effects, meaning a call to
	 * it may be deleted when the result is unused.
	 *
	 * Deliberately a separate question from `canInlineFunction`: a function that
	 * writes to a variable can be inlined perfectly well, it just cannot be
	 * thrown away.
	 *
	 * @param {string} funcName
	 * @returns {boolean}
	 */
	isStrictlyPureFunction(funcName) {
		const info = this.functionInfo.get(funcName);
		if (!info || !info.node || !info.node.body) return false;
		if (info.strictlyPure !== undefined) return info.strictlyPure;
		info.strictlyPure = !this.hasSideEffects(info.node.body, {
			inFunction: true,
			atFunction: info.node
		});
		return info.strictlyPure;
	}

	/**
	 * Whether inlining is worth the code it duplicates.
	 * @param {string} funcName
	 * @returns {boolean}
	 */
	worthInlining(funcName) {
		const info = this.functionInfo.get(funcName);
		if (!info || !info.node) return false;
		const paraSize = info.node.parameters ? (info.node.parameters.length ?? 0) : 0;
		/*
		One call site, or an explicit `inline`: do it. Otherwise compare the size
		of N copies of the body against keeping the function plus N calls.
		*/
		const inlineEstimate = (info.calls + paraSize) * info.size;
		const noInlineEstimate = (info.size + paraSize + 4 + (4 + paraSize) * info.calls);
		if (!(info.calls === 1 || info.isInline || inlineEstimate <= noInlineEstimate)) {
			return false;
		}
		const maxSize = this.compiler?.config?.getAttribute('maxInlineSize') ?? 25;
		const maxDepth = this.compiler?.config?.getAttribute('maxInlineDepth') ?? 5;
		if (info.size > maxSize && !info.isInline) return false;
		if (info.maxDepth > maxDepth) return false;
		return true;
	}

	// Has manual changes on 'isAddressed'
    inlineFunctions() {
		this.recuriveInfo = this.findRecursiveFunctions(this.functionCallGraph);
		this.applyNoInlinePragmas();
		// 收集适合内联的函数
		const inlineCandidates = [];

		this.functionInfo.forEach((info, funcName) => {
			if (!this.canInlineFunction(funcName)) return;
			if (!this.autoInlineAllowed(funcName, info.isInline === true)) return;
			if (!this.worthInlining(funcName)) return;
			inlineCandidates.push(funcName);
		});

		// 尝试内联候选函数
		inlineCandidates.forEach(funcName => {
			if (this.shouldInlineFunction(funcName)) {
				if (this.performFunctionInlining(funcName)) {
					// The AST moved: recompute which calls sit where
					this._loopControlCallSites = null;
					/*
					The body now sits in another function, under a different
					scope path, and next to different constants. Everything
					known about it was computed where it used to be, so ask for
					another round: `optimize()` re-runs the whole analysis while
					`modified` is set.
					*/
					this.modified = true;
				}
			}
		});
	}

	/**
	 * Walk every AST node once, following the visitor fields and children.
	 * `further` lists a node both as a named field and in `children`, so a
	 * plain recursive walk without a `seen` set visits children more than once.
	 */
	walkAstUnique(node, callee) {
		const seen = new Set();
		const visit = n => {
			if (!n || typeof n !== 'object' || seen.has(n)) return;
			seen.add(n);
			callee(n);
			this.further(n, child => visit(child));
		};
		visit(node);
	}

	removeStatementFromCompound(compound, stmt) {
		if (!compound?.statements || !stmt) return;
		const index = compound.statements.indexOf(stmt);
		if (index !== -1) compound.statements.splice(index, 1);
		if (Array.isArray(compound.children)) {
			const childIndex = compound.children.indexOf(stmt);
			if (childIndex !== -1) compound.children.splice(childIndex, 1);
		}
		stmt.parent = null;
		this.modified = true;
	}

	/**
	 * Inlining a value-style function such as `p = pid_step(p, err)` leaves
	 *
	 *     struct pid alias = p;   // copy-in
	 *     ... body writes alias.fields ...
	 *     p = alias;              // copy-out
	 *
	 * When the caller variable `p` is a safe local register struct and appears
	 * nowhere else in the inlined body, alias can be renamed to `p` and both
	 * whole-struct copies removed. This preserves the same field reads/writes
	 * in the same order; it just writes the caller variable directly.
	 *
	 * Kept deliberately narrow: simple identifier source/target, a flat
	 * register struct, no direct source use in the body, and alias only used as
	 * the base of a plain member access. Anything else keeps the copies.
	 */
	optimizeInlinedStructCopies() {
		const compounds = [];
		this.walkAstUnique(this.ast, node => {
			if (node.type === 'CompoundStatement' && Array.isArray(node.statements)) {
				compounds.push(node);
			}
		});
		for (const compound of compounds) {
			let changed = true;
			while (changed) {
				changed = false;
				if (this.optimizeInlinedStructCompound(compound)) {
					changed = true;
					this.modified = true;
				}
				if (this.coalesceInlinedResultLocal(compound)) {
					changed = true;
					this.modified = true;
				}
				if (this.coalesceResultIntoReadTarget(compound)) {
					changed = true;
					this.modified = true;
				}
				if (this.coalesceChainedInlineStruct(compound)) {
					changed = true;
					this.modified = true;
				}
			}
		}
	}

	/**
	 * Collapse a nested chain of inlined value-struct calls back into one
	 * in-place update of the caller target:
	 *
	 *     struct S a = T;
	 *     a.x = ...;
	 *     {
	 *         struct S b = a;
	 *         b.x = ...;
	 *         T = b;
	 *     }
	 *
	 * Every struct alias in the chain is unified with `T` only when the whole
	 * chain starts from `T`, ends at `T`, and every alias is used solely as a
	 * member base (plus the copy links being removed). Partial rewriting is
	 * never done: an intermediate copy that cannot be resolved to `T` keeps
	 * the entire chain unchanged.
	 */
	coalesceChainedInlineStruct(compound) {
		if (!compound?.getAttribute?.('throughInline')) return false;
		// Only the outermost inline wrapper sees the complete chain.
		for (let p = compound.parent; p; p = p.parent) {
			if (p.type === 'CompoundStatement' && p.getAttribute?.('throughInline')) return false;
		}

		const matchAssignment = stmt => {
			if (!stmt || stmt.type !== 'ExpressionStatement') return null;
			const expr = stmt.expression ?? stmt.children?.[0];
			if (!expr || expr.type !== 'AssignmentExpression' || expr.operator !== '=') return null;
			const target = expr.left;
			const returned = expr.right;
			if (!target || !returned || returned.type !== 'Identifier') return null;
			const targetPath = this.lvaluePathOf(target);
			if (!targetPath) return null;
			return { target, returned, targetPath };
		};
		const findTrailing = container => {
			const list = container?.statements;
			if (!Array.isArray(list) || !list.length) return null;
			const last = list[list.length - 1];
			const match = matchAssignment(last);
			if (match) return { stmt: last, container, ...match };
			if (last && last.type === 'CompoundStatement' && Array.isArray(last.statements)) {
				return findTrailing(last);
			}
			return null;
		};

		const found = findTrailing(compound);
		if (!found) return false;
		const { stmt: finalStmt, container: finalContainer, target: finalTarget, returned: finalReturned, targetPath } = found;
		const targetSymbol = targetPath.symbol;
		const resultSymbol = finalReturned.symbol;
		if (!targetSymbol || !resultSymbol || targetSymbol === resultSymbol) return false;
		if (!this.isSafeInlinedStructTarget(targetSymbol)) return false;

		const targetType = finalTarget.dataType ?? targetSymbol.myType?.() ?? null;
		if (!this.isPlainScalarStruct(targetType)) return false;

		// Every declaration inside this inline region, keyed by its symbol.
		// Statement parents can be stale after inlining cloned a block, so the
		// direct owning compound is recorded from the live statement lists.
		const containerByStatement = new Map();
		const declBySymbol = new Map();
		this.walkAstUnique(compound, node => {
			if (node.type === 'CompoundStatement' && Array.isArray(node.statements)) {
				for (const stmt of node.statements) containerByStatement.set(stmt, node);
				return;
			}
			if (!Array.isArray(node.declarators)) return;
			for (const declarator of node.declarators) {
				const symbol = declarator.scope?.symbols?.get(declarator.name)
					?? declarator.scope?.lookupCurrent?.(declarator.name)
					?? null;
				if (!symbol) continue;
				if (!declBySymbol.has(symbol)) {
					declBySymbol.set(symbol, { declarator, declStmt: node, symbol });
				}
			}
		});

		const group = new Map();
		const visiting = new Set();
		const addAlias = symbol => {
			if (!symbol) return false;
			if (symbol === targetSymbol) return true;
			if (group.has(symbol)) return true;
			if (visiting.has(symbol)) return false;
			if (!this.isSafeInlinedStructTarget(symbol)) return false;
			const declInfo = declBySymbol.get(symbol);
			if (!declInfo) return false;
			const { declarator } = declInfo;
			if (!declarator || declarator.initializer == null) return false;
			if (declarator.pointerDepth || (declarator.arrayDimensions?.length ?? 0) > 0) return false;
			const declaredType = declarator.dataType
				?? declarator.initializer?.dataType ?? symbol.myType?.() ?? null;
			if (!this.isPlainScalarStruct(declaredType)) return false;
			const sameType = this.semantic?.isSameType
				? this.semantic.isSameType(targetType, declaredType)
				: targetType === declaredType;
			if (!sameType) return false;

			const sourcePath = this.lvaluePathOf(declarator.initializer);
			if (!sourcePath || !sourcePath.symbol) return false;
			visiting.add(symbol);
			let sourceKind;
			if (sourcePath.symbol === targetSymbol) {
				if (!this.sameLvaluePath(sourcePath, targetPath)) {
					visiting.delete(symbol);
					return false;
				}
				sourceKind = 'target';
			} else {
				// A whole struct alias, never a member slice of one.
				if (sourcePath.path.length !== 0) {
					visiting.delete(symbol);
					return false;
				}
				if (!addAlias(sourcePath.symbol)) {
					visiting.delete(symbol);
					return false;
				}
				sourceKind = 'alias';
			}
			visiting.delete(symbol);
			group.set(symbol, {
				...declInfo,
				sourcePath,
				sourceKind,
				impliedByNode: sourcePath.root
			});
			return true;
		};

		if (!addAlias(resultSymbol) || !group.size) return false;
		let hasTargetSeed = false;
		for (const entry of group.values()) {
			if (entry.sourceKind === 'target') hasTargetSeed = true;
			if (entry.sourcePath.symbol !== targetSymbol && !group.has(entry.sourcePath.symbol)) return false;
		}
		if (!hasTargetSeed) return false;

		// Allowed whole-struct copy links are only the declarations/copy-out
		// that this pass removes.
		const allowedAliasSourceUses = new Set();
		for (const entry of group.values()) {
			if (entry.sourceKind !== 'alias') continue;
			const sourceEntry = group.get(entry.sourcePath.symbol);
			if (!sourceEntry) return false;
			// Remember the referenced alias Identifier node itself.
			allowedAliasSourceUses.add(entry.impliedByNode);
		}
		const allowedTargetSourceUses = new Set();
		for (const entry of group.values()) {
			if (entry.sourceKind === 'target') allowedTargetSourceUses.add(entry.impliedByNode);
		}
		const finalTargetRoot = targetPath.root;
		const toRewrite = [];
		let valid = true;
		this.walkAstUnique(compound, node => {
			if (!valid || node.type !== 'Identifier') return;
			const symbol = node.symbol;
			if (symbol === targetSymbol) {
				if (allowedTargetSourceUses.has(node) || node === finalTargetRoot) return;
				valid = false;
				return;
			}
			if (!group.has(symbol)) return;
			if (allowedAliasSourceUses.has(node) || node === finalReturned) return;
			const top = this.topMemberAccess(node);
			if (!top) { valid = false; return; }
			const owner = top.parent;
			if (owner && owner.type === 'UnaryExpression'
				&& ['++', '--', '&'].includes(owner.operator)) {
				valid = false;
				return;
			}
			toRewrite.push(node);
		});
		if (!valid || !toRewrite.length) return false;

		const removals = [];
		for (const entry of group.values()) {
			const declContainer = containerByStatement.get(entry.declStmt) ?? null;
			if (!declContainer) return false;
			removals.push({ entry, declContainer });
		}
		if (!(finalContainer.statements ?? []).includes(finalStmt)) return false;

		for (const node of toRewrite) {
			this.replaceAliasBaseWithPath(node, finalTarget);
		}

		for (const { entry, declContainer } of removals) {
			const { declarator, declStmt, symbol } = entry;
			if (declStmt.declarators.length === 1) {
				this.removeStatementFromCompound(declContainer, declStmt);
			} else {
				const di = declStmt.declarators.indexOf(declarator);
				if (di !== -1) declStmt.declarators.splice(di, 1);
				this.modified = true;
			}
			const scope = symbol.scope;
			if (scope?.symbols instanceof Map && scope.symbols.get(declarator.name) === symbol) {
				scope.symbols.delete(declarator.name);
			}
		}
		this.removeStatementFromCompound(finalContainer, finalStmt);
		this.removeDeadChainedStructWrites(compound, targetPath, targetType);
		return true;
	}

	/**
	 * Drop pure field writes inside a just-collapsed straight-line chain when a
	 * later write to the same leaf happens before any read of it. Example:
	 * `p.out = ...; p.out = ...;` where the first result is only an
	 * intermediate value. Anything with control flow, non-leaf writes or
	 * unknown reads is left untouched.
	 */
	removeDeadChainedStructWrites(compound, targetPath, targetType) {
		const leaves = this.collectStructLeafPaths(targetType, [], []);
		if (!leaves.length) return false;
		const pathKey = path => path.join('.');
		const leafKeys = new Set(leaves.map(pathKey));
		const sequence = [];
		let supported = true;
		const collect = container => {
			for (const stmt of container.statements ?? []) {
				if (!stmt) continue;
				if (stmt.type === 'CompoundStatement') {
					collect(stmt);
					continue;
				}
				if (['IfStatement', 'WhileStatement', 'ForStatement',
					'DoWhileStatement', 'SwitchStatement', 'ReturnStatement'].includes(stmt.type)) {
					supported = false;
					return;
				}
				sequence.push({ stmt, container });
			}
		};
		collect(compound);
		if (!supported) return false;

		const overwritten = new Set();
		const toRemove = [];
		const relativeLeaf = path => {
			if (!path || path.symbol !== targetPath.symbol) return null;
			if (!this.pathStartsWith(path.path, targetPath.path)) return null;
			const suffix = path.path.slice(targetPath.path.length);
			return leafKeys.has(pathKey(suffix)) ? suffix : null;
		};
		const invalidateOverlap = suffix => {
			const key = pathKey(suffix);
			const suffixPath = key.split('.');
			for (const entry of [...overwritten]) {
				if (this.pathsOverlap(entry.split('.'), suffixPath)) overwritten.delete(entry);
			}
		};
		for (let i = sequence.length - 1; i >= 0; i--) {
			const { stmt, container } = sequence[i];
			const expr = stmt.type === 'ExpressionStatement'
				? (stmt.expression ?? stmt.children?.[0]) : null;
			if (expr?.type === 'AssignmentExpression' && expr.operator === '=') {
				const writePath = this.lvaluePathOf(expr.left);
				const suffix = relativeLeaf(writePath);
				if (!suffix) {
					// A whole-struct or non-target write could disturb every leaf;
					// stop this peephole rather than reasoning past it.
					let mentionsTarget = false;
					this.walkAstUnique(stmt, node => {
						if (node.type === 'Identifier' && node.symbol === targetPath.symbol) {
							mentionsTarget = true;
						}
					});
					if (mentionsTarget) return false;
					if (this.hasFoldSideEffects(stmt)) overwritten.clear();
					continue;
				}
				let wholeRead = false;
				let sideEffect = this.hasFoldSideEffects(expr.right);
				this.walkAstUnique(expr.right, node => {
					if (node.type !== 'Identifier' || node.symbol !== targetPath.symbol) return;
					const top = this.topMemberAccess(node);
					if (!top) { wholeRead = true; return; }
					const readSuffix = relativeLeaf(this.lvaluePathOf(top));
					if (!readSuffix) { wholeRead = true; return; }
					invalidateOverlap(readSuffix);
				});
				if (wholeRead || sideEffect) overwritten.clear();
				const key = pathKey(suffix);
				if (!wholeRead && !sideEffect && overwritten.has(key)) {
					toRemove.push({ stmt, container });
				}
				overwritten.add(key);
				continue;
			}

			// Declarations and other statements only matter if they mention the
			// target; a read makes earlier values live, unknown effects clear all.
			let mentionsTarget = false;
			let wholeRead = false;
			const reads = [];
			this.walkAstUnique(stmt, node => {
				if (node.type !== 'Identifier' || node.symbol !== targetPath.symbol) return;
				mentionsTarget = true;
				const top = this.topMemberAccess(node);
				if (!top) { wholeRead = true; return; }
				const readSuffix = relativeLeaf(this.lvaluePathOf(top));
				if (!readSuffix) { wholeRead = true; return; }
				reads.push(readSuffix);
			});
			if (!mentionsTarget) continue;
			if (wholeRead || this.hasFoldSideEffects(stmt)) overwritten.clear();
			else reads.forEach(invalidateOverlap);
		}
		if (!toRemove.length) return false;
		for (const { stmt, container } of toRemove) {
			this.removeStatementFromCompound(container, stmt);
		}
		return true;
	}

	/** Local non-escaping register-struct symbol safe to write in place. */
	isSafeInlinedStructTarget(symbol) {
		if (!symbol) return false;
		return !(symbol.isGlobal || symbol.isStatic || symbol.isPersistent
			|| symbol.isExtern || symbol.isVolatile || symbol.isAddressed
			|| symbol.isRemote || symbol.isSharedStorage || symbol.isSharedPointer
			|| symbol.needMemoryAllocation || symbol.memoryLocation);
	}

	/**
	 * Collapse an inlined function's local result struct into the caller's
	 * assignment target:
	 *
	 *     struct S r;          // local result declared in the body
	 *     r.x = ...; r.y = ...;
	 *     q = r;               // copy-out
	 *
	 * becomes direct writes to `q` when `q` is a safe local register struct
	 * and the body does not also use `q`. Removes the whole-struct copy-out.
	 */
	coalesceInlinedResultLocal(compound) {
		const statements = compound.statements;
		if (!Array.isArray(statements) || !statements.length) return false;
		if (!compound.getAttribute?.('throughInline')) return false;
		let body = null;
		for (const stmt of statements) {
			if (stmt && stmt.type === 'CompoundStatement' && Array.isArray(stmt.statements)) {
				body = stmt;
			}
		}
		if (!body || !body.statements.length) return false;

		const matchFinal = stmt => {
			if (!stmt || stmt.type !== 'ExpressionStatement') return null;
			const expr = stmt.expression ?? stmt.children?.[0];
			if (!expr || expr.type !== 'AssignmentExpression' || expr.operator !== '=') return null;
			const target = expr.left;
			const returned = expr.right;
			if (!target || !returned || returned.type !== 'Identifier') return null;
			const targetPath = this.lvaluePathOf(target);
			if (!targetPath) return null;
			return { target, returned, targetPath };
		};

		const findFinal = container => {
			const list = container.statements;
			if (!Array.isArray(list) || !list.length) return null;
			const last = list[list.length - 1];
			const match = matchFinal(last);
			if (match) return { stmt: last, container, ...match };
			if (last && last.type === 'CompoundStatement' && Array.isArray(last.statements)) {
				return findFinal(last);
			}
			return null;
		};

		const found = findFinal(body) ?? findFinal(compound);
		if (!found) return false;
		const { stmt: finalStmt, container: finalContainer, target: finalTarget, returned: finalReturned, targetPath } = found;
		const resultName = finalReturned.name;
		const resultSymbol = finalReturned.symbol;
		const targetSymbol = targetPath.symbol;
		if (!resultSymbol || !targetSymbol || resultSymbol === targetSymbol) return false;
		if (targetSymbol.isGlobal || targetSymbol.isStatic || targetSymbol.isPersistent
			|| targetSymbol.isExtern || targetSymbol.isVolatile || targetSymbol.isAddressed
			|| targetSymbol.isRemote || targetSymbol.isSharedStorage || targetSymbol.isSharedPointer
			|| targetSymbol.needMemoryAllocation || targetSymbol.memoryLocation) return false;

		let declStmt = null;
		let declarator = null;
		const searchDecls = container => {
			if (!container?.statements) return;
			for (const stmt of container.statements) {
				if (stmt === finalStmt) continue;
				if (Array.isArray(stmt.declarators)) {
					for (const d of stmt.declarators) {
						if (d.name === resultName) {
							declStmt = stmt;
							declarator = d;
							break;
						}
					}
					if (declStmt) return;
				}
			}
		};
		searchDecls(finalContainer);
		if (!declStmt) searchDecls(body);
		if (!declStmt || !declarator || declarator.initializer) return false;
		if (declarator.pointerDepth || (declarator.arrayDimensions?.length ?? 0) > 0) return false;
		const targetType = finalTarget.dataType ?? targetSymbol.myType?.() ?? null;
		const resultType = finalReturned.dataType
			?? (declarator.dataType ?? resultSymbol.myType?.() ?? null);
		if (!this.isPlainScalarStruct(targetType) || !this.isPlainScalarStruct(resultType)) return false;
		const sameType = this.semantic?.isSameType
			? this.semantic.isSameType(targetType, resultType)
			: targetType === resultType;
		if (!sameType) return false;

		// Scan the whole inlined block before the copy-out; target must not be
		// touched there, and result is only addressed through member fields.
		const scanRoots = [];
		const collectScanRoots = stmt => {
			if (!stmt || stmt === finalStmt || stmt === declStmt) return;
			if (stmt.type === 'CompoundStatement' && Array.isArray(stmt.statements)) {
				for (const inner of stmt.statements) collectScanRoots(inner);
				return;
			}
			scanRoots.push(stmt);
		};
		for (const stmt of statements) collectScanRoots(stmt);
		const toRewrite = [];
		let valid = scanRoots.length > 0;
		for (const stmt of scanRoots) {
			if (!valid) break;
			this.walkAstUnique(stmt, node => {
				if (!valid || node.type !== 'Identifier') return;
				if (node.symbol === targetSymbol) { valid = false; return; }
				const isResult = node.symbol === resultSymbol
					|| (!node.symbol && node.name === resultName);
				if (!isResult) return;
				const top = this.topMemberAccess(node);
				if (!top) { valid = false; return; }
				const owner = top.parent;
				if (owner && owner.type === 'UnaryExpression'
					&& ['++', '--', '&'].includes(owner.operator)) {
					valid = false;
					return;
				}
				toRewrite.push(node);
			});
		}
		if (!valid || !toRewrite.length) return false;

		for (const node of toRewrite) {
			this.replaceAliasBaseWithPath(node, finalTarget);
		}
		const declContainer = declStmt.parent?.type === 'CompoundStatement' ? declStmt.parent : finalContainer;
		if (declStmt.declarators.length === 1) {
			this.removeStatementFromCompound(declContainer, declStmt);
		} else {
			const di = declStmt.declarators.indexOf(declarator);
			if (di !== -1) declStmt.declarators.splice(di, 1);
			this.modified = true;
		}
		this.removeStatementFromCompound(finalContainer, finalStmt);
		const resultScope = resultSymbol.scope;
		if (resultScope?.symbols instanceof Map && resultScope.symbols.get(resultName) === resultSymbol) {
			resultScope.symbols.delete(resultName);
		}
		return true;
	}

	/* All scalar leaf paths of a plain scalar register struct. */
	collectStructLeafPaths(type, prefix = [], out = [], depth = 0) {
		if (!type || depth > 8) return out;
		for (const member of type.members ?? []) {
			if (!member || typeof member.name !== 'string') continue;
			const memberType = member.type ?? member.memberType;
			if (!memberType) continue;
			const next = [...prefix, member.name];
			if (memberType.kind === 'struct') {
				this.collectStructLeafPaths(memberType, next, out, depth + 1);
			} else {
				out.push(next);
			}
		}
		return out;
	}

	pathStartsWith(path, prefix) {
		if (prefix.length > path.length) return false;
		for (let i = 0; i < prefix.length; i++) {
			if (path[i] !== prefix[i]) return false;
		}
		return true;
	}

	pathsOverlap(a, b) {
		return this.pathStartsWith(a, b) || this.pathStartsWith(b, a);
	}

	/**
	 * A local result struct returned from an inlined function assigned back to
	 * a caller target that the function also reads, e.g.
	 *
	 *     struct pair r;
	 *     r.x = p.x + 1;
	 *     r.y = p.y;
	 *     p = r;
	 *
	 * When the body before the copy-out is only straight-line field assignments
	 * to `r`, every leaf of r is written, and no read of a target field occurs
	 * after the same field was written, r can be renamed directly to the target.
	 * An untouched field (for example `p.y = p.y`) is later removed by the mlog
	 * self-assignment peephole.
	 */
	coalesceResultIntoReadTarget(compound) {
		const statements = compound.statements;
		if (!Array.isArray(statements) || !statements.length) return false;
		if (!compound.getAttribute?.('throughInline')) return false;
		const matchFinal = stmt => {
			if (!stmt || stmt.type !== 'ExpressionStatement') return null;
			const expr = stmt.expression ?? stmt.children?.[0];
			if (!expr || expr.type !== 'AssignmentExpression' || expr.operator !== '=') return null;
			const target = expr.left;
			const returned = expr.right;
			if (!target || !returned || returned.type !== 'Identifier') return null;
			const targetPath = this.lvaluePathOf(target);
			if (!targetPath) return null;
			return { target, returned, targetPath };
		};
		const findFinal = container => {
			const last = container.statements?.[container.statements.length - 1];
			const match = matchFinal(last);
			if (match) return { stmt: last, container, ...match };
			if (last && last.type === 'CompoundStatement' && Array.isArray(last.statements)) {
				return findFinal(last);
			}
			return null;
		};
		const found = findFinal(compound);
		if (!found) return false;
		const { stmt: finalStmt, container: finalContainer, target: finalTarget, returned: finalReturned, targetPath } = found;
		const targetBasePath = targetPath.path;
		const resultName = finalReturned.name;
		const resultSymbol = finalReturned.symbol;
		const targetSymbol = targetPath.symbol;
		if (!resultSymbol || !targetSymbol || resultSymbol === targetSymbol) return false;
		if (targetSymbol.isGlobal || targetSymbol.isStatic || targetSymbol.isPersistent
			|| targetSymbol.isExtern || targetSymbol.isVolatile || targetSymbol.isAddressed
			|| targetSymbol.isRemote || targetSymbol.isSharedStorage || targetSymbol.isSharedPointer
			|| targetSymbol.needMemoryAllocation || targetSymbol.memoryLocation) return false;

		let declStmt = null;
		let declarator = null;
		for (const stmt of finalContainer.statements) {
			if (stmt === finalStmt) continue;
			if (!Array.isArray(stmt.declarators)) continue;
			for (const d of stmt.declarators) {
				if (d.name === resultName) {
					declStmt = stmt;
					declarator = d;
					break;
				}
			}
			if (declStmt) break;
		}
		if (!declStmt || !declarator || declarator.initializer) return false;
		if (declarator.pointerDepth || (declarator.arrayDimensions?.length ?? 0) > 0) return false;
		const targetType = finalTarget.dataType ?? targetSymbol.myType?.() ?? null;
		const resultType = finalReturned.dataType ?? declarator.dataType ?? resultSymbol.myType?.() ?? null;
		if (!this.isPlainScalarStruct(targetType) || !this.isPlainScalarStruct(resultType)) return false;
		const sameType = this.semantic?.isSameType
			? this.semantic.isSameType(targetType, resultType)
			: targetType === resultType;
		if (!sameType) return false;

		// Only straight-line assignments to result fields are handled here; a
		// branch/loop around the result needs the whole-struct coalescer.
		const direct = [];
		for (const stmt of finalContainer.statements) {
			if (stmt === finalStmt || stmt === declStmt) continue;
			if (!stmt || stmt.type !== 'ExpressionStatement') return false;
			const expr = stmt.expression ?? stmt.children?.[0];
			if (!expr || expr.type !== 'AssignmentExpression' || expr.operator !== '=') return false;
			direct.push({ stmt, expr });
		}
		if (!direct.length) return false;

		// No other part of the inlined block may mention target or result.
		let valid = true;
		for (const stmt of statements) {
			if (stmt === finalContainer || stmt === finalStmt || stmt === declStmt) continue;
			if (stmt && stmt.type === 'CompoundStatement') {
				let touches = false;
				this.walkAstUnique(stmt, node => {
					if (node.type === 'Identifier'
						&& (node.symbol === targetSymbol || node.symbol === resultSymbol)) {
						touches = true;
					}
				});
				if (touches) valid = false;
			} else {
				this.walkAstUnique(stmt, node => {
					if (node.type === 'Identifier'
						&& (node.symbol === targetSymbol || node.symbol === resultSymbol)) {
						valid = false;
					}
				});
			}
			if (!valid) return false;
		}

		const toRewrite = [];
		const writtenPaths = [];
		const writtenTargetPaths = [];
		for (const { stmt, expr } of direct) {
			if (!valid) break;
			const leftPath = this.lvaluePathOf(expr.left);
			if (!leftPath || leftPath.symbol !== resultSymbol || leftPath.path.length === 0) {
				valid = false;
				break;
			}
			// RHS must not mention the result local or modify it; target reads
			// must be field paths that do not overlap a previously written field.
			this.walkAstUnique(expr.right, node => {
				if (!valid || node.type !== 'Identifier') return;
				if (node.symbol === resultSymbol) { valid = false; return; }
				if (node.symbol !== targetSymbol) return;
				const top = this.topMemberAccess(node);
				if (!top) { valid = false; return; }
				const readPath = this.lvaluePathOf(top);
				if (!readPath || readPath.symbol !== targetSymbol) { valid = false; return; }
				for (const written of writtenTargetPaths) {
					if (this.pathsOverlap(written, readPath.path)) { valid = false; return; }
				}
			});
			if (!valid) break;
			// Reject nested assignments/updates in the RHS to keep evaluation
			// order obviously unchanged.
			this.walkAstUnique(expr.right, node => {
				if (node.type === 'AssignmentExpression') valid = false;
				if (node.type === 'UnaryExpression' && (node.operator === '++' || node.operator === '--')) valid = false;
			});
			if (!valid) break;
			writtenPaths.push(leftPath.path);
			writtenTargetPaths.push([...targetBasePath, ...leftPath.path]);
			toRewrite.push(leftPath.root);
		}
		if (!valid || !toRewrite.length) return false;
		const leaves = this.collectStructLeafPaths(resultType, [], []);
		if (!leaves.length) return false;
		for (const leaf of leaves) {
			let covered = false;
			for (const written of writtenPaths) {
				if (this.pathStartsWith(leaf, written)) { covered = true; break; }
			}
			if (!covered) return false;
		}

		for (const node of toRewrite) {
			this.replaceAliasBaseWithPath(node, finalTarget);
		}
		const declContainer = declStmt.parent?.type === 'CompoundStatement' ? declStmt.parent : finalContainer;
		if (declStmt.declarators.length === 1) {
			this.removeStatementFromCompound(declContainer, declStmt);
		} else {
			const di = declStmt.declarators.indexOf(declarator);
			if (di !== -1) declStmt.declarators.splice(di, 1);
			this.modified = true;
		}
		this.removeStatementFromCompound(finalContainer, finalStmt);
		const resultScope = resultSymbol.scope;
		if (resultScope?.symbols instanceof Map && resultScope.symbols.get(resultName) === resultSymbol) {
			resultScope.symbols.delete(resultName);
		}
		return true;
	}

	/** A flat register struct whose leaves are single-cell scalar values. */
	isPlainScalarStruct(type, depth = 0) {
		if (!type || !type.isTypeInfo || type.kind !== 'struct' || depth > 8) return false;
		if (type.forceMemoryImpl === true || type.isPointerImpl?.() === true) return false;
		const members = type.members ?? [];
		if (!members.length) return false;
		for (const member of members) {
			const memberType = member.type ?? member.memberType;
			if (!memberType || !memberType.isTypeInfo) return false;
			if (memberType.kind === 'struct') {
				if (!this.isPlainScalarStruct(memberType, depth + 1)) return false;
				continue;
			}
			/* A handle member is one packed register; both copies and same-object
			   in-place updates preserve it. Fixed/VLA arrays and raw pointers are
			   not single-leaf register values and are still excluded. */
			if (memberType.kind === 'array') {
				if (!isHandleArrayType(memberType) || widthOfType(memberType) !== 1) return false;
				continue;
			}
			if (!['basic', 'device', 'null', 'null_t'].includes(memberType.kind)) return false;
			if (widthOfType(memberType) !== 1) return false;
		}
		return true;
	}

	/* Topmost member access for an identifier used as a member base, or null. */
	topMemberAccess(identifier) {
		const parent = identifier?.parent;
		if (!parent || parent.type !== 'MemberExpression') return null;
		if (!(parent.children?.[0] === identifier || parent.object === identifier)) return null;
		if (parent.getAttribute?.('computed')) return null;
		let top = parent;
		while (top.parent && top.parent.type === 'MemberExpression'
			&& (top.parent.children?.[0] === top || top.parent.object === top)) {
			top = top.parent;
		}
		return top;
	}

	/**
	 * Describe an assignable lvalue that is an identifier or a non-computed
	 * field chain (`p`, `c.loop`, `state.inner.pid`).
	 *
	 * @param {any} node
	 * @returns {{root: any, symbol: any, path: string[]}|null}
	 */
	lvaluePathOf(node) {
		const path = [];
		let current = node;
		while (current && current.type === 'MemberExpression') {
			if (current.getAttribute?.('computed')) return null;
			const base = current.children?.[0] ?? current.object ?? null;
			const property = current.children?.[1] ?? current.property ?? null;
			if (!base || !property) return null;
			const name = typeof property.name === 'string' ? property.name
				: (typeof property.value === 'string' ? property.value : null);
			if (name === null) return null;
			path.push(name);
			current = base;
		}
		if (!current || current.type !== 'Identifier') return null;
		return { root: current, symbol: current.symbol ?? null, path: path.reverse() };
	}

	sameLvaluePath(a, b) {
		if (!a || !b || !a.symbol || a.symbol !== b.symbol) return false;
		if (a.path.length !== b.path.length) return false;
		for (let i = 0; i < a.path.length; i++) {
			if (a.path[i] !== b.path[i]) return false;
		}
		return true;
	}

	/**
	 * Whether an identifier is the left target (identifier or member path) of
	 * the trailing caller assignment that inlining placed at the end of the
	 * inlined body. When `expectedPath` is given, the whole lvalue path must
	 * match it.
	 */
	isFinalInlinedAssignmentTarget(identifier, expectedPath = null) {
		const top = identifier?.parent?.type === 'MemberExpression'
			? this.topMemberAccess(identifier) : identifier;
		if (!top) return false;
		if (expectedPath) {
			const path = this.lvaluePathOf(top);
			if (!path || !this.sameLvaluePath(path, expectedPath)) return false;
		}
		const assign = top.parent;
		if (!assign || assign.type !== 'AssignmentExpression' || assign.operator !== '='
			|| assign.left !== top) return false;
		let statement = assign;
		while (statement.parent && statement.parent.type !== 'CompoundStatement') {
			statement = statement.parent;
		}
		const container = statement.parent;
		if (!container || container.statements?.[container.statements.length - 1] !== statement) return false;
		if (container.parent && container.parent.type === 'CompoundStatement') {
			const outer = container.parent.statements;
			if (outer[outer.length - 1] !== container) return false;
		}
		return true;
	}

	/** Replace an alias member-base identifier with a clone of an lvalue path. */
	replaceAliasBaseWithPath(identifierNode, pathNode) {
		const parent = identifierNode.parent;
		if (!parent || parent.type !== 'MemberExpression') return false;
		const replacement = this.cloneAST(pathNode);
		replacement.parent = parent;
		if (Array.isArray(parent.children)) {
			const index = parent.children.indexOf(identifierNode);
			if (index !== -1) parent.children[index] = replacement;
			else if (parent.children[0] === identifierNode) parent.children[0] = replacement;
		}
		if ('object' in parent && parent.object === identifierNode) parent.object = replacement;
		if (parent.children?.[0] === identifierNode) parent.children[0] = replacement;
		identifierNode.parent = null;
		return true;
	}

	optimizeInlinedStructCompound(compound) {
		const statements = compound.statements;
		if (!Array.isArray(statements) || statements.length < 2) return false;

		const isFinalFor = (stmt, aliasName, sourcePath) => {
			if (!stmt || stmt.type !== 'ExpressionStatement') return null;
			const expr = stmt.expression ?? stmt.children?.[0];
			if (!expr || expr.type !== 'AssignmentExpression' || expr.operator !== '=') return null;
			const target = expr.left;
			const returned = expr.right;
			if (!returned || returned.type !== 'Identifier' || returned.name !== aliasName) return null;
			const targetPath = this.lvaluePathOf(target);
			if (!targetPath || !this.sameLvaluePath(targetPath, sourcePath)) return null;
			return { target, returned };
		};

		// Candidate declarations: a plain struct local initialized from an
		// identifier or a non-computed member path.
		const candidates = [];
		for (let i = 0; i < statements.length; i++) {
			const stmt = statements[i];
			if (!Array.isArray(stmt.declarators)) continue;
			for (const d of stmt.declarators) {
				if (!d.initializer) continue;
				const path = this.lvaluePathOf(d.initializer);
				if (!path) continue;
				if (d.pointerDepth || (d.arrayDimensions?.length ?? 0) > 0) continue;
				if (typeof d.name !== 'string') continue;
				candidates.push({ stmt, declarator: d, index: i, sourcePath: path });
			}
		}
		if (!candidates.length) return false;

		const lastDirect = statements[statements.length - 1];
		for (const candidate of candidates) {
			const { stmt: declStmt, declarator, index: declIndex, sourcePath } = candidate;
			const init = declarator.initializer;
			const aliasName = declarator.name;
			const sourceSymbol = sourcePath.symbol;
			if (!sourceSymbol) continue;
			if (sourceSymbol.isGlobal || sourceSymbol.isStatic || sourceSymbol.isPersistent
				|| sourceSymbol.isExtern || sourceSymbol.isVolatile || sourceSymbol.isAddressed
				|| sourceSymbol.isRemote || sourceSymbol.isSharedStorage || sourceSymbol.isSharedPointer
				|| sourceSymbol.needMemoryAllocation || sourceSymbol.memoryLocation) continue;
			const structType = init.dataType ?? declarator.dataType ?? null;
			if (!this.isPlainScalarStruct(structType)) continue;

			const allAfterDecl = statements.slice(declIndex + 1);

			/*
			Read-only parameter copy: the inlined body only reads alias.fields
			and never touches the caller variable directly. Forward those reads
			to the caller variable and drop the whole-struct copy-in.
			*/
			{
				const toRewrite = [];
				const aliasSymbols = new Set();
				let valid = allAfterDecl.length > 0;
				for (const stmt of allAfterDecl) {
					if (!valid) break;
					this.walkAstUnique(stmt, node => {
						if (!valid || node.type !== 'Identifier') return;
						const symbol = node.symbol;
						if (symbol === sourceSymbol) {
							if (!this.isFinalInlinedAssignmentTarget(node, sourcePath)) valid = false;
							return;
						}
						const isAlias = symbol ? symbol.name === aliasName : node.name === aliasName;
						if (!isAlias) return;
						const top = this.topMemberAccess(node);
						if (!top) { valid = false; return; }
						const owner = top.parent;
						if (owner && owner.type === 'AssignmentExpression' && owner.left === top) {
							valid = false; return;
						}
						if (owner && owner.type === 'UnaryExpression'
							&& ['++', '--', '&'].includes(owner.operator)) {
							valid = false; return;
						}
						if (symbol) aliasSymbols.add(symbol);
						toRewrite.push(node);
					});
				}
				if (valid && toRewrite.length) {
					for (const node of toRewrite) {
						this.replaceAliasBaseWithPath(node, init);
					}
					if (declStmt.declarators.length === 1) {
						this.removeStatementFromCompound(compound, declStmt);
					} else {
						const di = declStmt.declarators.indexOf(declarator);
						if (di !== -1) declStmt.declarators.splice(di, 1);
						this.modified = true;
					}
					for (const aliasSym of aliasSymbols) {
						const sc = aliasSym.scope;
						if (sc?.symbols instanceof Map && sc.symbols.get(aliasName) === aliasSym) {
							sc.symbols.delete(aliasName);
						}
					}
					return true;
				}
			}

			let finalStmt = null;
			let finalContainer = compound;
			let finalTarget = null;
			let finalReturned = null;
			let match = isFinalFor(lastDirect, aliasName, sourcePath);
			if (match) {
				finalStmt = lastDirect;
				finalTarget = match.target;
				finalReturned = match.returned;
			} else if (lastDirect && lastDirect.type === 'CompoundStatement'
				&& Array.isArray(lastDirect.statements)) {
				const lastInner = lastDirect.statements[lastDirect.statements.length - 1];
				match = isFinalFor(lastInner, aliasName, sourcePath);
				if (match) {
					finalStmt = lastInner;
					finalContainer = lastDirect;
					finalTarget = match.target;
					finalReturned = match.returned;
				}
			}
			if (!finalStmt || !finalTarget || !finalReturned) continue;
			if (declStmt === finalStmt) continue;
			if (finalContainer === compound) {
				if (statements.indexOf(finalStmt) <= declIndex) continue;
			} else {
				if (lastDirect !== finalContainer || statements.indexOf(finalContainer) <= declIndex) continue;
			}

			const aliasSymbol = finalReturned.symbol;
			if (!aliasSymbol || aliasSymbol === sourceSymbol) continue;
			if (aliasSymbol.name && aliasSymbol.name !== aliasName) continue;

			// All statements after the declaration, except the copy-out itself.
			const middle = [];
			for (let i = declIndex + 1; i < statements.length; i++) {
				const stmt = statements[i];
				if (stmt === finalStmt) continue;
				if (stmt === finalContainer && finalContainer !== compound) {
					for (const inner of stmt.statements) {
						if (inner !== finalStmt) middle.push(inner);
					}
				} else {
					middle.push(stmt);
				}
			}
			if (!middle.length) continue;

			const toRewrite = [];
			let valid = true;
			for (const stmt of middle) {
				if (!valid) break;
				this.walkAstUnique(stmt, node => {
					if (!valid || node.type !== 'Identifier') return;
					const symbol = node.symbol;
					if (symbol === sourceSymbol) {
						valid = false;
						return;
					}
					const isAlias = symbol === aliasSymbol || (!symbol && node.name === aliasName);
					if (!isAlias) return;
					const top = this.topMemberAccess(node);
					if (!top) { valid = false; return; }
					const owner = top.parent;
					if (owner && owner.type === 'UnaryExpression'
						&& ['++', '--', '&'].includes(owner.operator)) {
						valid = false;
						return;
					}
					toRewrite.push(node);
				});
			}
			if (!valid || toRewrite.length === 0) continue;

			for (const node of toRewrite) {
				this.replaceAliasBaseWithPath(node, finalTarget);
			}

			if (declStmt.declarators.length === 1) {
				this.removeStatementFromCompound(compound, declStmt);
			} else {
				const di = declStmt.declarators.indexOf(declarator);
				if (di !== -1) declStmt.declarators.splice(di, 1);
				this.modified = true;
			}
			this.removeStatementFromCompound(finalContainer, finalStmt);
			const aliasScope = aliasSymbol.scope;
			if (aliasScope?.symbols instanceof Map && aliasScope.symbols.get(aliasName) === aliasSymbol) {
				aliasScope.symbols.delete(aliasName);
			}
			return true;
		}
		return false;
	}

	globalDeadCodeElimination() {
		// 全局级别的死代码消除
		// 例如：删除空的全局声明、无用类型定义等

		if (this.ast.type === 'Program') {
			// 清理全局声明
			this.cleanupGlobalDeclarations();
		}
	}

	// =============== 辅助方法 ===============

	/**
	 * @typedef {{
	 * 	isBuiltinConstant: boolean,
	 *  category: string,
	 *  name: string
	 * }} extBuiltinConstant
	 *
	 */
	/**
	 * The `#pragma id` / `#pragma var` definitions of this program.
	 * @returns {import('./mindcContent.js').ContentIdTable?}
	 */
	get contentTable() {
		return this.compiler?.extraConfig?.getAttribute('contentTable') ?? null;
	}


	/**
	 * The value of `@itemCount` / `@liquidCount` / `@unitCount` / `@blockCount`,
	 * when the compiler is allowed to know it.
	 *
	 * @param {string} name
	 * @returns {number?} null when it is not a count constant, or when ids were
	 *          declared by hand and the real counts are therefore unknown
	 */
	contentCountOf(name) {
		const category = {
			'@itemCount': 'item', '@liquidCount': 'liquid',
			'@unitCount': 'unit', '@blockCount': 'block'
		}[name];
		if (!category) return null;
		const table = this.contentTable;
		if (table && table.hasOverrides) return undefined;	// Deliberately unknown
		return table ? table.namesOf(category).length : null;
	}

    evaluateConstantExpression(node, allowConstants = true) {
        if (!node) return undefined;
        
        switch (node.type) {
            case 'NumericLiteral': case 'StringLiteral':
                return node.value;
            case 'CharacterLiteral':
                // A single-quoted literal is an `int` holding its ASCII code (7.1).
                return (node.value ?? '').codePointAt(0) ?? 0;
            case 'Identifier':
				// Try evaluating in current environment
				if (node.name[0] === '@' && allowConstants) {
					/*
					`@itemCount` and friends are fixed by the content tables, so
					they fold like any other number -- unless the program declared
					ids of its own, in which case how many contents exist is no
					longer something the compiler may assume.
					*/
					const count = this.contentCountOf(node.name);
					if (count !== null) return count;
					if (this.contentTable && this.contentTable.isOpaque(node.name)) {
						// An unknown content: its id is not knowable here
						return undefined;
					}
					// Regard this as a constant value...
					return {
						isBuiltinConstant: true,
						category: ConstantManager.categorize(node.name),
						name: node.name
					};
				}
				const scope = this.currentScope.lookupScopeOf(node.name);
				if (scope != null) {
					const symbol = this.currentScope.lookup(node.name);
					if (!symbol.isConst && 
						(symbol.isGlobal || symbol.isAddressed || symbol.isExtern || symbol.isVolatile
						|| this.isSharedSymbol(symbol) ||
						(this.restrictiveVariables && ((this.restrictiveVariables === 'strict') 
						|| (this.restrictiveVariables !== 'strict' && this.restrictiveVariables.has(symbol)))))) {
						return undefined;
					}
					const scopePath = scope.getPath();
					const localConstantRef = this.localConstants.get(scopePath).get(node.name);
					return localConstantRef ?? this.constants.get(node.name);
				} else if (this.functionInfo.has(node.name)) {
					// Consider this a function call
					const funcInfo = this.functionInfo.get(node.name);
					funcInfo.calls++;
					funcInfo.isAddressed = true;
					funcInfo.canInline = false;
					const callerName = this.currentFunction || 'anonymous';
                    this.recordFunctionCall(callerName, funcInfo.name);
				} else {
					return undefined;
				}
				break;
            case 'BinaryExpression':
				if (node.operator === '&&' || node.operator === '||') {
					// C's `&&` / `||` are lazy and yield 0 or 1.
					return this.evaluateLogicalExpression(node);
				}
				// Fall through: plain binary operators evaluate both sides.
			case 'AssignmentExpression':	// Manually added
                const left = this.evaluateConstantExpression(node.left);
                const right = this.evaluateConstantExpression(node.right);
                if (left !== undefined && right !== undefined) {
                    return this.evaluateBinaryOperation(node.operator, left, right, node.dataType);
                }
                return undefined;
            case 'UnaryExpression':
                const arg = this.evaluateConstantExpression(node.argument);
                if (arg !== undefined) {
                    return this.evaluateUnaryOperation(node.operator, arg);
                }
                return undefined;
			case 'MemberExpression': {
				if (!node.getAttribute('computed')) return undefined;
				const object = node.children?.[0] ?? node.object ?? null;
				const subscript = node.children?.[1] ?? node.property ?? null;
				if (!object || object.type !== 'Identifier' || !subscript) return undefined;
				const symbol = this.currentScope.lookup(object.name);
				if (!symbol || !this.isFoldableArray(symbol)) return undefined;
				const index = this.evaluateConstantExpression(subscript);
				if (typeof index !== 'number' || !Number.isInteger(index)) return undefined;
				const elements = this.getConstantArray(symbol);
				if (!elements || index < 0 || index >= elements.length) return undefined;
				return elements[index];
			}
			case 'ConditionalExpression':
				const test = this.evaluateConstantExpression(node.test);
				if (test !== undefined) {
					if (test) {
						return this.evaluateConstantExpression(node.consequent);
					} else {
						return this.evaluateConstantExpression(node.alternate);
					}
				}
            default:
                return undefined;
        }
    }

	/**
	 * The truthiness of a value the constant evaluator produced.
	 *
	 * `null` means "not known": a builtin constant object (such as `@tick`)
	 * has a value, but not one the compiler may compare at compile time.
	 *
	 * @param {any} value
	 * @returns {boolean?}
	 */
	truthinessOfConstant(value) {
		if (value === undefined || value === null) return null;
		if (typeof value === 'object') return null;
		if (typeof value === 'boolean') return value;
		if (typeof value === 'number') return value !== 0;
		if (typeof value === 'string') return value.length > 0;
		return Boolean(value);
	}

	/**
	 * Evaluate `left && right` / `left || right` the way C does.
	 *
	 * The right side is only looked at when the left side does not decide the
	 * answer. Folding is refused whenever it would drop something C evaluates:
	 * an assignment, a call, `++`/`--`, and so on.
	 *
	 * @param {ASTNode} node
	 * @returns {any} 0 / 1, or undefined when it cannot be folded safely
	 */
	evaluateLogicalExpression(node) {
		const isAnd = node.operator === '&&';
		const leftValue = this.evaluateConstantExpression(node.left);
		const leftTruth = this.truthinessOfConstant(leftValue);

		if (leftTruth !== null) {
			/*
			The left side is always evaluated. If replacing the whole
			expression by a constant would drop what it does, do not fold.
			*/
			if (!this.isSafeConstantReplacement(node.left)) return undefined;
			if (isAnd ? !leftTruth : leftTruth) {
				// Short circuit: the right side never runs.
				return isAnd ? 0 : 1;
			}
			if (this.hasFoldSideEffects(node.right)) return undefined;
			const rightValue = this.evaluateConstantExpression(node.right);
			if (rightValue === undefined) return undefined;
			const rightTruth = this.truthinessOfConstant(rightValue);
			if (rightTruth === null) return undefined;
			return rightTruth ? 1 : 0;
		}

		/*
		The left value is unknown. The right side can still decide the answer
		(`unknown && 0`, `unknown || 1`), but only when neither side has an
		effect that folding would discard.
		*/
		if (this.hasFoldSideEffects(node.left) || this.hasFoldSideEffects(node.right)) {
			return undefined;
		}
		const rightValue = this.evaluateConstantExpression(node.right);
		if (rightValue === undefined) return undefined;
		const rightTruth = this.truthinessOfConstant(rightValue);
		if (rightTruth === null) return undefined;
		if (isAnd && !rightTruth) return 0;
		if (!isAnd && rightTruth) return 1;
		return undefined;
	}

	// ! Manually modified !
	// Special compatibility for '+=' and '='
	/**
	 * 
	 * @param {string} operator 
	 * @param {constantInfo} left 
	 * @param {constantInfo} right 
	 * @param {TypeInfo?} [typeDelim=null]
	 * @returns 
	 */
    evaluateBinaryOperation(operator, left, right, typeDelim = null) {

		const isBuiltinConstant = x => typeof x === 'object' && x.isBuiltinConstant;

		let isEqual = (l, r) => {
			if (isBuiltinConstant(l) && isBuiltinConstant(r)) {
				return l.name === r.name;
			}
			return l === r;
		};

		const isInt = typeDelim && (this.semantic.isTypeCompatibleForAny(typeDelim, ['int', 'long', 'signed', 'unsigned'], true));
		const isBool = typeDelim && (this.semantic.isTypeCompatibleForAny(typeDelim, ['bool'], true));

		/*
		A content constant (`@router`) and an integral content id are the SAME
		value in two representations. Comparing them here would be a raw
		`object === number` and always false; leave the decision to the
		generator, which knows the operand types and can `lookup` the id.
		*/
		if (['==', '!='].includes(operator)
			&& isBuiltinConstant(left) !== isBuiltinConstant(right)) {
			return undefined;
		}

		if (!(['==', '!='].includes(operator)) && (isBuiltinConstant(left) || isBuiltinConstant(right))) {
			return undefined;
		}

        switch (operator) {
			case '=': return right;
            case '+': case '+=': return left + right;
            case '-': case '-=': return left - right;
            case '*': case '*=': return left * right;
            case '/': case '/=':
				if (right === 0) {
					this.addError('Explicit division by zero');
					return undefined;
				}
				if (isInt) return Math.floor(left / right);
				if (isBool) return Boolean(left / right);
				return left / right;
            case '%': case '%=':
				if (right === 0) {
					this.addError('Explicit modulo by zero');
					return undefined;
				}
				return left % right;
            case '&': case '&=': return left & right;
            case '|': case '|=': return left | right;
            case '^': case '^=': return left ^ right;
			// C logical operators yield 0 or 1, never the operand's own value.
			case '||': return (left || right) ? 1 : 0;
			case '&&': return (left && right) ? 1 : 0;
            case '<<': case '<<=': return left << right;
            case '>>': case '>>=': return left >> right;
            case '==': return isEqual(left, right);
            case '!=': return !isEqual(left, right);
            case '<': return left < right;
            case '>': return left > right;
            case '<=': return left <= right;
            case '>=': return left >= right;
            default: return undefined;
        }
    }
	
	// Maybe TODO: ! Add ++/-- !
    evaluateUnaryOperation(operator, arg) {
        switch (operator) {
            case '+': return +arg;
            case '-': return -arg;
            case '~': return ~arg;
            case '!': return !arg ? 1 : 0;
            default: return undefined;
        }
    }

	/**
	 * Whether evaluating this expression does something a replacement must not
	 * silently drop.
	 *
	 * This is deliberately stricter than `hasSideEffects`: a plain read is not
	 * an effect (folding it away is fine), while an assignment, a call or
	 * `++`/`--` is. `hasSideEffects` answers a different question -- whether a
	 * loop body is worth keeping -- and treats writes to loop-local variables
	 * as harmless, which is exactly what makes loops optimizable.
	 *
	 * @param {ASTNode?} node
	 * @returns {boolean}
	 */
	hasFoldSideEffects(node) {
		if (!node) return false;
		if (Array.isArray(node)) return node.some(child => this.hasFoldSideEffects(child));
		switch (node.type) {
			case 'AssignmentExpression':
				return true;
			case 'UnaryExpression':
				if (node.operator === '++' || node.operator === '--') return true;
				/*
				A dereference reads memory (and may be volatile). Folding the
				expression around it would delete that read, so be
				conservative, like `hasSideEffects` already is.
				*/
				if (node.operator === '*' || node.operator === '&') return true;
				return this.hasFoldSideEffects(node.argument);
			case 'FunctionCall':
			case 'BuiltinCall':
			case 'AsmStatement':
				return true;
			case 'BinaryExpression':
				return this.hasFoldSideEffects(node.left) || this.hasFoldSideEffects(node.right);
			case 'ConditionalExpression':
				return this.hasFoldSideEffects(node.test)
					|| this.hasFoldSideEffects(node.consequent)
					|| this.hasFoldSideEffects(node.alternate);
			case 'CastExpression':
				return this.hasFoldSideEffects(node.expression);
			case 'Identifier':
				return node.symbol?.isVolatile === true || this.isSharedSymbol(node.symbol);
			case 'MemberExpression':
				if (node.dataType?.isVolatile?.() || node.symbol?.isVolatile
					|| node.dataType?.isShared?.() === true || this.isSharedSymbol(node.symbol)) return true;
				return (node.children ?? []).some(child => this.hasFoldSideEffects(child));
			default:
				break;
		}
		if (node.children) return node.children.some(child => this.hasFoldSideEffects(child));
		return false;
	}

	/**
	 * Whether replacing this expression by the constant it evaluates to keeps
	 * everything C would do.
	 *
	 * The lazy operators are understood: `0 && (x = 5)` is safe because the
	 * right side never runs, while `(x = 5) && 0` is not.
	 *
	 * @param {ASTNode?} node
	 * @returns {boolean}
	 */
	isSafeConstantReplacement(node) {
		if (!node) return true;
		switch (node.type) {
			case 'AssignmentExpression':
			case 'FunctionCall':
			case 'BuiltinCall':
			case 'AsmStatement':
				return false;
			case 'UnaryExpression':
				if (node.operator === '++' || node.operator === '--') return false;
				// `*p` / `&x` must not disappear from the program.
				if (node.operator === '*' || node.operator === '&') return false;
				return this.isSafeConstantReplacement(node.argument);
			case 'Identifier':
				return node.symbol?.isVolatile !== true
					&& node.symbol?.isNoInit !== true
					&& !this.isSharedSymbol(node.symbol);
			case 'BinaryExpression': {
				if (node.operator === '&&' || node.operator === '||') {
					const leftTruth = this.truthinessOfConstant(
						this.evaluateConstantExpression(node.left));
					if (leftTruth !== null) {
						if (!this.isSafeConstantReplacement(node.left)) return false;
						const evaluatesRight = node.operator === '&&' ? leftTruth : !leftTruth;
						if (!evaluatesRight) return true;
					}
					return this.isSafeConstantReplacement(node.left)
						&& this.isSafeConstantReplacement(node.right);
				}
				return this.isSafeConstantReplacement(node.left)
					&& this.isSafeConstantReplacement(node.right);
			}
			case 'ConditionalExpression': {
				const testTruth = this.truthinessOfConstant(
					this.evaluateConstantExpression(node.test));
				if (testTruth !== null) {
					if (!this.isSafeConstantReplacement(node.test)) return false;
					return this.isSafeConstantReplacement(
						testTruth ? node.consequent : node.alternate);
				}
				return this.isSafeConstantReplacement(node.test)
					&& this.isSafeConstantReplacement(node.consequent)
					&& this.isSafeConstantReplacement(node.alternate);
			}
			case 'CastExpression':
				return this.isSafeConstantReplacement(node.expression);
			case 'MemberExpression':
				if (node.dataType?.isVolatile?.() || node.symbol?.isVolatile
					|| node.symbol?.isNoInit === true
					|| node.dataType?.isShared?.() === true || this.isSharedSymbol(node.symbol)) return false;
				return (node.children ?? []).every(child => this.isSafeConstantReplacement(child));
			default:
				if (node.children) {
					return node.children.every(child => this.isSafeConstantReplacement(child));
				}
				return true;
		}
	}

	// ! This function has TO-DOs !
	// This function is manually merged from AI output.
	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {*?} special 
	 * @param {Scope?} selectedScope 
	 * @returns {boolean}
	 */
    hasSideEffects(node, special = null, selectedScope = null) {
        if (!node) return false;
		selectedScope = node.scope ?? (selectedScope ?? this.currentScope);
		/**
		 * @type {boolean}
		 */
		const inFunction = special && special.inFunction;

		const functionBuiltin = ['set', 'op', 'jump', 'asm'];

        // 检查节点是否有副作用
        switch (node.type) {
			case 'VariableDeclarator':
			case 'Declarator':
				if (node.dataType && (node.dataType.isPointerImpl() ||
					node.dataType.qualifiers.includes('volatile') 
					|| node.dataType.qualifiers.includes('static')
					|| node.dataType.qualifiers.includes('persistent')
					|| node.dataType.qualifiers.includes('extern')
					|| node.dataType.isShared?.() === true)) {	// 'extern' means that the variable might be modified from the outside
					return true;
				}
				if (node.initializer) {
					return this.hasSideEffects(node.initializer, special, selectedScope);
				}
				break;
            case 'AssignmentExpression':
				if (node.left.dataType && (node.left.dataType.isPointerImpl() ||
					node.left.dataType.qualifiers.includes('volatile') 
					|| node.left.dataType.qualifiers.includes('static')
					|| node.left.dataType.qualifiers.includes('persistent')
					|| node.left.dataType.qualifiers.includes('extern')
					|| node.left.dataType.isShared?.() === true)) {
					return true;
				}
			case 'BinaryExpression':
				return (this.hasSideEffects(node.left, special, selectedScope)) || (this.hasSideEffects(node.right, special, selectedScope));
				// TODO: Double-check logic here
				break;
			//case 'InitializerList':	// Depending on its children
			case 'AsmStatement':
				// There won't be cross-function optimizing
				return true;
				break;
			case 'FunctionCall':		// Consider all function calls to be with side effects...
				if (!inFunction) return true;
				return node.arguments.some(param => this.hasSideEffects(param, special, selectedScope));
				break;
			case 'BuiltinCall':
				// Exclusion of some
				if (!inFunction) return true;
				return functionBuiltin.includes(node.functionName)
					|| STORING_INTRINSICS.includes(node.functionName);
				break;
            case 'UnaryExpression':
				// ++ and -- itself actually have no side effect.
				// side effect of '&' depends
				if (node.operator === '&' || node.operator === '*') {
					//return this.hasSideEffects(node.argument);
					return true;	// No pointer analyses!
				}
				break;
			
				// 复合赋值运算符有副作用
				/*
				if (node.operator.includes('=') && node.operator !== '==' && node.operator !== '!=' && node.operator !== '>=' && node.operator !== '<=') {
					return true;
				}
				break;
				*/
			case 'CastExpression':
				// Any 'volatile' or shared cast should cause side effects
				if (node.dataType && (node.dataType.isVolatile()
					|| node.dataType.isShared?.() === true)) return true;
				// Deliberately pass down.		
			case 'ReturnStatement':
				// return可能有副作用（返回值表达式）
				// Abortion of control is dealt with elsewhere
				return node.argument ? this.hasSideEffects(node.argument, special, selectedScope) : false;
			case 'IfStatement':
			case 'WhileStatement':
			case 'ForStatement':
			case 'DoWhileStatement':
				// 控制语句可能有副作用
				return (node.test && this.hasSideEffects(node.test, special, selectedScope)) ||
					   (node.consequent && this.hasSideEffects(node.consequent, special, selectedScope)) ||
					   (node.alternate && this.hasSideEffects(node.alternate, special, selectedScope)) ||
					   (node.body && this.hasSideEffects(node.body, special, selectedScope)) ||
					   (node.init && this.hasSideEffects(node.init, special, selectedScope)) ||
					   (node.update && this.hasSideEffects(node.update, special, selectedScope));
			case 'SwitchStatement':
				/*
				A switch keeps its statements in `body`, not in `children`.
				Without this case a `print` inside a switch looked like no side
				effect at all, and the enclosing loop could be deleted.
				*/
				return (node.discriminant && this.hasSideEffects(node.discriminant, special, selectedScope)) ||
					   (node.body && this.hasSideEffects(node.body, special, selectedScope));
			case 'CompoundStatement':
				// 如果其任何子语句有副作用，复合语句有副作用
				if (node.statements) {
					for (const stmt of node.statements) {
						if (this.hasSideEffects(stmt, special, selectedScope)) {
							return true;
						}
					}
				}
				break;
			case 'MemberExpression':
			case 'PointerTypeNode':
				// Not considering struct members
				return true;
			case 'Identifier':
				if (node.name.length > 0 && node.name[0] === '@') return ConstantManager.categorize(node.name) === 'unknown';
				const scopeInfo = selectedScope.lookupScopeOf(node.name);
				if (!scopeInfo) {
					return true;	// Cannot get information
				}
				const scopePath = scopeInfo.getPath();
				const variableUses = this.variableUses.get(scopePath);
				const variableState = variableUses.get(node.name);
				if (variableState && (!variableState.canOptimize)) {
					if (!inFunction) return true;
				}
				break;
        }
        
        // 递归检查子节点
		if (node.declarators) {
			let hasSideEffects = false;
			node.declarators.forEach(declarator => {
				hasSideEffects = hasSideEffects || this.hasSideEffects(declarator, special, selectedScope);
			});
			return hasSideEffects;
		}
        if (node.children) {
            for (const child of node.children) {
                if (this.hasSideEffects(child, special, selectedScope)) {
                    return true;
                }
            }
        }
        
        return false;
    }

    simplifyBinaryExpression(node, leftValue, rightValue) {
        // 代数恒等式简化
        // 例如：x * 1 → x, x + 0 → x
        const leftConst = this.evaluateConstantExpression(node.left);
        const rightConst = this.evaluateConstantExpression(node.right);
        
        switch (node.operator) {
            case '+':
                if (leftConst === 0 && this.isSafeConstantReplacement(node.left)) {
                    this.replaceNode(node, node.right);
                    return true;
                }
                if (rightConst === 0 && this.isSafeConstantReplacement(node.right)) {
                    this.replaceNode(node, node.left);
                    return true;
                }
                break;
            case '-':
                if (rightConst === 0 && this.isSafeConstantReplacement(node.right)) {
                    this.replaceNode(node, node.left);
                    return true;
                }
                break;
            case '*':
                if (leftConst === 1 && this.isSafeConstantReplacement(node.left)) {
                    this.replaceNode(node, node.right);
                    return true;
                }
                if (rightConst === 1 && this.isSafeConstantReplacement(node.right)) {
                    this.replaceNode(node, node.left);
                    return true;
                }
                if ((leftConst === 0 || rightConst === 0)
                    && this.isSafeConstantReplacement(node.left)
                    && this.isSafeConstantReplacement(node.right)) {
                    this.replaceNode(node, ASTBuilder.numericLiteral(0));
                    return true;
                }
                break;
            case '/':
                if (rightConst === 1 && this.isSafeConstantReplacement(node.right)) {
                    this.replaceNode(node, node.left);
                    return true;
                }
                break;
        }
        
        return false;
    }

	/**
	 * 替换AST节点
	 * @param {ASTNode} oldNode - 要替换的旧节点
	 * @param {ASTNode|null} newNode - 新节点，为null时表示删除
	 */
	replaceNode(oldNode, newNode) {
		if (!oldNode || oldNode === newNode) return;
		this.modified = true;
		
		const parent = oldNode.parent;
		if (!parent) {
			// 根节点替换（通常不会发生）
			if (oldNode === this.ast) {
				this.ast = newNode;
			}
			return;
		}
		
		// 根据父节点类型处理替换
		switch (parent.type) {
			case 'Program':
				if (parent.functions) {
					const index = parent.functions.indexOf(oldNode);
					if (index !== -1) {
						if (newNode) {
							newNode.parent = parent;
							parent.functions[index] = newNode;
						} else {
							parent.functions.splice(index, 1);
						}
						return;
					}
				}
				if (parent.globalDeclarations) {
					const index = parent.globalDeclarations.indexOf(oldNode);
					if (index !== -1) {
						if (newNode) {
							newNode.parent = parent;
							parent.globalDeclarations[index] = newNode;
						} else {
							parent.globalDeclarations.splice(index, 1);
						}
						return;
					}
				}
				if (parent.typeDefinitions) {
					const index = parent.typeDefinitions.indexOf(oldNode);
					if (index !== -1) {
						if (newNode) {
							newNode.parent = parent;
							parent.typeDefinitions[index] = newNode;
						} else {
							parent.typeDefinitions.splice(index, 1);
						}
						return;
					}
				}
				break;
				
			case 'CompoundStatement':
				const stmtIndex = parent.statements.indexOf(oldNode);
				if (stmtIndex !== -1) {
					if (newNode) {
						newNode.parent = parent;
						parent.statements[stmtIndex] = newNode;
					} else {
						parent.statements.splice(stmtIndex, 1);
					}
					return;
				}
				break;
				
			case 'ConditionalExpression':
				if (newNode) {
					newNode.parent = parent;
				}
				if (oldNode === parent.test) {
					if (parent) {
						newNode.parent = parent;
						parent.test = newNode;
					} else {
						parent.test = null;
					}
				}
				if (oldNode === parent.consequent) {
					if (parent) {
						newNode.parent = parent;
						parent.consequent = newNode;
					} else {
						parent.consequent = null;
					}
				}
				if (oldNode === parent.alternate) {
					if (parent) {
						newNode.parent = parent;
						parent.alternate = newNode;
					} else {
						parent.alternate = null;
					}
				}
				break;

			case 'ExpressionStatement':
				if (oldNode === parent.expression) {
					if (newNode) {
						newNode.parent = parent;
						parent.expression = newNode;
					} else {
						// 删除整个表达式语句
						parent.expression = null;
						//this.removeNodeFromParent(parent);
					}
					return;
				}
				break;
				
			case 'VariableDeclaration':
				// 替换声明符
				const declIndex = parent.declarators.indexOf(oldNode);
				if (declIndex !== -1) {
					if (newNode) {
						newNode.parent = parent;
						parent.declarators[declIndex] = newNode;
					} else {
						parent.declarators.splice(declIndex, 1);
					}
					return;
				}
				break;
				
			case 'IfStatement':
				if (oldNode === parent.test) {
					if (newNode) {
						newNode.parent = parent;
						parent.test = newNode;
					}
					return;
				}
				if (oldNode === parent.consequent) {
					if (newNode) {
						newNode.parent = parent;
						parent.consequent = newNode;
					}
					return;
				}
				if (oldNode === parent.alternate) {
					if (newNode) {
						newNode.parent = parent;
						parent.alternate = newNode;
					}
					return;
				}
				break;
				
			case 'WhileStatement':
				if (oldNode === parent.test) {
					if (newNode) {
						newNode.parent = parent;
						parent.test = newNode;
					}
					return;
				}
				if (oldNode === parent.body) {
					if (newNode) {
						newNode.parent = parent;
						parent.body = newNode;
					}
					return;
				}
				break;
				
			case 'ForStatement':
				if (oldNode === parent.init) {
					if (newNode) {
						newNode.parent = parent;
						parent.init = newNode;
					}
					return;
				}
				if (oldNode === parent.test) {
					if (newNode) {
						newNode.parent = parent;
						parent.test = newNode;
					}
					return;
				}
				if (oldNode === parent.update) {
					if (newNode) {
						newNode.parent = parent;
						parent.update = newNode;
					}
					return;
				}
				if (oldNode === parent.body) {
					if (newNode) {
						newNode.parent = parent;
						parent.body = newNode;
					}
					return;
				}
				break;
				
			case 'ReturnStatement':
				if (oldNode === parent.argument) {
					if (newNode) {
						newNode.parent = parent;
						parent.argument = newNode;
					}
					return;
				}
				break;
				
			case 'BinaryExpression':
				if (oldNode === parent.left) {
					if (newNode) {
						newNode.parent = parent;
						parent.left = newNode;
					}
					return;
				}
				if (oldNode === parent.right) {
					if (newNode) {
						newNode.parent = parent;
						parent.right = newNode;
					}
					return;
				}
				break;
				
			case 'UnaryExpression':
				if (oldNode === parent.argument) {
					if (newNode) {
						newNode.parent = parent;
						parent.argument = newNode;
					}
					return;
				}
				break;

			case 'CastExpression':
				/*
				The operand lives in `expression`, not in `children`. Inlining
				a parameter that appears under a cast (`(int)b`) used to leave
				the clone pointing at the original function's parameter.
				*/
				if (oldNode === parent.expression) {
					if (newNode) {
						newNode.parent = parent;
						parent.expression = newNode;
					}
					return;
				}
				if (oldNode === parent.typeNode) {
					if (newNode) {
						newNode.parent = parent;
						parent.typeNode = newNode;
					}
					return;
				}
				break;

			case 'ConditionalExpression':
				for (const key of ['test', 'consequent', 'alternate']) {
					if (oldNode === parent[key]) {
						if (newNode) {
							newNode.parent = parent;
							parent[key] = newNode;
						}
						return;
					}
				}
				break;
				
			case 'AssignmentExpression':
				if (oldNode === parent.left) {
					if (newNode) {
						newNode.parent = parent;
						parent.left = newNode;
					}
					return;
				}
				if (oldNode === parent.right) {
					if (newNode) {
						newNode.parent = parent;
						parent.right = newNode;
					}
					return;
				}
				break;
				
			case 'FunctionCall':
			case 'BuiltinCall':
				if (oldNode === parent.callee) {
					if (newNode) {
						newNode.parent = parent;
						parent.callee = newNode;
					}
					return;
				}
				const argIndex = parent.arguments.indexOf(oldNode);
				if (argIndex !== -1) {
					if (newNode) {
						newNode.parent = parent;
						parent.arguments[argIndex] = newNode;
					} else {
						parent.arguments.splice(argIndex, 1);
					}
					return;
				}
				break;
			
			case 'SwitchStatement':
				if (oldNode === parent.discriminant) {
					if (newNode) {
						newNode.parent = parent;
						parent.discriminant = newNode;
					}
					return;
				}
				break;

			case 'CaseClause':
				if (oldNode === parent.test) {
					if (newNode) {
						newNode.parent = parent;
						parent.test = newNode;
					}
					return;
				}
				break;

			case 'VariableDeclarator':
			case 'Declarator':
				if (oldNode === parent.initializer) {
					parent.initializer = newNode;
					if (newNode) newNode.parent = parent;
					return;
				}
				break;

			case 'MemberExpression':
				if (oldNode === parent.getChild(0)) {
					if (newNode) {
						parent.children[0] = newNode;
						newNode.parent = parent;
					}
					return;
				}
				if (oldNode === parent.getChild(1)) {
					if (newNode) {
						parent.children[1] = newNode;
						newNode.parent = parent;
					}
					return;
				}
				break;
				
			default:
				// 处理通用子节点
				
				break;
		}

		const foundDeletionIn = seq => {
			const childIndex = seq.indexOf(oldNode);
			if (childIndex !== -1) {
				if (newNode) {
					newNode.parent = parent;
					seq[childIndex] = newNode;
				} else {
					seq.splice(childIndex, 1);
				}
				return true;
			}
			return false;
		};
		if (parent.children) {
			foundDeletionIn(parent.children);
		}
		if (parent.declarators) {
			foundDeletionIn(parent.declarators);
		}
		
		// 如果找不到父节点引用，可能需要遍历查找
		this.findAndReplaceNode(this.ast, oldNode, newNode);
	}
	
	/**
	* 递归查找并替换节点
	*/
	findAndReplaceNode(currentNode, oldNode, newNode) {
	if (!currentNode) return false;

	// 检查各种节点类型的特定字段
	const fieldsToCheck = [];

	switch (currentNode.type) {
		case 'Program':
			fieldsToCheck.push('functions', 'globalDeclarations', 'typeDefinitions');
			break;
		case 'CompoundStatement':
			fieldsToCheck.push('statements');
			break;
		case 'ExpressionStatement':
			fieldsToCheck.push('expression');
			break;
		case 'VariableDeclaration':
			fieldsToCheck.push('declarators');
			break;
		case 'IfStatement':
			fieldsToCheck.push('test', 'consequent', 'alternate');
			break;
		case 'WhileStatement':
			fieldsToCheck.push('test', 'body');
			break;
		case 'ForStatement':
			fieldsToCheck.push('init', 'test', 'update', 'body');
			break;
		case 'ReturnStatement':
			fieldsToCheck.push('argument');
			break;
		case 'BinaryExpression':
		case 'AssignmentExpression':
			fieldsToCheck.push('left', 'right');
			break;
		case 'UnaryExpression':
			fieldsToCheck.push('argument');
			break;
		case 'CastExpression':
			/*
			A cast keeps its operand in `expression`, not in `children`. Without
			this an inlined `(int)param` kept pointing at the ORIGINAL
			function's parameter: the alias declaration became dead, and the
			body read a register nobody had written.
			*/
			fieldsToCheck.push('expression', 'typeNode');
			break;
		case 'ConditionalExpression':
			fieldsToCheck.push('test', 'consequent', 'alternate');
			break;
		case 'FunctionCall':
		case 'BuiltinCall':
			fieldsToCheck.push('callee', 'arguments');
			break;
		case 'MemberExpression':
			fieldsToCheck.push('object', 'property');
			break;
	}

	// 检查特定字段
	for (const field of fieldsToCheck) {
		if (Array.isArray(currentNode[field])) {
			const index = currentNode[field].indexOf(oldNode);
			if (index !== -1) {
				if (newNode) {
					newNode.parent = currentNode;
					currentNode[field][index] = newNode;
				} else {
					currentNode[field].splice(index, 1);
				}
				return true;
			}
		} else if (currentNode[field] === oldNode) {
			if (newNode) {
				newNode.parent = currentNode;
				currentNode[field] = newNode;
			} else {
				currentNode[field] = null;
			}
			return true;
		}
	}

	// 递归检查子节点
	if (currentNode.children) {
		const index = currentNode.children.indexOf(oldNode);
		if (index !== -1) {
			if (newNode) {
				newNode.parent = currentNode;
				currentNode.children[index] = newNode;
			} else {
				currentNode.children.splice(index, 1);
			}
			return true;
		}
		
		for (const child of currentNode.children) {
			if (this.findAndReplaceNode(child, oldNode, newNode)) {
				return true;
			}
		}
	}

	return false;
	}

	/**
	 * 从父节点中删除节点
	 */
	removeNodeFromParent(node) {
		if (!node || !node.parent) return;
		
		this.replaceNode(node, null);
	}


    estimateFunctionSize(funcNode) {
        if (!funcNode.body) return 0;
        
        let size = 0, maxDepth = 0;
        const countStatements = (node, depth = 0) => {
            if (!node) return;
			if (depth > maxDepth) maxDepth = depth;
            
            switch (node.type) {
                case 'ExpressionStatement':
                case 'VariableDeclaration':
                case 'ReturnStatement':
                case 'IfStatement':
                case 'WhileStatement':
                case 'ForStatement':
                    size++;
                    break;
				case 'FunctionCall':
					size += 3 + node.arguments.length;
					break;
            }
            
            if (node.children) {
                node.children.forEach(child => countStatements(child, depth + 1));
            }

			const fieldsToCheck = [
				'functions', 'globalDeclarations', 'typeDefinitions',
				'statements', 'expression', 'test', 'consequent', 'alternate',
				'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
				'declarators', 'arguments', 'callee', 'initializer'
			];

			for (const field of fieldsToCheck) {
				if (Array.isArray(node[field])) {
					node[field].forEach(item => countStatements(item), depth + 1);
				} else if (node[field] && typeof node[field] === 'object') {
					countStatements(node[field], depth + 1);
				}
			}

        };
        
        countStatements(funcNode.body);
        return { size, maxDepth };
    }

    shouldInlineFunction(funcName) {
		/*
		Three separate questions, deliberately kept apart:
		  - can it be inlined at all (structure)?
		  - has anybody forbidden automatic inlining of it?
		  - (worthwhileness is decided by the caller, see `worthInlining`)
		Side effects play no part: they only decide whether an unused CALL may
		be deleted, see `isStrictlyPureFunction`.
		*/
		if (!this.canInlineFunction(funcName)) return false;
		const info = this.functionInfo.get(funcName);
		return this.autoInlineAllowed(funcName, info?.isInline === true);
    }

	/**
	 * 执行函数内联
	 */
	performFunctionInlining(funcName) {
		const funcInfo = this.functionInfo.get(funcName);
		if (!funcInfo || !funcInfo.node || !funcInfo.node.body) {
			return false;
		}
		
		// 找到所有调用点
		const callSites = [];
		this.collectFunctionCallSites(this.ast, funcName, callSites);
		
		if (callSites.length === 0) return false;
		/*
		Inline innermost calls first. For a nested chain such as
		`p = step(step(p, 1), 2)`, the inner call is an argument of the outer
		call; after it is inlined the outer call becomes the only remaining
		call in its containing expression.
		*/
		const callDepth = node => {
			let depth = 0;
			for (let current = node?.parent; current; current = current.parent) depth++;
			return depth;
		};
		callSites.sort((a, b) => callDepth(b.callNode) - callDepth(a.callNode));

		let inlined = false;
		
		// 对每个调用点进行内联
		for (const {callNode, parentNode, context} of callSites) {
			// A call that decides how often a loop runs is never inlined
			if (this.isLoopControlCall(callNode)) continue;
			if (this.inlineFunctionAtSite(funcInfo.node, callNode, parentNode, context)) {
				inlined = true;
			}
			
			/**
			 * 
			 * @param {Scope} s 
			 */
			 /*
			const scopeUpdater = s => {
				if (s.astNode) s.astNode.scope = s;
				s.children.forEach(s => scopeUpdater(s));
			};
			scopeUpdater(this.globalScope);	// Band-Aid solution, but I just can't do anything better
			// Let it runnable first
			*/
		}
		
		// 如果函数现在没有被调用，可以删除它
		if (inlined && funcInfo.calls === 0) {
			this.globalScope.removeSymbol(funcName);	// Manually added
			this.removeNodeFromParent(funcInfo.node);
			this.removeScopeOfFunction(funcInfo.node);
			this.logOptimization(`Removed unused function '${funcName}' after inlining`);
		}
		return inlined;
	}

	/**
	 * 收集函数调用点
	 */
	collectFunctionCallSites(node, funcName, callSites, context = {}) {
		if (!node) return;
		
		// 更新上下文
		const newContext = {...context};

		/*
		A call on the right of `&&`/`||`, or in a `?:` branch, is evaluated
		CONDITIONALLY. Inlining it here is wrong: the inliner moves the body
		out of the conditional, so `a && f()` would call `f` even when `a` is
		false. Keep such calls intact; the generator then emits the branch.
		*/
		const conditionalChild = child => {
			if ((node.type === 'BinaryExpression' || node.type === 'LogicalExpression')
				&& (node.operator === '&&' || node.operator === '||')
				&& child === node.right) return true;
			if (node.type === 'ConditionalExpression'
				&& (child === node.consequent || child === node.alternate)) return true;
			return false;
		};
		
		switch (node.type) {
			case 'FunctionCall':
				if (node.callee.type === 'Identifier' && node.callee.name === funcName) {
					if (newContext.conditional !== true) {
						callSites.push({
							callNode: node,
							parentNode: node.parent,
							context: {...newContext}
						});
					}
				}
				break;
				
			case 'FunctionDeclaration':
				// 进入函数作用域，记录函数名
				newContext.currentFunction = node.name;
				break;
				
			case 'CompoundStatement':
				// 记录作用域深度
				newContext.scopeDepth = (newContext.scopeDepth || 0) + 1;
				break;
		}
		
		// 递归检查子节点
		if (node.children) {
			for (const child of node.children) {
				const next = conditionalChild(child)
					? {...newContext, conditional: true}
					: newContext;
				this.collectFunctionCallSites(child, funcName, callSites, next);
			}
		}
		
		// 检查特定字段
		const fieldsToCheck = [
			'functions', 'globalDeclarations', 'typeDefinitions',
			'statements', 'expression', 'test', 'consequent', 'alternate',
			'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
			'declarators', 'arguments', 'callee', 'initializer'
		];
		
		for (const field of fieldsToCheck) {
			if (Array.isArray(node[field])) {
				node[field].forEach(item => {
					if (item && typeof item === 'object') {
						const next = conditionalChild(item)
							? {...newContext, conditional: true}
							: newContext;
						this.collectFunctionCallSites(item, funcName, callSites, next);
					}
				});
			} else if (node[field] && typeof node[field] === 'object') {
				const next = conditionalChild(node[field])
					? {...newContext, conditional: true}
					: newContext;
				this.collectFunctionCallSites(node[field], funcName, callSites, next);
			}
		}
	}

	/**
	 * Re-rooting scope to target as its parent.
	 * Migrating all information (including VARIABLE USES and LOCAL CONSTANTS)
	 * Re-rooting scope does not modify symbols in it.
	 * @param {Scope} scope 
	 * @param {Scope} target 
	 * @param {boolean} [deleteOld=false] 
	 */
	reRootScope(scope, target, deleteOld = false) {
		/**
		 * @type {{scope: Scope, path: string}[]}
		 */
		let oldScopes = [];
		/**
		 * 
		 * @param {Scope} s 
		 */
		const scopeVisitor = s => {
			oldScopes.push({
				scope: s, path: s.getPath()
			});
			s.children.forEach(sch => scopeVisitor(sch));
		};
		scopeVisitor(scope);

		if (scope.parent) {
			const finder = scope.parent.children.indexOf(scope);
			if (finder != -1){
				scope.parent.children.splice(finder, 1);
			}
		}
		if (!target.children.includes(scope)) {
			target.children.push(scope);
		}
		scope.parent = target;

		oldScopes.forEach(o => {
			const originalPath = o.path;
			const newPath = o.scope.getPath();
			this.variableUses.set(newPath, this.variableUses.get(originalPath));
			if (deleteOld) this.variableUses.delete(originalPath);
			this.localConstants.set(newPath, this.localConstants.get(originalPath));
			if (deleteOld) this.localConstants.delete(originalPath);
		});
		
	}

	/**
	 * 
	 * @param {FunctionDeclarationNode} funcNode 
	 * @param {FunctionCallNode} callNode 
	 * @param {ASTNode} parentNode 
	 * @param {any} context 
	 * @returns {boolean} Whether the inlining is successful
	 */
	/**
	 * The array an argument handed to an inlined parameter really means.
	 *
	 * Inlining does not deliver arguments into parameter slots -- it rebinds
	 * the parameter to the argument's own storage. For an array that has no
	 * address, "rebinding" can only mean: USE THE ARGUMENT'S OWN REGISTERS.
	 * Anything else (making the parameter a fresh array of its own) copies it,
	 * and a write inside the function then lands in the copy and is lost.
	 *
	 * @param {any} argNode The argument at this call site
	 * @returns {import('./mindcSemantic.js').SymbolEntry?} null when the
	 *          argument is not a plain array name, so nothing can be aliased
	 */
	arrayArgumentSymbolOf(argNode) {
		if (!argNode || argNode.type !== 'Identifier') return null;
		const symbol = argNode.symbol ?? null;
		if (symbol && symbol.myType?.()?.kind === 'array') return symbol;
		const scope = argNode.scope ?? this.currentScope ?? null;
		const found = scope?.lookup?.(argNode.name) ?? null;
		if (found && found.myType?.()?.kind === 'array') return found;
		return null;
	}

	/**
	 * Replace `lenof(p)` inside an inlined body with the length of the array
	 * that `p` was bound to.
	 *
	 * A parameter written `int s[]` leaves its length open, and the semantic
	 * pass has already turned `lenof(s)` into a read out of the HANDLE it
	 * expects to be given -- that was decided before anything knew the
	 * parameter would be inlined, and so before there was a length to fold.
	 *
	 * In an inlined body there is no handle to read. The alias is the caller's
	 * array itself, with the caller's length. Left alone the query keeps the
	 * register name of the *parameter*, which the inlined body never
	 * materialises, and every `lenof` on an inlined array answers 0 -- while a
	 * call that was not inlined answers correctly, which makes the two paths
	 * disagree on the same source.
	 *
	 * The query is matched by that register name rather than by the symbol,
	 * because the scopes in an inlined body have been duplicated and the
	 * symbol there is a copy; the name is the one thing both agree on.
	 *
	 * @param {any} clonedBody The body about to be inserted
	 * @param {any} funcNode The function being inlined
	 * @param {any} param One of its parameters
	 * @param {TypeInfo} aliasedType The caller's type for that parameter
	 * @returns {number} how many queries were folded
	 */
	foldInlinedLenofQueries(clonedBody, funcNode, param, aliasedType) {
		const dimensions = this.semantic?.arrayDimensionsOf?.(aliasedType) ?? [];
		const parameterType = param?.type?.isTypeInfo === true
			? param.type
			: (this.semantic?.getTypeInfo?.(this.semantic?.getTypeNameFromTypeNode?.(param)) ?? null);
		const parameterDimensions = parameterType?.kind === 'array'
			? (this.semantic?.arrayDimensionsOf?.(parameterType) ?? []) : [];
		/*
		A 1D parameter is a flat span. When the caller's array has more
		dimensions, `lenof` asks for the whole flattened sequence, not just the
		outer dimension.
		*/
		const flatView = parameterDimensions.length === 1 && dimensions.length > 1;
		const length = flatView
			? dimensions.reduce((product, dimension) =>
				product * (Number.isFinite(Number(dimension)) && Number(dimension) > 0
					? Number(dimension) : 1), 1)
			: Number(dimensions[0]);
		if (!Number.isFinite(length) || length <= 0) return 0;
		const queryName = funcNode.scope?.lookup?.(param.name)?.getAssemblySymbol?.() ?? null;
		if (!queryName) return 0;
		/* Collected first: swapping a node out from under the walk would be
		   walking a list that is being edited. `further` descends one level, so
		   the visitor has to do the descending itself -- see `symbolRelinker`. */
		const queries = [];
		const collector = node => {
			if (node.getAttribute?.('lenofOfHandle') === queryName) {
				queries.push(node);
				return;
			}
			this.further(node, collector);
		};
		this.further(clonedBody, collector);
		const intType = this.semantic?.getTypeInfo?.('int') ?? null;
		for (const query of queries) {
			const literal = ASTBuilder.numericLiteral(length);
			literal.dataType = intType;
			this.replaceNode(query, literal);
		}
		return queries.length;
	}

	/**
	 * Whether this call may be inlined given the arrays it hands over.
	 *
	 * @param {any} funcNode
	 * @param {any} callNode
	 * @returns {boolean}
	 */
	canInlineArrayArguments(funcNode, callNode) {
		const params = funcNode.parameters ?? [];
		for (let i = 0; i < params.length; i++) {
			const arg = (callNode.arguments ?? [])[i];
			if (!arg) continue;
			const type = arg.dataType ?? null;
			/*
			A pointer handed to an ARRAY parameter is a slice (`f(&a[2])`,
			`f(a + 2)`): the tail runs to the end of the storage, and the callee
			reaches it through the root's helper plus the packed offset. There is
			no array name to alias the parameter to, and treating the pointer as
			one would read a block/offset pair where a handle is expected.
			Keep the real call, which passes the handle and stays correct.
			*/
			const paramSymbol = funcNode.scope?.lookup?.(params[i]?.name) ?? null;
			const paramType = paramSymbol?.myType?.() ?? params[i]?.dataType ?? null;
			/*
			The body takes the ADDRESS of this array parameter (`&s` passed to
			`int (*p)[]`). Inlining turns an array parameter into an alias of
			the caller's array, which is storage rather than the callee's one
			handle cell; keep the real call so the handle copy exists.
			*/
			if (paramSymbol?.isAddressed === true
				&& (paramType?.kind === 'array' || paramType?.kind === 'pointer')) return false;
			/*
			The body takes `&param.member` of a struct parameter: the member's
			register name belongs to the callee's copy, which an inlined body
			does not have.
			*/
			if (paramSymbol?.memberAddressedByName === true) return false;
			/*
			The BODY slices this parameter (`int b[] = slice(s, 1);`, `s[1]`
			on a multidimensional parameter). The callee then reads a packed
			handle, while inlining would make the parameter a block/offset
			alias -- one register holding a handle cannot be read as an
			address. Keep the real call, which passes the handle.
			*/
			if (paramSymbol?.slicedByBody === true) return false;
			if (type?.kind === 'pointer' && paramType?.kind === 'array') return false;
			if (!type || type.kind !== 'array') continue;
			const aliased = this.arrayArgumentSymbolOf(arg);
			if (aliased) {
				/*
				A handle whose length is NOT known at this call site -- a handle
				parameter, or an unbound handle that has been bound -- has no array
				for the alias to be: its length lives in the packed value, and its
				storage is ONE register, not an address. Aliasing the parameter to it
				hands the body a block/position pair in a frame of `NaN` words:
				neither the value nor a size, and a frame that never finishes. Keep
				the real call, which passes the handle and stays correct.

				A handle of KNOWN length is a different case and is left alone: an
				`auto` parameter is bound to a size at the declaration, and the whole
				reason `auto` exists is that the call site picks the version, not the
				inliner.
				*/
				if (aliased.arrayParamRep === 'handle' && this.arrayLengthOf(aliased) === 0) {
					return false;
				}
				continue;
			}
			/*
			Not a plain array name -- there is nothing to alias to, so the
			parameter would have to become an array of its own. Keep the real
			call instead, which passes a handle and stays correct.
			*/
			return false;
		}
		return true;
	}

	inlineFunctionAtSite(funcNode, callNode, parentNode, context) {
		// Cloned body must be a compound statement
		// 检查是否适合内联
		if (!this.isSuitableForInlining(funcNode, callNode, context)) {
			return false;
		}
		/*
		An array argument has to be aliasable, or inlining would hand the
		function a COPY of it (see `arrayArgumentSymbolOf`).
		*/
		if (!this.canInlineArrayArguments(funcNode, callNode)) return false;
		/*
		const funcSymbol = funcNode.scope.lookup(funcNode.name);
		if (!funcSymbol) {
			return false;	// Can't inline
		}
		*/
		// 复制函数体
		if (funcNode.body.type !== 'CompoundStatement') {
			return false;
		}

		const clonedBody = this.reparentCloned(this.cloneAST(funcNode.body), null);
		if (!clonedBody) return false;
		
		// 处理返回语句
		// (This function is no longer used)
		//const returnValue = this.extractAndReplaceReturns(clonedBody, parentNode, callNode);
		
		/**
		 * 
		 * @param {Scope} ziel 
		 * @param {CompoundStatementNode} target
		 * @returns 
		 */
		const changeParameter = (ziel, target) => {
			// Insert parameters after determining where the parent is!
			// 创建参数映射
			/**
			 * @type {Map<string, IdentifierNode>}
			 */
			const paramMap = new Map();
			/**
			 * @type {AssignmentExpressionNode[]}
			 */
			let unshifts = [];
			funcNode.parameters.forEach((param, index) => {
				if (index < callNode.arguments.length && param.name) {
					//const paramSymbol = funcNode.scope.lookup(param.name).duplicate();
					/**
					 * @type {TypeInfo}
					 */
					const currentType = callNode.arguments[index].dataType;
					/*
					An inlined parameter is a declaration of its own, and it has
					to have the PARAMETER's type, not the argument's. `block_t b`
					called with `@router` used to become a `content_t` alias, so
					the inline body never applied the content -> id conversion
					that a real `block_t` declaration performs.
					*/
					const parameterType = funcNode.scope?.lookup?.(param.name)?.myType?.() ?? null;
					const contentAliasType = (parameterType?.kind === 'basic'
						&& (parameterType.name === 'content_t'
							|| SPECIAL_CONTENT_TYPES.includes(parameterType.name)))
						? parameterType : null;
					/*
					A bool parameter is a DECLARATION of type bool in the
					inlined body, so its initializer goes through the ordinary
					bool normalisation (the caller may pass an int). Keeping
					the argument's int type here let a non-0/1 value live in
					the parameter variable.
					*/
					const boolAliasType = parameterType?.name === 'bool'
						? parameterType : null;
					const aliasType = contentAliasType ?? boolAliasType ?? currentType;
					const symbolName = `${funcNode.name}:${param.name}:${this.inlinedScopeId}`;//funcNode.name + ':' + param.name;
					const ident = ASTBuilder.identifier(symbolName);
					const value = this.cloneAST(callNode.arguments[index]);
					// const assigner = ASTBuilder.assignmentExpression('=', ident, value);
					const decler = ASTBuilder.variableDeclarator(symbolName);
					decler.setAttribute('inliningAlias', param);
					decler.initializer = value;
					// decler.type.setAttribute('qualifiers', currentType.qualifiers);
					value.parent = decler;
					// Warning: not a type specifier now!!!
					const decl = ASTBuilder.variableDeclaration(new TypeSpecifierNode(aliasType), [decler]);
					decler.parent = decl;
					ident.dataType = aliasType;
					//ident.parent = assigner;
					decl.setAttribute('inliningAlias', param);
					//clonedBody.statements.unshift(assigner);
					unshifts.push(decl);
					decl.parent = clonedBody;
					decl.dataType = ident.dataType;
					ident.scope = value.scope = decl.scope = decler.scope = ziel;// parentNode.scope ?? callNode.scope;
					//paramMap.set(param.name, callNode.arguments[index]);
					paramMap.set(param.name, ident);

					if (ziel) {
						// TODO: Add new symbol into caller's symbol table!
						this.duplicateVariable(funcNode.scope, param.name, ziel, symbolName);
						const symbolTarget = ziel.lookupCurrent(symbolName);
						symbolTarget.kind = 'variable';	// Don't be 'parameter'!
						/*
						An array parameter is an ALIAS, not an array of its own:
						point it at the caller's array so that a write inside the
						inlined body really lands there. Without this the
						parameter gets a fresh layout and the write is lost.
						*/
						const aliased = this.arrayArgumentSymbolOf(callNode.arguments[index]);
						if (aliased) {
							symbolTarget.arrayAliasOf = aliased;
							// It is no longer a slot that gets a handle delivered
							symbolTarget.arrayParamRep = null;
							/*
							The alias IS the caller's array, so it has to take the
							caller's TYPE as well. `duplicateVariable` copied the
							PARAMETER's symbol, and a parameter written `int s[]` has
							no length: its size comes out NaN, and a stack frame
							advanced by NaN never finishes -- `___stackframe_forward`
							compares against it, every comparison is false, and the
							program hangs. The caller's `int r[5]` does have a
							length, and that is the one that is true here.
							*/
							const aliasedType = aliased.myType?.() ?? null;
							if (aliasedType) {
								const wrapper = symbolTarget.type;
								symbolTarget.type = (wrapper && typeof wrapper === 'object' && 'type' in wrapper)
									? { ...wrapper, type: aliasedType } : aliasedType;
								/*
								Now that the alias is known to be the caller's
								array, `lenof` on it can be answered from the
								caller's length instead of from a handle that
								this body does not have.
								*/
								this.foldInlinedLenofQueries(clonedBody, funcNode, param, aliasedType);
							}
						}
					}
				}
			});
			
			// 替换参数
			this.replaceParametersInAST(clonedBody, paramMap, funcNode, ziel);
			//clonedBody.statements.unshift(...unshifts);
			target.statements.unshift(...unshifts);
			return paramMap;
		};

		// TODO: ! See whether the return value is got somewhere !
		const doInsertInto = (targetNode, lvalOfReturn, doDeletion) => {
			let retIndex = -1;
			const index = targetNode.statements.indexOf(parentNode);
			if (lvalOfReturn && lvalOfReturn.arguments) {
				retIndex = lvalOfReturn.arguments.indexOf(callNode);
				if (retIndex == -1) return false;
				
			}
			if (index !== -1) {
				let newCompound = ASTBuilder.compoundStatement();
				const tmpScope = new Scope(targetNode.scope, 'l', newCompound, `${this.inlinedScopeId}`);
				newCompound.scope = tmpScope;
				const params = changeParameter(tmpScope, newCompound);
				const addedVariables = [...params].map(([key, val]) => val.name);
				/*
				For a value-returning call used in an expression statement
				(`p = f(p);` or `r = f(p);`), the original statement can be placed
				at the end of the inlined body scope and the call replaced by the
				return expression directly. That avoids the return temporary
				copy entirely, and keeps locals declared by the function in scope
				for the return expression. Declarations or control-flow statements
				containing the call stay outside (a declaration moved into the
				inner scope would no longer be visible to later caller code), so
				they still use the temporary path below.
				*/
				let directReturnExpr = null;
				if (lvalOfReturn && parentNode && parentNode.type === 'ExpressionStatement') {
					const bodyStmts = clonedBody.statements ?? [];
					const lastStmt = bodyStmts[bodyStmts.length - 1];
					if (lastStmt && lastStmt.type === 'ReturnStatement' && lastStmt.argument) {
						/*
						Moving the caller statement into the function-body scope
						must not let one of the function's locals shadow a name the
						caller statement uses (for example a function local `r`
						and caller target `r`). If any top-level local in the body
						has the same name, keep the old temporary path instead.
						*/
						const localNames = new Set();
						for (const stmt of bodyStmts) {
							if (!Array.isArray(stmt.declarators)) continue;
							for (const declarator of stmt.declarators) {
								if (typeof declarator.name === 'string') localNames.add(declarator.name);
							}
						}
						let conflicts = false;
						if (localNames.size) {
							this.walkAstUnique(parentNode, node => {
								if (node.type === 'Identifier' && localNames.has(node.name)) conflicts = true;
							});
						}
						if (!conflicts) directReturnExpr = lastStmt.argument;
					}
				}
				const directReturn = directReturnExpr !== null;

				let returnerName, returnerDecl, returnerWrapper, returnerIdent;
				// 删除原表达式语句，插入函数体内容
				if (lvalOfReturn) {
					// To prepare for returning, the corresponding content must be put elsewhere
					targetNode.statements.splice(index, 1);
					if (!directReturn) {
						// For returning, create a special symbol
						returnerName = `${funcNode.name}:@${this.inlineCounter++}:${this.inlinedScopeId}`;
						const returnerSymbol = new SymbolEntry(returnerName, callNode.dataType, tmpScope, 'variable', null, callNode.dataType.size ?? 1);
						tmpScope.parent.addSymbol(returnerSymbol);	// So that the code block can have access
						/**
						 * @todo Create an identifier for returning...
						 */
						returnerDecl = ASTBuilder.variableDeclarator(returnerName);
						returnerWrapper = ASTBuilder.variableDeclaration(new TypeSpecifierNode(callNode.dataType));
						returnerWrapper.declarators.push(returnerDecl);
						returnerDecl.parent = returnerWrapper;
						returnerIdent = ASTBuilder.identifier(returnerName);
						returnerIdent.symbol = returnerSymbol;
						returnerIdent.dataType = returnerSymbol.myType();
						returnerIdent.parent = lvalOfReturn; // To be added somewhere!
						newCompound.statements.push(returnerWrapper);
						returnerWrapper.parent = newCompound;
						addedVariables.push(returnerName);
					}
				}

				/**
				 * Duplicating and rebinding scope for cloned body.
				 * @param {ASTNode} stmt 
				 * @returns {Scope[]} Scope that should become a descend of current available parent
				 * (given that the root is one single node, this return value is not necessary to be proceed)
				 */
				const scopeRebinder = stmt => {
					/**
					 * @type {Scope}
					 */
					let relatedNewScope;
					if (stmt.type === 'CompoundStatement') {
						relatedNewScope = stmt.scope.duplicate();
						relatedNewScope.astNode = stmt;
						relatedNewScope.children = [];
						stmt.scope = relatedNewScope;
					}
					const rets = this.further(stmt, scopeRebinder, null, (prev, curr) => {
						if (!prev) return curr;
						if (!curr) return prev;
						return [...prev, ...curr];
					});
					/**
					 * @type {Scope[]}
					 */
					const expectedChildren = rets ?? [];
					// Post-visit
					if (relatedNewScope) {
						/*this.further(stmt, sub => {
							sub.parent = stmt;
							sub.scope.parent = relatedNewScope;
							relatedNewScope.children.push(sub.scope);
						});
						*/
						expectedChildren.forEach(kinder => {
							relatedNewScope.children.push(kinder);
							kinder.parent = relatedNewScope;
						});
						return [relatedNewScope];
					}
					return expectedChildren;
				};
				const deliveringScope = scopeRebinder(clonedBody)[0];	// Given that the cloneFor() works for only references!
				
				const scopeRelinker = stmt => {
					if (stmt.type !== 'CompoundStatement') {
						stmt.scope = stmt.parent.scope;
					}
					this.further(stmt, scopeRelinker);
				};
				scopeRelinker(clonedBody);

				/*
				The clone still points at the symbols of the function it came
				from. Every pass that works on symbols -- `collectModifiedVariablesInLoop`
				first among them -- would then be looking at the OLD symbol while
				the scope holds the NEW one, and comparing them (as the constant
				propagation does) simply fails. Re-point every identifier at what
				its (new) scope resolves the name to.
				*/
				const symbolRelinker = stmt => {
					if (stmt.type === 'Identifier' && typeof stmt.name === 'string'
						&& stmt.name && stmt.name[0] !== '@') {
						const found = stmt.scope?.lookup?.(stmt.name) ?? null;
						if (found) stmt.symbol = found;
						return;
					}
					this.further(stmt, symbolRelinker);
				};
				symbolRelinker(clonedBody);

				let originals;// = ASTBuilder.compoundStatement();
				//newCompound.scope = funcNode.scope;					// Apply similar structure...

				/**
				 * Guaranteed that the return statement is at the top!
				 * @param {ASTNode} stm
				 */
				const cloneFor = stm => {
					let original = ASTBuilder.compoundStatement();
					/**
					 * Guaranteed that the return statement is at the top!
					 * @param {ASTNode} stmt
					 */
					const cloneFunction = stmt => {
						let actualStmt = stmt;
						if (stmt.type === 'ReturnStatement') {
							// Initially insert an auxiliary computer
							const compStmt = stmt.argument;

							actualStmt = null;
							if (lvalOfReturn) {
								const replacement = directReturn
									? this.cloneAST(directReturnExpr)
									: returnerIdent;
								// The right value is the function call
								//lvalOfReturn.right = stmt.argument;
								if (lvalOfReturn.left && lvalOfReturn.left === callNode) {
									//lvalOfReturn.left = compStmt;
									this.replaceNode(lvalOfReturn.left, replacement);
								}
								if (lvalOfReturn.right && lvalOfReturn.right === callNode) {
									this.replaceNode(lvalOfReturn.right, replacement);
								}
								if (lvalOfReturn.argument) {
									if (lvalOfReturn.argument === callNode) {
										this.replaceNode(lvalOfReturn.argument, replacement);
									}
								}
								if (lvalOfReturn.arguments) {
									this.replaceNode(lvalOfReturn.arguments[retIndex], replacement);
								}
								if (lvalOfReturn.initializer && lvalOfReturn.initializer === callNode) {
									this.replaceNode(lvalOfReturn.initializer, replacement);
								}
								//actualStmt = lvalOfReturn;	// There's no need to insert
								if (!directReturn) {
									// Add an assignment expression!
									const returnAssignerIdent = ASTBuilder.identifier(returnerName);
									const returnAssigner = ASTBuilder.assignmentExpression('=', returnAssignerIdent, stmt.argument);
									stmt.argument.parent = returnAssigner;
									returnAssignerIdent.parent = returnAssigner;
									returnAssignerIdent.symbol = returnerIdent.symbol;
									returnAssignerIdent.dataType = returnerIdent.symbol.extractType();
									returnAssigner.symbol = returnerIdent.symbol;
									returnAssigner.dataType = returnerIdent.symbol.extractType();
									actualStmt = returnAssigner;
								}
								
								// Not that easy. In fact, you have to migrate the whole 'parentNode'...
								//actualStmt = lvalOfReturn;	// Regard it as a part of new function
								// (or the returning will be unable to use anything in the original scope)
							} else if (!actualStmt) {
								actualStmt = stmt.argument;
								// Might have side effects
							}
						} else if (stmt.type === 'CompoundStatement') {
							// Ensure that the return statement is at the top.
							actualStmt = cloneFor(stmt);
						}
						/**
						 * @todo MORE WORK IS NEEDED HERE
						*/
						if (actualStmt) {
							/** This doesn't really work.
							 */
							original.statements.push(actualStmt); // newCompound.statements.push(actualStmt);
							actualStmt.parent = original;// actualStmt.parent = newCompound;
							actualStmt.scope = stmt.scope;
						}
					};
					stm.statements.forEach(stmt => void (cloneFunction(stmt)));
					original.scope = stm.scope;
					return original;
				};
				
				originals = cloneFor(clonedBody);
				/**
				 * @todo !! adjust scope for clonedBody !!
				*/
				
				// Relocate the parentNode to new compound statement
				
				newCompound.statements.push(originals);
				if (lvalOfReturn) {	// Or there will be errors in further inlining!
					if (directReturn) {
						originals.statements.push(parentNode);
						parentNode.parent = originals;
					} else {
						newCompound.statements.push(parentNode);
						parentNode.parent = newCompound;
					}
				}
				originals.parent = newCompound;
				targetNode.statements.splice(index, 0, newCompound);
				newCompound.parent = targetNode;

				/**
				 * @todo Consider: use "(function):@" for returner, and then the
				 * returner is assigned this value -- so that to prevent scope issue.
				 */
				// deliveringScope is now bound much earlier
				if (tmpScope && deliveringScope) {
					// const newScope = deliveringScope.duplicateAll();
					this.reRootScope(deliveringScope, tmpScope, false);
					const tmpPath = tmpScope.getPath();
					let varUseRef = this.variableUses.get(tmpPath);
					if (!varUseRef) {
						varUseRef = new Map();
						this.variableUses.set(tmpPath, varUseRef);
					}
					addedVariables.forEach(
						/**
						 * 
						 * @param {string} addedVarName 
						 */
						addedVarName => {
							varUseRef.set(addedVarName, {
								reads: 1,			// Use 'infinity' to prevent variable deletion
								writes: 1,					// Actual situation
								canOptimize: true			// Allow continuous operation
							});
					});
					/*
					// Seems useless
					deliveringScope.symbols = new Map(
						[...deliveringScope.symbols].filter(([key, symb]) => symb.kind !== 'parameter')
					);	// Remove all parameters!
					// Correspondingly:
					if (lvalOfReturn) {
						// Migrate aliases (I think this is correct anyway)
						params.forEach((value, key) => this.duplicateVariable(parentNode.scope, value, tmpScope, value));
						parentNode.scope = tmpScope;
					}
					*/
				} else {
					throw `No scope for function to inline!`;
					return false;
				}
				newCompound.setAttribute('throughInline', true);
				newCompound.setAttribute('functionName', funcNode.name);

				if (lvalOfReturn) {
					// If its descendant has sth...
					// Then that staff of parentNode must have its scope relocated
					const parentScope = directReturn ? originals.scope : tmpScope;
					const controller = sub => {
						if (sub.type === 'CompoundStatement') {
							throw `Internal Error: unexpected compound statement!`;
						}
						sub.scope = parentScope;
					};
					this.further(parentNode, cont => {
						// Only compound statements may own its scope, as functions can't be embedded
						
						if (cont.type === 'CompoundStatement' && cont.scope) {
							this.reRootScope(cont.scope, tmpScope, false);
						} else {
							this.further(cont, controller);
						}
					});
					lvalOfReturn.scope = parentScope; // Used for side effect analyses
				}
				
				/**
				 * The incorrectness is, in a word, caused by incorrect order of Scopes. re-ordering doesn't help. 15 Feb 22Z
				 * @todo WHAT YOU REALLY NEED TO DO IS: ADD AN INDEPENDENT COMPOUND STATEMENT FOR THE ORIGINAL STATEMENTS IN FUNCTIONS!
				 */
				/*
				const tidyScope = scope => {
					scope.children = [...new Set(scope.children)];
					scope.children.forEach(tidyScope);
				};
				tidyScope(newCompound.scope);
				*/
				/**
				 * @param {ASTNode} ast
				 */
				/*
				
				rebinding(newCompound);
				*/

				this.inlinedScopeId++;
				return true;
			} else {
				return false;
			}
		};
		
		let parentOfParent = parentNode.parent, result = true;
		const directParent = parentNode;	// Not modified ver
		const noInlining = ['ForStatement', 'WhileStatement'];
		// Get first compound statement
		if (noInlining.includes(parentNode.type)) return false;
		while (parentOfParent && parentOfParent.type !== 'CompoundStatement') {
			parentNode = parentOfParent;
			parentOfParent = parentOfParent.parent;
			if (noInlining.includes(parentNode.type)) return false;
		}

		/*
		Sibling calls in one containing expression are still refused until the
		nested ones have been inlined away. Starting from the target statement's
		children (not the parent node itself) lets an inner call whose parent is
		the outer call be inlined: its sibling scan sees only descendants.
		*/
		let totalCalls = 0;
		const seenCallNodes = new Set();
		const callName = node => node?.callee?.name ?? node?.name ?? null;
		const targetCallName = callName(callNode);
		const countTotalCalls = node => {
			if (!node || seenCallNodes.has(node)) return;
			seenCallNodes.add(node);
			if (node.type === 'FunctionCall' && callName(node) === targetCallName) totalCalls++;
			this.further(node, countTotalCalls, () => (totalCalls > 1));
		};
		this.further(directParent, countTotalCalls, () => (totalCalls > 1));
		if (totalCalls > 1) {
			console.log(`Internal Error: Unable to inline function ${funcNode.name} because of too many calls`);
			return false;
		}

		if (directParent.type === 'ExpressionStatement') {
			// 没有返回值的函数调用，用函数体替换整个表达式语句
			// ExpressionStatement means that there's no assignment
			if (clonedBody.type === 'CompoundStatement') {
				// 将复合语句的内容插入到父节点中
				if (parentOfParent && parentOfParent.statements) {
					result = doInsertInto(parentOfParent, null, true);	// Why not delete it? It is simply an expression statement...
				} else {
					console.log(`Internal Error: Unable to inline function '${funcNode.name} (E3)'`);
					return false;
				}
			}
			// Then delete the function call in the expression statement
			const index = directParent.children.indexOf(callNode);
			if (index !== -1) directParent.children.splice(index, 1);
		} else if (directParent.type === 'AssignmentExpression' || directParent.type === 'BinaryExpression'
			 || directParent.type === 'UnaryExpression' || directParent.type === 'VariableDeclarator'
			|| directParent.type === 'Declarator' || directParent.type === 'FunctionCall' || directParent.type === 'BuiltinCall') {
			// Also need this:
			if (clonedBody.type === 'CompoundStatement') {
				// 将复合语句的内容插入到父节点中
				if (parentOfParent && parentOfParent.statements) {
					// Should be already replaced inside the loop
					result = doInsertInto(parentOfParent, directParent, false);	// The statement can't be deleted!
				} else {
					console.log(`Internal Error: Unable to inline function '${funcNode.name} (E1)'`);
					return false;
				}
			}
			// Replacement already done
		} else if (directParent.type === 'CompoundStatement') {
			// Directly insert it? I should go for the call node!
			result = doInsertInto(callNode, null, true);
			// Delete the original statement inside
		} else {
			console.log(`Internal Error: Unable to inline function '${funcNode.name} (E4)'`);
			return false;
		}
		
		if (!result) {
			console.log(`Internal Error: Unable to inline function '${funcNode.name}' (E2)`);
			return false;
		}
		
		// 更新调用计数
		const funcInfo = this.functionInfo.get(funcNode.name);
		if (funcInfo) {
			funcInfo.calls--;
		}
		
		this.modified = true;
		this.logOptimization(`Inlined function '${funcNode.name}'`);
		return true;
	}

	/**
	 * 检查函数是否适合内联
	 * @remark This function is probably not needed
	 * @param {FunctionDeclarationNode} funcNode 
	 * @param {FunctionCallNode} callNode 
	 */
	isSuitableForInlining(funcNode, callNode, context) {
		// 检查参数数量
		if (funcNode.parameters.length !== callNode.arguments.length) {
			return false;
		}
		
		// 检查递归调用
		if (context.currentFunction === funcNode.name) {
			return false; // 递归调用不内联
		}
		// Size is checked elsewhere
		
		return true;
	}

	/**
	 * 
	 * @param {ASTNode} node 
	 * @param {Map<string, ASTNode>} paramMap 
	 * @param {FunctionDeclarationNode} funcNode 
	 * @param {Scope} symbolMapper
	 * @returns 
	 */
	replaceParametersInAST(node, paramMap, funcNode, symbolMapper) {
		if (!node || !paramMap) return;
		
		const doReplacement = node => {
			switch (node.type) {
				case 'Identifier':
					if (node.symbol && node.symbol.kind === 'parameter') {
						const replacement = paramMap.get(node.name);
						if (replacement) {
							const clonedReplacement = this.cloneAST(replacement);
							clonedReplacement.location = node.location;
							clonedReplacement.symbol = symbolMapper.lookup(replacement.name);
							/*
							Renamed in place rather than swapped into its parent:
							a clone keeps the ORIGINAL's `parent`, so `replaceNode`
							edited the function's own body -- and inlining the
							function a second time then renamed the original's
							parameters, leaving the newer copy referring to names
							that belong to the earlier inlining.
							*/
							this.replaceNode(node, clonedReplacement);
						}
					}
					break;
			}
		};

		doReplacement(node);

		const tsrc = node.getAttribute('totalSource');
		if (tsrc && tsrc.type === 'Identifier') {
			/*
			Attributes are shared with the node this was cloned from, so `tsrc`
			may well be the ORIGINAL function's identifier. Replacing it would
			rename the function's own body -- and inlining it a second time then
			produced a copy referring to the parameters of the FIRST inlining.
			Only this node's attribute is updated.
			*/
			const tsrcReplacement = paramMap.get(tsrc.name);
			if (tsrcReplacement) {
				const clonedReplacement = this.cloneAST(tsrcReplacement);
				clonedReplacement.location = tsrc.location;
				clonedReplacement.symbol = symbolMapper.lookup(tsrcReplacement.name);
				node.setAttribute('totalSource', clonedReplacement);
			}
		}
		
		// 递归处理子节点
		if (node.children) {
			node.children.forEach(child => this.replaceParametersInAST(child, paramMap, funcNode, symbolMapper));
		}
		
		// 处理特定字段
		const fieldsToCheck = [
			'functions', 'globalDeclarations', 'typeDefinitions',
			'statements', 'expression', 'test', 'consequent', 'alternate',
			'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
			'declarators', 'arguments', 'callee', 'initializer'
		];
		
		for (const field of fieldsToCheck) {
			if (Array.isArray(node[field])) {
				node[field].forEach(item => {
					if (item && typeof item === 'object') {
						this.replaceParametersInAST(item, paramMap, funcNode, symbolMapper);
					}
				});
			} else if (node[field] && typeof node[field] === 'object') {
				this.replaceParametersInAST(node[field], paramMap, funcNode, symbolMapper);
			}
		}
	}

	/**
	 * 提取并替换返回语句
	 * @returns {ASTNode|undefined} 返回值，如果没有返回语句则返回undefined
	 */
	extractAndReplaceReturns(node, parentNode, callNode) {
		let returnValue = undefined;
		let hasReturn = false;
		
		const processNode = (currentNode, currentParent) => {
			if (!currentNode) return;
			
			if (currentNode.type === 'ReturnStatement') {
				hasReturn = true;
				if (currentNode.argument) {
					returnValue = this.cloneAST(currentNode.argument);
				}
				
				// 删除返回语句
				if (currentParent && currentParent.statements) {
					const index = currentParent.statements.indexOf(currentNode);
					if (index !== -1) {
						currentParent.statements.splice(index, 1);
					}
				}
				return true; // 停止处理
			}
			
			// 递归处理子节点
			if (currentNode.children) {
				for (let i = 0; i < currentNode.children.length; i++) {
					const child = currentNode.children[i];
					if (processNode(child, currentNode)) {
						return true;
					}
				}
			}
			
			return false;
		};
		
		processNode(node, null);
		
		// 如果没有返回语句，检查是否需要创建void返回值
		if (!hasReturn && callNode.parent.type === 'ExpressionStatement') {
			returnValue = null; // 表示没有返回值
		}
		
		return returnValue;
	}

	/**
	 * 检查函数是否有副作用
	 */
	functionHasSideEffects(funcNode) {
		/*
		let hasSideEffects = false;
		
		const checkNode = (node) => {
			if (!node) return;
			
			switch (node.type) {
				case 'FunctionCall':
				case 'BuiltinCall':
					return true;
//				case 'AssignmentExpression':
				case 'UnaryExpression':
					if (node.operator === '++' || node.operator === '--') {
						hasSideEffects = true;
					}
					break;
			}
			
			if (node.children) {
				node.children.forEach(child => checkNode(child));
			}
		};
		
		checkNode(funcNode.body);
		return hasSideEffects;
		*/
		if (funcNode.body) {
			return this.hasSideEffects(funcNode.body);
		} else {
			return false;
		}
	}

	/**
	 * 清理全局声明 (Probably unused)
	 */
	cleanupGlobalDeclarations() {
		if (!this.ast || this.ast.type !== 'Program') return;
		
		// 清理空的变量声明
		if (this.ast.globalDeclarations) {
			const originalLength = this.ast.globalDeclarations.length;
			this.ast.globalDeclarations = this.ast.globalDeclarations.filter(decl => {
				if (decl.type !== 'VariableDeclaration') return true;
				
				// 检查声明符
				if (!decl.declarators || decl.declarators.length === 0) {
					this.modified = true;
					this.logOptimization('Removed empty global variable declaration');
					return false;
				}
				
				// 检查是否有未使用的声明符
				const usefulDeclarators = decl.declarators.filter(declarator => {
					if (!declarator.name) return false;
					
					// 检查是否被使用
					const symbol = this.globalScope.lookup(declarator.name);
					if (!symbol) return true;
					
					if (symbol.readCount === 0 && symbol.writeCount === 0) {
						// 未使用的变量
						if (declarator.initializer && this.hasSideEffects(declarator.initializer)) {
							// 有副作用的初始化，需要保留
							return true;
						}
						return false;
					}
					
					return true;
				});
				
				if (usefulDeclarators.length === 0) {
					this.modified = true;
					this.logOptimization(`Removed global variable declaration with no used variables`);
					return false;
				}
				
				if (usefulDeclarators.length !== decl.declarators.length) {
					decl.declarators = usefulDeclarators;
					this.modified = true;
				}
				
				return true;
			});
			
			if (this.ast.globalDeclarations.length !== originalLength) {
				this.modified = true;
			}
		}
		
		// 清理未使用的类型定义
		if (this.ast.typeDefinitions) {
			const originalLength = this.ast.typeDefinitions.length;
			this.ast.typeDefinitions = this.ast.typeDefinitions.filter(typeDef => {
				if (!typeDef.name) return true; // 匿名类型定义，保留
				
				// 检查类型是否被使用
				const typeName = typeDef.name;
				const isTypeUsed = this.isTypeUsed(typeName);
				
				if (!isTypeUsed && typeDef.type !== 'TypedefDeclaration') {
					this.modified = true;
					// this.addWarning(`Removed unused type definition '${typeName}'`);
					return false;
				}
				
				return true;
			});
			
			if (this.ast.typeDefinitions.length !== originalLength) {
				this.modified = true;
			}
		}
		
		// 清理空函数声明（没有函数体）
		if (this.ast.functions) {
			const originalLength = this.ast.functions.length;
			this.ast.functions = this.ast.functions.filter(func => {
				if (!func.body && func.name !== 'main') {
					// 函数声明（不是定义），可以删除
					this.modified = true;
					this.logOptimization(`Removed unused function declaration '${func.name}'`);
					return false;
				}
				
				return true;
			});
			
			if (this.ast.functions.length !== originalLength) {
				this.modified = true;
			}
		}
	}

	/**
	 * 检查类型是否被使用
	 */
	isTypeUsed(typeName) {
		let isUsed = false;
		
		const checkNode = (node) => {
			if (!node || isUsed) return;
			
			// 检查类型说明符
			if (node.type === 'TypeSpecifier' && node.typeName === typeName) {
				isUsed = true;
				return;
			}
			
			// 检查标识符（可能是typedef定义的类型）
			if (node.type === 'Identifier' && node.name === typeName) {
				// 需要检查上下文，确认是类型使用而不是变量使用
				// 简化处理：假设所有匹配都是类型使用
				isUsed = true;
				return;
			}
			
			// 递归检查子节点
			if (node.children) {
				for (const child of node.children) {
					if (isUsed) break;
					checkNode(child);
				}
			}
			
			// 检查特定字段
			const fieldsToCheck = [
				'functions', 'globalDeclarations', 'typeDefinitions',
				'statements', 'expression', 'test', 'consequent', 'alternate',
				'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
				'declarators', 'arguments', 'callee', 'initializer'
			];
			
			for (const field of fieldsToCheck) {
				if (isUsed) break;
				
				if (Array.isArray(node[field])) {
					for (const item of node[field]) {
						if (isUsed) break;
						if (item && typeof item === 'object') {
							checkNode(item);
						}
					}
				} else if (node[field] && typeof node[field] === 'object') {
					checkNode(node[field]);
				}
			}
		};
		
		checkNode(this.ast);
		return isUsed;
	}

	/**
	 * 克隆AST节点
	 */
	/**
	 * Point every node of a CLONED subtree at its parent WITHIN that subtree.
	 *
	 * `cloneAST` copies `parent` from the original, so a clone's root still
	 * points into the original tree. That leaks: `replaceNode` edits
	 * `oldNode.parent`, so inlining a function a SECOND time renamed the
	 * identifiers of the ORIGINAL body -- and the second copy then referred to
	 * the parameters of the first inlining (names belonging to a scope that is
	 * not an ancestor of it), which failed as "Unknown variable".
	 *
	 * @param {any} root
	 * @param {any?} [parent]
	 * @returns {any} root
	 */
	reparentCloned(root, parent = null) {
		const seen = new Set();
		const skip = new Set(['parent', 'scope', 'symbol', '_attributes', 'dataType', 'location']);
		const fix = (node, from) => {
			if (!node || typeof node !== 'object' || seen.has(node)) return;
			seen.add(node);
			node.parent = from;
			const visit = child => {
				if (!child || typeof child !== 'object') return;
				if (Array.isArray(child)) { child.forEach(visit); return; }
				if (typeof child.type !== 'string') return;
				fix(child, node);
			};
			for (const key of Object.keys(node)) {
				if (skip.has(key)) continue;
				visit(node[key]);
			}
		};
		fix(root, parent);
		return root;
	}

	cloneAST(node) {
		if (!node) return null;
		// console.log("Now cloning AST",node);	// debug ...
		
		// 创建新节点
		const clone = new ASTNode(node.type, node.location);
		clone.parent = node.parent;
		clone.scope = node.scope;
		clone.symbol = node.symbol;

		// 复制属性
		for (const [key, value] of node._attributes) {
			clone.setAttribute(key, value);
		}
		
		// 复制特定字段
		switch (node.type) {
			case 'Program':
				break;
				
			case 'FunctionDeclaration':
				clone.name = node.name;
				clone.isInline = node.isInline || false;
				break;
				
			case 'VariableDeclaration':
				clone.type = node.type ? this.cloneAST(node.type) : null;
				clone.storageClass = node.storageClass;
				break;
				
			case 'VariableDeclarator':
			case 'Declarator':
				clone.name = node.name;
				break;
				
			case 'Identifier':
				clone.name = node.name;
				break;
				
			case 'NumericLiteral':
				clone.value = node.value;
				clone.raw = node.raw;
				break;
				
			case 'StringLiteral':
				clone.value = node.value;
				clone.raw = node.raw;
				break;

			case 'AsmStatement':
				clone.code = node.code;
				break;
				
			case 'CharacterLiteral':
				/*
				The clone is a plain `ASTNode`, so a field the switch does not
				name is simply absent -- and `visitCharacterLiteral` reads `raw`,
				so a cloned character literal used to reach codegen textless and
				crash (docs/OPEN_WORK.md 3.1).
				*/
				clone.value = node.value;
				clone.raw = node.raw;
				break;
				
			case 'AssignmentExpression':
			case 'BinaryExpression':
				clone.operator = node.operator;
				break;
				
			case 'UnaryExpression':
				clone.operator = node.operator;
				clone.prefix = node.prefix !== undefined ? node.prefix : true;
				break;
				
			case 'IfStatement':
				break;
				
			case 'WhileStatement':
				break;
				
			case 'DoWhileStatement':
				break;
				
			case 'ForStatement':
				break;
				
			case 'ReturnStatement':
				break;
				
			case 'CompoundStatement':
				break;
				
			case 'ExpressionStatement':
				break;
				
			case 'FunctionCall':
				break;
				
			case 'BuiltinCall':
				clone.functionName = node.functionName;
				break;
				
			case 'MemberExpression':
				clone.setAttribute('computed', node.getAttribute('computed') || false);
				/*
				`memberInfo` is a FIELD, not an attribute, so an inlined body
				lost it -- and then `q.data = src` was no longer recognised as
				a handle member: it fell back to an element copy that looped
				over the handle's (zero) length. The member's own state
				(`isHandleMember`, read-only and slice-offset flags) has to
				survive cloning for the same reason.
				*/
				clone.memberInfo = node.memberInfo ?? null;
				break;

			case 'CastExpression':
				/*
				A cast carries its type node and operand as FIELDS, not children
				of the generic walker. Losing them turned an inlined compound
				literal `(struct P){...}` into its first value.
				*/
				clone.typeNode = this.cloneAST(node.typeNode);
				clone.expression = this.cloneAST(node.expression);
				clone.dataType = node.dataType;
				clone.compoundSymbol = node.compoundSymbol;
				break;
				
			default:
				// 默认处理：复制子节点
				break;
		}

		if (node.children) {
			node.children.forEach(child => clone.addChild(this.cloneAST(child)));
		}
		
		const fieldsToCheck = [
				'functions', 'globalDeclarations', 'typeDefinitions', 'returnType',
				'statements', 'expression', 'test', 'consequent', 'alternate', 'parameters',
				'body', 'discriminant', 'init', 'update', 'argument', 'left', 'right',
				'declarators', 'arguments', 'callee', 'initializer'
			];
			
		for (const field of fieldsToCheck) {
			if (Array.isArray(node[field])) {
				clone[field] = node[field].map(elem => {
					const result = this.cloneAST(elem);
					result.parent = clone;
					return result;
				});
			} else if (node[field] && typeof node[field] === 'object') {
				clone[field] = this.cloneAST(node[field]);
				clone[field].parent = clone;
			}
		}

		clone.dataType = node.dataType;
		
		return clone;
	}

	/**
	 * 移除死代码
	 * @param {ASTNode} node - 要处理的AST节点
	 * @returns {boolean} - 返回是否进行了修改
	 */
	removeDeadCode(node) {
		if (!node) return false;
		
		let modified = false;
		
		switch (node.type) {
			case 'CompoundStatement':
				modified = this.removeDeadCodeInCompoundStatement(node);
				break;
				
			case 'IfStatement':
				modified = this.removeDeadCodeInIfStatement(node);
				break;
				
			case 'WhileStatement':
			case 'DoWhileStatement':
				modified = this.removeDeadCodeInLoopStatement(node);
				break;
				
			case 'ForStatement':
				modified = this.removeDeadCodeInForStatement(node);
				break;
				
			case 'SwitchStatement':
				modified = this.removeDeadCode(node.body);
				break;
				
			case 'FunctionDeclaration':
				if (node.body) {
					modified = this.removeDeadCode(node.body);
				}
				break;
				
			default:
				// 递归处理子节点
				modified = this.recursivelyRemoveDeadCode(node);
				break;
		}
		
		// 如果修改了当前节点，可能需要进一步处理
		if (modified) {
			this.modified = true;
		}
		
		return modified;
	}

	/**
	 * 递归移除死代码
	 * @param {ASTNode} node - 要处理的AST节点
	 * @returns {boolean} - 返回是否进行了修改
	 */
	recursivelyRemoveDeadCode(node) {
		if (!node) return false;
		
		let modified = false;
		
		// 根据节点类型处理不同的子节点
		switch (node.type) {
			case 'Program':
				// 处理函数和全局声明
				if (node.functions) {
					node.functions.forEach(func => {
						if (this.removeDeadCode(func)) {
							modified = true;
						}
					});
				}
				if (node.globalDeclarations) {
					node.globalDeclarations.forEach(decl => {
						if (this.removeDeadCode(decl)) {
							modified = true;
						}
					});
				}
				break;
				
			case 'ExpressionStatement':
				// ! Manually modified for experssion statement !
				node.children.forEach(expression => {
					modified = modified || this.recursivelyRemoveDeadCode(expression);
				});
				break;
				
			case 'VariableDeclaration':
				// 变量声明没有需要删除的死代码，但可能需要检查初始化器
				if (node.declarators) {
					node.declarators.forEach(declarator => {
						if (declarator.initializer) {
							if (this.recursivelyRemoveDeadCode(declarator.initializer)) {
								modified = true;
							}
						}
					});
				}
				break;
				
			case 'BinaryExpression':
				modified = this.recursivelyRemoveDeadCode(node.left) || 
						   this.recursivelyRemoveDeadCode(node.right);
				break;
				
			case 'UnaryExpression':
				modified = this.recursivelyRemoveDeadCode(node.argument);
				break;
				
			case 'AssignmentExpression':
				modified = this.recursivelyRemoveDeadCode(node.left) || 
						   this.recursivelyRemoveDeadCode(node.right);
				break;
				
			case 'FunctionCall':
			case 'BuiltinCall':
				if (node.callee) {
					modified = this.recursivelyRemoveDeadCode(node.callee);
				}
				if (node.arguments) {
					node.arguments.forEach(arg => {
						if (this.recursivelyRemoveDeadCode(arg)) {
							modified = true;
						}
					});
				}
				break;
				
			case 'MemberExpression':
				// 处理对象和属性
				if (node.object) {
					modified = this.recursivelyRemoveDeadCode(node.object);
				}
				if (node.property) {
					modified = modified || this.recursivelyRemoveDeadCode(node.property);
				}
				break;
				
			default:
				// 对于其他节点，递归处理所有子节点
				if (node.children) {
					node.children.forEach(child => {
						if (this.recursivelyRemoveDeadCode(child)) {
							modified = true;
						}
					});
				}
				break;
		}
		
		return modified;
	}

	/**
	 * 移除复合语句中的死代码
	 * @param {ASTNode} compoundStmt - 复合语句节点
	 * @returns {boolean} - 返回是否进行了修改
	 */
	removeDeadCodeInCompoundStatement(compoundStmt) {
		if (!compoundStmt || !compoundStmt.statements) return false;
		
		let modified = false;
		let newStatements = [];
		let hasUnconditionalControlFlow = false;
		
		for (let i = 0; i < compoundStmt.statements.length; i++) {
			const stmt = compoundStmt.statements[i];
			
			// 如果已经有无条件控制流（如return、break、continue、goto），
			// 则后面的语句都是死代码
			if (hasUnconditionalControlFlow) {
				// 标记为已修改
				modified = true;
				this.logOptimization(`Removed dead code after unconditional control flow in compound statement`);
				continue;
			}
			
			// 检查当前语句是否是无条件控制流
			if (this.isUnconditionalControlFlow(stmt)) {
				hasUnconditionalControlFlow = true;
			}
			
			// 递归处理当前语句中的死代码
			if (this.removeDeadCode(stmt)) {
				modified = true;
			}
			
			// 如果语句仍然有效（没有被完全删除），则保留它
			if (!this.isNullStatement(stmt)) {
				newStatements.push(stmt);
			} else {
				modified = true;
			}
		}
		
		// 更新语句列表
		if (modified) {
			compoundStmt.statements = newStatements;
		}
		
		return modified;
	}

	/**
	 * 移除if语句中的死代码
	 * @param {ASTNode} ifStmt - if语句节点
	 * @returns {boolean} - 返回是否进行了修改
	 */
	removeDeadCodeInIfStatement(ifStmt) {
		if (!ifStmt) return false;
		
		let modified = false;
		
		// 处理条件表达式
		if (ifStmt.test && this.recursivelyRemoveDeadCode(ifStmt.test)) {
			modified = true;
		}
		
		// 处理then分支
		if (ifStmt.consequent && this.removeDeadCode(ifStmt.consequent)) {
			modified = true;
		}
		
		// 处理else分支
		if (ifStmt.alternate && this.removeDeadCode(ifStmt.alternate)) {
			modified = true;
		}
		
		// 如果条件总是为真或为假，可以优化整个if语句
		/*
		const testValue = this.evaluateConstantExpression(ifStmt.test);
		if (testValue !== undefined) {
			if (testValue) {
				// 条件为真，只保留then分支
				if (ifStmt.alternate) {
					// 删除else分支
					ifStmt.alternate = null;
					modified = true;
					this.logOptimization(`Removed else branch from always-true if statement`);
				}
			} else {
				// 条件为假，只保留else分支（如果有）
				if (ifStmt.alternate) {
					// 用else分支替换整个if语句
					// 注意：这里我们只标记修改，实际替换在调用者中处理
					this.logOptimization(`If statement with always-false condition can be replaced with else branch`);
				} else {
					// 没有else分支，整个if语句都可以删除
					// 注意：这里我们只标记修改，实际删除在调用者中处理
					this.logOptimization(`If statement with always-false condition and no else branch can be removed`);
				}
			}
		}
		
		return modified;
		*/
		// A new, integrated version
		// The difference is that it uses cached value and it has more explanations, probably
		// 使用分析阶段收集的信息进行优化
		const conditionValue = ifStmt.getAttribute('constantCondition');
		
		if (conditionValue !== undefined) {
			if (conditionValue) {
				// 条件总是为真
				if (ifStmt.alternate) {
					// 有else分支，可以删除else分支
					this.logOptimization(`Removing else branch from always-true if statement`);
					
					// 检查else分支是否有副作用
					const elseHasSideEffects = ifStmt.getAttribute('alternateHasSideEffects');
					if (elseHasSideEffects) {
						// else分支有副作用，不能完全删除，需要保留副作用
						this.preserveSideEffects(ifStmt.alternate);
					}
					
					// 删除else分支
					ifStmt.alternate = null;
					modified = true;
				}
				// 如果then分支没有副作用，整个if语句可能都可以删除
				// 但这需要谨慎，因为条件表达式可能有副作用
			} else {
				// 条件总是为假
				if (ifStmt.consequent) {
					// 有then分支，可以删除then分支
					this.logOptimization(`Removing then branch from always-false if statement`);
					
					// 检查then分支是否有副作用
					const thenHasSideEffects = ifStmt.getAttribute('consequentHasSideEffects');
					if (thenHasSideEffects) {
						// then分支有副作用，不能完全删除，需要保留副作用
						this.preserveSideEffects(ifStmt.consequent);
					}
					
					// 如果有else分支，将整个if语句替换为else分支
					if (ifStmt.alternate) {
						// 将if语句替换为else分支
						this.replaceNode(ifStmt, ifStmt.alternate);
						return true;
					} else {
						// 没有else分支，删除整个if语句
						// 但需要保留条件表达式的副作用（如果有）
						const conditionHasSideEffects = ifStmt.getAttribute('conditionHasSideEffects');
						if (conditionHasSideEffects) {
							// 条件有副作用，将if语句替换为条件表达式
							this.replaceNode(ifStmt, ifStmt.test);
							return true;
						} else {
							// 条件没有副作用，删除整个if语句
							this.replaceNode(ifStmt, null);
							return true;
						}
					}
				}
			}
		}
		
		return modified;
	}
	
		/**
	 * 保留语句的副作用
	 * @param {ASTNode} stmt - 要处理的语句
	 * @returns {ASTNode} - 保留副作用后的新节点
	 */
	preserveSideEffects(stmt) {
		if (!stmt) return null;
		
		// 检查语句是否有副作用 (Not necessary and result in errors)
		/*if (!this.hasSideEffects(stmt)) {
			return null;
		}*/
		
		switch (stmt.type) {
				
			case 'CompoundStatement':
				// 对于复合语句，提取所有有副作用的子语句
				const sideEffectStatements = [];
				if (stmt.statements) {
					stmt.statements.forEach(child => {
						const preserved = this.preserveSideEffects(child);
						if (preserved) {
							// 如果保留的是语句，直接添加
							if (preserved.type === 'CompoundStatement' && preserved.statements) {
								sideEffectStatements.push(...preserved.statements);
							} else {
								// 否则创建一个表达式语句
								const exprStmt = new ASTNode('ExpressionStatement');
								exprStmt.addChild(preserved);
								sideEffectStatements.push(exprStmt);
							}
						}
					});
				}
				
				if (sideEffectStatements.length === 0) {
					return null;
				} else if (sideEffectStatements.length === 1) {
					return sideEffectStatements[0].children[0] || sideEffectStatements[0];
				} else {
					const newCompound = ASTBuilder.compoundStatement();
					newCompound.statements = sideEffectStatements;
					return newCompound;
				}
				
			case 'IfStatement':
				// 对于if语句，需要保留条件和分支中的副作用
				const preservedTest = stmt.test ? stmt.test : null;
				const preservedConsequent = stmt.consequent ? this.preserveSideEffects(stmt.consequent) : null;
				const preservedAlternate = stmt.alternate ? this.preserveSideEffects(stmt.alternate) : null;
				
				// 创建一个新的if语句只包含副作用
				if (preservedTest && (preservedConsequent || preservedAlternate)) {
					const newIf = new ASTNode('IfStatement');
					newIf.test = preservedTest;
					newIf.consequent = preservedConsequent;
					newIf.alternate = preservedAlternate;
					return newIf;
				} else if (preservedTest) {
					// 只有条件有副作用
					return preservedTest;
				} else {
					return null;
				}
				
			default:
				// 对于其他类型的语句，保留整个语句
				return stmt;
		}
	}

	/**
	 * 移除循环语句中的死代码
	 * @param {ASTNode} loopStmt - 循环语句节点
	 * @returns {boolean} - 返回是否进行了修改
	 * @remark (See code)
	 */
		removeDeadCodeInLoopStatement(loopStmt) {
		if (!loopStmt) return false;
		
		let modified = false;
		
		// 处理条件表达式
		if (loopStmt.test && this.recursivelyRemoveDeadCode(loopStmt.test)) {
			modified = true;
		}
		
		// 处理循环体
		if (loopStmt.body && this.removeDeadCode(loopStmt.body)) {
			modified = true;
		}
		
		// 使用分析阶段收集的信息进行优化
		const conditionValue = loopStmt.getAttribute('constantCondition');
		const neverExecuted = loopStmt.getAttribute('neverExecuted');
		const infiniteLoop = loopStmt.getAttribute('infiniteLoop');
		
		if (neverExecuted) {
			// 循环永远不会执行
			this.logOptimization(`Removing never-executed loop`);
			
			// 检查初始化部分是否有副作用
			// 对于while循环，没有独立的初始化部分，但条件可能有副作用
			const conditionHasSideEffects = loopStmt.getAttribute('conditionHasSideEffects');
			if (conditionHasSideEffects) {
				// 条件有副作用，将循环替换为条件表达式
				this.replaceNode(loopStmt, loopStmt.test);
				return true;
			} else {
				// 条件没有副作用，删除整个循环
				this.replaceNode(loopStmt, null);
				return true;
			}
		}
		
		// Notice: constant condition doesn't mean infinity loop. According to current implementation, it means the circumstance of the initial scan!
		
		// 注意：对于无限循环，我们只是标记，不删除，因为无限循环可能是故意的
		// 但在代码生成阶段可以减少指令条数
		
		return modified;
	}

	removeDeadCodeInForStatement(forStmt) {
		if (!forStmt) return false;
		
		let modified = false;
		
		// 处理初始化部分
		if (forStmt.init && this.recursivelyRemoveDeadCode(forStmt.init)) {
			modified = true;
		}
		
		// 处理条件部分
		if (forStmt.test && this.recursivelyRemoveDeadCode(forStmt.test)) {
			modified = true;
		}
		
		// 处理更新部分
		if (forStmt.update && this.recursivelyRemoveDeadCode(forStmt.update)) {
			modified = true;
		}
		
		// 处理循环体
		if (forStmt.body && this.removeDeadCode(forStmt.body)) {
			modified = true;
		}
		
		// 使用分析阶段收集的信息进行优化
		const conditionValue = forStmt.getAttribute('constantCondition');
		const neverExecuted = forStmt.getAttribute('neverExecuted');
		const infiniteLoop = forStmt.getAttribute('infiniteLoop');
		const wasOptimized = forStmt.getAttribute('wasOptimized');
		const iterationCount = forStmt.getAttribute('iterationCount');
		
		if (neverExecuted) {
			// 循环永远不会执行
			this.logOptimization(`Removing never-executed for loop`);
			
			// 检查初始化和条件是否有副作用
			const initHasSideEffects = forStmt.getAttribute('initHasSideEffects');
			const conditionHasSideEffects = forStmt.getAttribute('conditionHasSideEffects');
			
			// 如果有副作用，需要保留它们
			if (initHasSideEffects || conditionHasSideEffects) {
				// 创建一个包含副作用的复合语句
				const compoundStmt = ASTBuilder.compoundStatement();
				
				// 添加初始化（如果有）
				if (forStmt.init) {
					compoundStmt.statements.push(forStmt.init);
				}
				
				// 添加条件（如果有副作用）
				if (conditionHasSideEffects && forStmt.test) {
					// 将条件转换为表达式语句
					const exprStmt = new ASTNode('ExpressionStatement');
					exprStmt.addChild(forStmt.test);
					compoundStmt.statements.push(exprStmt);
				}
				
				// 用复合语句替换循环
				this.replaceNode(forStmt, compoundStmt);
				return true;
			} else {
				// 没有副作用，删除整个循环
				this.replaceNode(forStmt, null);
				return true;
			}
		}
		
		// 如果循环已被优化，可以进一步简化
		if (wasOptimized && iterationCount !== undefined) {
			if (iterationCount === 1) {
				// 只有一次迭代，可以展开
				this.logOptimization(`Unrolling single-iteration for loop`);
				
				// 创建复合语句代替循环
				const compoundStmt = ASTBuilder.compoundStatement();
				
				// 添加初始化
				if (forStmt.init) {
					compoundStmt.statements.push(forStmt.init);
				}
				
				// 添加循环体（一次）
				if (forStmt.body) {
					if (forStmt.body.type === 'CompoundStatement') {
						// 直接添加循环体内的语句
						compoundStmt.statements.push(...forStmt.body.statements);
					} else {
						compoundStmt.statements.push(forStmt.body);
					}
				}
				
				// 添加更新（但只执行一次）
				if (forStmt.update) {
					const updateStmt = new ASTNode('ExpressionStatement');
					updateStmt.addChild(forStmt.update);
					compoundStmt.statements.push(updateStmt);
				}
				
				this.replaceNode(forStmt, compoundStmt);
				return true;
			}
		}
		
		// 对于无限循环，我们只是标记，不删除
		
		return modified;
	}
	
	// I guess this function has become useless:
	/**
	 * 检查语句是否是无条件控制流
	 * @param {ASTNode} stmt - 语句节点
	 * @returns {boolean} - 如果是无条件控制流则返回true
	 */
	isUnconditionalControlFlow(stmt) {
		if (!stmt) return false;
		
		switch (stmt.type) {
			case 'ReturnStatement':
				// return语句总是无条件控制流
				return true;
				
			case 'BreakStatement':
			case 'ContinueStatement':
				// break和continue在循环或switch中是控制流
				// 这里我们简化处理，认为它们总是控制流
				return true;
				
			case 'IfStatement':
				// if语句只有在两个分支都有控制流时才是无条件控制流
				if (stmt.alternate) {
					return this.hasUnconditionalControlFlow(stmt.consequent) && 
						   this.hasUnconditionalControlFlow(stmt.alternate);
				}
				return false;
				
			case 'CompoundStatement':
				// 复合语句只有在包含无条件控制流时才可能
				return this.hasUnconditionalControlFlowInCompound(stmt);
				
			default:
				return false;
		}
	}

	/**
	 * 检查节点是否包含无条件控制流
	 * @param {ASTNode} node - 节点
	 * @returns {boolean} - 如果包含无条件控制流则返回true
	 */
	hasUnconditionalControlFlow(node) {
		if (!node) return false;
		
		// 如果是无条件控制流语句
		if (this.isUnconditionalControlFlow(node)) {
			return true;
		}
		
		// 递归检查子节点
		switch (node.type) {
			case 'CompoundStatement':
				return this.hasUnconditionalControlFlowInCompound(node);
				
			case 'IfStatement':
				if (node.alternate) {
					return this.hasUnconditionalControlFlow(node.consequent) && 
						   this.hasUnconditionalControlFlow(node.alternate);
				}
				return false;
				
			default:
				// 检查所有子节点
				if (node.children) {
					for (const child of node.children) {
						if (this.hasUnconditionalControlFlow(child)) {
							return true;
						}
					}
				}
				return false;
		}
	}

	/**
	 * 检查复合语句中是否包含无条件控制流
	 * @param {ASTNode} compoundStmt - 复合语句节点
	 * @returns {boolean} - 如果包含无条件控制流则返回true
	 */
	hasUnconditionalControlFlowInCompound(compoundStmt) {
		if (!compoundStmt || !compoundStmt.statements) return false;
		
		for (const stmt of compoundStmt.statements) {
			if (this.hasUnconditionalControlFlow(stmt)) {
				return true;
			}
		}
		
		return false;
	}

	/**
	 * 检查是否为空语句
	 * @param {ASTNode} stmt - 语句节点
	 * @returns {boolean} - 如果是空语句则返回true
	 * @remark Modified about expression statement.
	 */
	isNullStatement(stmt) {
		if (!stmt) return true;
		
		// 空表达式语句
		if (stmt.type === 'ExpressionStatement' && !stmt.children) {
			return true;
		}
		
		// 空的复合语句
		if (stmt.type === 'CompoundStatement' && 
			(!stmt.statements || stmt.statements.length === 0)) {
			return true;
		}
		
		// 已经被标记为删除的节点
		if (stmt.type === 'DeletedStatement') {
			return true;
		}
		
		return false;
	}
	
		/**
	 * 清理空语句
	 * @param {ASTNode} node - 要处理的AST节点
	 * @returns {boolean} - 返回是否进行了修改
	 */
	cleanupEmptyStatements(node) {
		if (!node) return false;
		
		let modified = false;
		
		switch (node.type) {
			case 'CompoundStatement':
				if (node.statements) {
					const originalLength = node.statements.length;
					
					// 过滤掉空语句
					node.statements = node.statements.filter(stmt => !this.isNullStatement(stmt));
					
					if (node.statements.length !== originalLength) {
						modified = true;
						this.logOptimization(`Removed empty statements from compound statement`);
					}
					
					// 递归清理每个语句
					node.statements.forEach(stmt => {
						if (this.cleanupEmptyStatements(stmt)) {
							modified = true;
						}
					});
				}
				break;
				
			case 'IfStatement':
				modified = this.cleanupEmptyStatements(node.consequent) || 
						   (node.alternate ? this.cleanupEmptyStatements(node.alternate) : false);
				break;
				
			case 'WhileStatement':
			case 'DoWhileStatement':
				modified = this.cleanupEmptyStatements(node.body);
				break;
				
			case 'ForStatement':
				modified = this.cleanupEmptyStatements(node.body);
				break;
				
			case 'SwitchStatement':
				modified = this.cleanupEmptyStatements(node.body);
				break;
				
			default:
				// 递归处理子节点
				if (node.children) {
					node.children.forEach(child => {
						if (this.cleanupEmptyStatements(child)) {
							modified = true;
						}
					});
				}
				break;
		}
		
		return modified;
	}

	/**
	 * 
	 * @param {constantInfo} object 
	 */
	canHaveConstantEval(object) {
		return ['number', 'string'].includes(typeof object);
	}

}
