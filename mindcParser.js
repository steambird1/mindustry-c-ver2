import { makeDiagnostic } from "./mindcDiagnostics.js";

import { AttributeClass, ASTNode,
    CastExpression, TypeSpecifierNode, 
    ASTBuilder, __convert, objectList,
	liquidList, unitList, buildingList
 } from "./mindcBase.js";

import { TokenType, Lexer, Token } from "./mindcLexer.js";

const TOKEN_DISPLAY = {
	[TokenType.SEMICOLON]: "';'",
	[TokenType.COMMA]: "','",
	[TokenType.DOT]: "'.'",
	[TokenType.LEFT_PAREN]: "'('",
	[TokenType.RIGHT_PAREN]: "')'",
	[TokenType.LEFT_BRACE]: "'{'",
	[TokenType.RIGHT_BRACE]: "'}'",
	[TokenType.LEFT_BRACKET]: "'['",
	[TokenType.RIGHT_BRACKET]: "']'",
	[TokenType.COLON]: "':'",
	[TokenType.EOF]: 'end of file'
};

/** Punctuation that can be supplied by a simple insert fix. */
const TOKEN_INSERT_TEXT = {
	[TokenType.SEMICOLON]: ';',
	[TokenType.COMMA]: ',',
	[TokenType.RIGHT_PAREN]: ')',
	[TokenType.RIGHT_BRACE]: '}',
	[TokenType.RIGHT_BRACKET]: ']',
	[TokenType.COLON]: ':'
};

/**
 * Tokens that may begin an expression.
 *
 * This is the set `parsePrimaryExpression()` accepts, plus the unary
 * operators it consumes before delegating. It exists so a control statement
 * can tell "the condition has not been written yet" from "the condition is
 * malformed": the former must not call `parseExpression()` at all, or the
 * expression parser consumes the following `}` and turns one missing
 * condition into a pile of end-of-file errors.
 */
const EXPRESSION_START_TOKENS = new Set([
	TokenType.IDENTIFIER, TokenType.NUMBER, TokenType.STRING,
	TokenType.CHARACTER, TokenType.NULL, TokenType.TRUE, TokenType.FALSE,
	TokenType.PREDEFINED_CONSTANT, TokenType.LEFT_PAREN, TokenType.LEFT_BRACE,
	TokenType.SIZEOF, TokenType.WIDTHOF, TokenType.BYNAME, TokenType.REMOTE,
	TokenType.ASM, TokenType.DRAW, TokenType.PRINT, TokenType.PRINTCHAR,
	TokenType.FORMAT, TokenType.DRAWFLUSH, TokenType.PRINTFLUSH,
	TokenType.GETLINK, TokenType.UNITBIND, TokenType.UNITCONTROL,
	TokenType.UNITRADAR, TokenType.UNITLOCATE, TokenType.CONTROL,
	TokenType.RADAR, TokenType.SENSOR, TokenType.SET, TokenType.OP,
	TokenType.LOOKUP, TokenType.WAIT, TokenType.STOP, TokenType.END,
	TokenType.JUMP, TokenType.READ, TokenType.WRITE,
	// unary operators
	TokenType.PLUS, TokenType.MINUS, TokenType.NOT, TokenType.BITWISE_NOT,
	TokenType.INCREMENT, TokenType.DECREMENT, TokenType.MULTIPLY,
	TokenType.BITWISE_AND
]);

/**
 * Tokens that end the current statement list.
 *
 * A statement parser must not treat `}` (the enclosing block's closing
 * brace), `case`/`default` (switch markers) or EOF as the start of an
 * expression. Keeping these in place is what lets the enclosing construct
 * recover and consume its own brace.
 */
const STATEMENT_BOUNDARY_TOKENS = new Set([
	TokenType.RIGHT_BRACE, TokenType.EOF, TokenType.CASE,
	TokenType.DEFAULT, TokenType.ELSE
]);

/**
 * Everything `parseTypeQualifiers()` accepts. `lookaheadForFunction()` has to
 * skip the same set before the type, or a declaration such as
 * `near int *f()` is not recognised as a function at all.
 */
const TYPE_QUALIFIER_TOKENS = [
	TokenType.CONST, TokenType.VOLATILE,
	TokenType.STATIC, TokenType.PERSISTENT,
	TokenType.EXTERN, TokenType.AUTO, TokenType.REGISTER,
	TokenType.NEAR, TokenType.BYNAME, TokenType.RESTRICT,
	TokenType.SHARED, TokenType.REMOTE
];

/**
 * Keywords that may share one basic type specifier (`unsigned long long`).
 * They are folded onto ONE name by `canonicalBasicType()`: every basic scalar
 * here is a single cell, so the words only matter as spellings.
 */
const BASIC_TYPE_TOKENS = [
	TokenType.VOID, TokenType.BOOL, TokenType.CHAR, TokenType.SHORT,
	TokenType.INT, TokenType.LONG, TokenType.FLOAT, TokenType.DOUBLE,
	TokenType.SIGNED, TokenType.UNSIGNED
];

/**
 * Fold a run of basic type keywords into the one-word name the type table
 * uses.
 *
 * `unsigned long` and `long` are the same cell at run time
 * (`docs/DIFFERENCES_FROM_C99.md` §3.1), so the choice between the two names
 * is cosmetic -- except where a word is observable. `char` must survive
 * (`char*` / `char[]` are this dialect's string forms), and `signed` /
 * `unsigned` must survive because bitfield sign extension reads them.
 *
 * The order of the words does not matter: C allows `unsigned long int`,
 * `long unsigned`, `int unsigned`, and all of them mean one thing.
 *
 * @param {string[]} words The keywords, in source order
 * @returns {string|null} The folded name, or `null` if the words do not form
 *   a valid C type specifier (`long float`, `signed unsigned`, `long char`,
 *   three `long`s, ...).
 */
function canonicalBasicType(words) {
	const count = word => words.filter(w => w === word).length;
	const has = word => count(word) > 0;
	const n = words.length;

	// `void` and `bool` (C's `_Bool`) are complete on their own.
	if (has('void')) return n === 1 ? 'void' : null;
	if (has('bool')) return n === 1 ? 'bool' : null;

	if (has('char')) {
		if (n === 1) return 'char';
		// `signed char` / `unsigned char`: keep `char`, the interesting half.
		return (n === 2 && (has('signed') || has('unsigned'))) ? 'char' : null;
	}
	if (has('float')) return n === 1 ? 'float' : null;
	if (has('double')) {
		if (n === 1) return 'double';
		return (n === 2 && has('long')) ? 'double' : null;
	}

	// Integer specifiers: [signed|unsigned] [short|long [long]] [int], in any
	// order. Anything left over means a word that does not belong there.
	if (has('long') && has('short')) return null;
	if (count('long') > 2) return null;
	if (count('short') > 1 || count('int') > 1) return null;
	if (count('signed') > 1 || count('unsigned') > 1) return null;
	if (has('signed') && has('unsigned')) return null;
	const used = count('long') + count('short') + count('int')
		+ count('signed') + count('unsigned');
	if (used !== n) return null;

	// `signed`/`unsigned` win the fold: they are the only words the backend
	// reads (`signed` sign-extends bitfields), so dropping them for a `long`
	// that means the same cell would lose information.
	if (has('unsigned')) return 'unsigned';
	if (has('signed')) return 'signed';
	if (has('long')) return 'long';
	if (has('short')) return 'short';
	return 'int';
}

function describeExpectedToken(type, value = null) {
	if (value !== null && value !== undefined) return `'${value}'`;
	return TOKEN_DISPLAY[type] ?? String(type);
}

function describeFoundToken(token) {
	if (!token || token.type === TokenType.EOF) return 'end of file';
	if (token.type === TokenType.IDENTIFIER) {
		return token.value ? `identifier '${token.value}'` : 'an identifier';
	}
	if (token.type === TokenType.NUMBER) return `number '${token.value}'`;
	if (token.type === TokenType.STRING) return `string '${token.value}'`;
	if (token.type === TokenType.CHARACTER) return `character '${token.value}'`;
	return TOKEN_DISPLAY[token.type] ?? `${token.type} '${token.value}'`;
}

export class Parser {
	/**
	 * 
	 * @param {Lexer} lexer 
	 * @param {AttributeClass} config 
	 */
    constructor(lexer, config = new AttributeClass()) {
        this.lexer = lexer;
        this.tokens = [];
        this.currentTokenIndex = 0;
        this.errors = [];
        this.currentScope = null;
		
		// 添加已知类型集合
        this.knownTypeNames = new Set([
            'int', 'char', 'float', 'void', 'double', 'long', 'short',
            'signed', 'unsigned', 'device', 'null_t', 'content_t',
			'item_t', 'liquid_t', 'unit_t', 'block_t', ...(config.getAttribute('extraTypes').map(
				/**
				 * 
				 * @param {TypeInfo} type 
				 * @returns {string}
				 */
				type => type.name
			) ?? [])
        ]);
		this.extraFunctions = config.getAttribute('extraFunctions') ?? [];
    }

    parse() {
        //this.lexer.tokenize();
        this.tokens = this.lexer.tokens;
        this.errors = [...this.lexer.errors];
        this.program = null;
        
        try {   
            const program = this.parseProgram();
            return {
                success: this.errors.length === 0,
                ast: program,
                errors: this.errors
            };
        } catch (error) {
            this.addInternalParseError(error);
            /*
            Do not throw away what was parsed before the failure. A language
            service can still index the typedefs, globals and functions that
            are already in the tree; `success` is false either way, so the
            compile pipeline will not run semantic analysis on a partial AST.
            */
            return {
                success: false,
                ast: this.program ?? null,
                errors: this.errors
            };
        }
    }

    // =============== 辅助方法 ===============

    getCurrentToken() {
        if (this.currentTokenIndex >= this.tokens.length) {
            return this.tokens[this.tokens.length - 1]; // EOF token
        }
        return this.tokens[this.currentTokenIndex];
    }

    peekToken(offset = 1) {
        const index = this.currentTokenIndex + offset;
        if (index >= this.tokens.length) {
            return this.tokens[this.tokens.length - 1]; // EOF token
        }
        return this.tokens[index];
    }

    consumeToken() {
		const gotToken = this.getCurrentToken();
        if (this.currentTokenIndex < this.tokens.length) {
            this.currentTokenIndex++;
        }
        return gotToken;	// This should be the logic...
    }

	/**
	 * Attach only the children that actually exist.
	 *
	 * The expression parsers return `null` for a malformed or absent
	 * expression; several statement/expression builders used to write
	 * `child.parent = node` unconditionally. One missing operand then became
	 * a `TypeError`, and `parse()`'s catch discarded the whole translation
	 * unit. Null is a normal outcome here, so linking must be the safe path.
	 *
	 * @param {ASTNode} parent
	 * @param {...ASTNode?} children
	 * @returns {ASTNode} parent
	 */
	link(parent, ...children) {
		for (const child of children) {
			if (child) child.parent = parent;
		}
		return parent;
	}

	/**
	 * A zero-width location immediately after a token, used when the thing
	 * that is missing belongs *there* -- not at whatever token happened to
	 * follow it.
	 *
	 * @param {Token?} token
	 * @returns {{line:number,column:number,index?:number,endLine:number,endColumn:number,endIndex?:number,length:number}}
	 */
	insertionAfter(token) {
		const loc = token?.location ?? this.getCurrentToken()?.location ?? {};
		const text = String(token?.raw || token?.value || '');
		const line = loc.line ?? 0;
		const column = (loc.column ?? 0) + text.length;
		const result = {
			line,
			column,
			endLine: line,
			endColumn: column,
			length: 0
		};
		if (typeof loc.index === 'number') {
			const index = loc.index + text.length;
			result.index = index;
			result.endIndex = index;
		}
		if (loc.filename !== undefined) result.filename = loc.filename;
		return result;
	}

	/**
	 * A structurally valid placeholder for an expression that could not be
	 * parsed.
	 *
	 * Parser errors stop the compile pipeline before semantic analysis, so
	 * this node never reaches code generation. It exists so tools that still
	 * walk the AST (hover, outline, semantic highlighting) do not meet a
	 * `null` child in an otherwise valid statement node.
	 *
	 * @param {Token|object?} where
	 * @returns {ASTNode}
	 */
	errorExpression(where = null) {
		const node = new ASTNode('ErrorExpression');
		const location = where?.location ?? where ?? this.getCurrentToken()?.location ?? null;
		if (location) node.location = location;
		node.setAttribute('isErrorRecovery', true);
		return node;
	}

	/** @returns {boolean} whether the current token can begin an expression */
	canStartExpression(token = this.getCurrentToken()) {
		return !!token && EXPRESSION_START_TOKENS.has(token.type);
	}

	/** @returns {boolean} whether the current token can begin a statement */
	canStartStatement(token = this.getCurrentToken()) {
		return !!token && !STATEMENT_BOUNDARY_TOKENS.has(token.type);
	}

	/**
	 * Parse the parenthesized condition of `if` / `while` / `do ... while` /
	 * `switch` with context-sensitive recovery.
	 *
	 * `ok` is false when the header itself is unusable. Callers use that to
	 * suppress a second "missing statement" error: `if` followed by `}` has
	 * one problem (there is no condition), not two.
	 *
	 * @param {string} keyword
	 * @param {Token?} keywordToken
	 * @returns {{test: ASTNode, ok: boolean, end: Token|object}}
	 */
	parseControlCondition(keyword, keywordToken) {
		const goal = keyword === 'switch' ? 'value' : 'condition';

		if (!this.matchToken(TokenType.LEFT_PAREN)) {
			const found = this.getCurrentToken();
			this.addError(
				`Expected '(' after '${keyword}'; the ${goal} is missing`,
				this.insertionAfter(keywordToken),
				{
					code: 'E_PARSE_EXPECTED_TOKEN',
					details: { expected: TokenType.LEFT_PAREN, found: found?.type },
					hints: [{ message: `write '(${goal})' after '${keyword}'` }]
				});
			return { test: this.errorExpression(keywordToken), ok: false, end: keywordToken };
		}

		const open = this.consumeToken();
		if (!this.canStartExpression()) {
			const found = this.getCurrentToken();
			this.addError(
				`Expected a ${goal} after '${keyword}('`,
				this.insertionAfter(open),
				{
					code: 'E_PARSE_EXPECTED_EXPRESSION',
					details: { expected: 'expression', found: found?.type },
					hints: [{ message: `write the ${goal} here` }]
				});
			/*
			An empty pair is a complete header as far as recovery is
			concerned. Consume the `)`, but never the following `}` -- that
			brace belongs to the enclosing block.
			*/
			if (this.matchToken(TokenType.RIGHT_PAREN)) {
				const close = this.consumeToken();
				return { test: this.errorExpression(open), ok: false, end: close };
			}
			return { test: this.errorExpression(open), ok: false, end: open };
		}

		const test = this.parseExpression();
		if (!test) {
			/*
			`parseExpression()` already reported the specific reason (for
			example "expected an expression after '+'"). Do not add a second
			generic message; just keep the statement shape valid.
			*/
			const close = this.matchToken(TokenType.RIGHT_PAREN)
				? this.consumeToken() : open;
			return { test: this.errorExpression(open), ok: false, end: close };
		}

		if (this.matchToken(TokenType.RIGHT_PAREN)) {
			const close = this.consumeToken();
			return { test, ok: true, end: close };
		}

		const close = this.expectToken(TokenType.RIGHT_PAREN);
		return { test, ok: true, end: close ?? test };
	}

	/**
	 * Parse a control statement's body, reporting a missing body at the end
	 * of the header rather than at the enclosing `}`.
	 *
	 * @param {{ok:boolean,end:Token|object}} condition
	 * @param {string} label how the header is named in the message
	 * @returns {ASTNode} a compound statement, empty when the body is missing
	 */
	parseControlBody(condition, label) {
		if (!this.canStartStatement()) {
			/*
			If the header itself failed, the first diagnostic already explains
			the problem. Reporting the body as well at the same place is the
			cascade this recovery exists to avoid.
			*/
			if (condition.ok) {
				const found = this.getCurrentToken();
				this.addError(
					`Expected a statement after ${label}`,
					this.insertionAfter(condition.end),
					{
						code: 'E_PARSE_EXPECTED_STATEMENT',
						details: { expected: 'statement', found: found?.type },
						hints: [{ message: `write a statement, or '{}' for an empty body` }]
					});
			}
			return ASTBuilder.compoundStatement();
		}
		return this.wrapToCompound(this.parseStatement());
	}

	/** Record an unexpected parser exception without discarding the unit. */
	addInternalParseError(error) {
		this.addError(
			`Internal parser error: ${error?.message ?? error}`,
			error?.location ?? this.getCurrentToken()?.location ?? null,
			{ code: 'E_PARSE_INTERNAL', details: { stack: error?.stack ?? null } });
	}

	/**
	 * Skip to a plausible top-level boundary after an internal parser error.
	 * A declaration ends at a top-level `;` or at its matching `}`.
	 */
	synchronizeTopLevel() {
		let depth = 0;
		while (!this.matchToken(TokenType.EOF)) {
			const token = this.consumeToken();
			if (token.type === TokenType.LEFT_BRACE) {
				depth += 1;
			} else if (token.type === TokenType.RIGHT_BRACE) {
				if (depth > 0) depth -= 1;
				if (depth === 0) return;
			} else if (token.type === TokenType.SEMICOLON && depth === 0) {
				return;
			}
		}
	}

    matchToken(expectedType, expectedValue = null) {
        const token = this.getCurrentToken();
        if (token.type === expectedType) {
            if (expectedValue === null || token.value === expectedValue) {
                return true;
            }
        }
        return false;
    }

    expectToken(expectedType, expectedValue = null) {
        const token = this.getCurrentToken();
        if (this.matchToken(expectedType, expectedValue)) {
            this.consumeToken();
            return token;
        }
        
        const expected = describeExpectedToken(expectedType, expectedValue);
        const foundLocation = {
            ...token.location,
            length: String(token.raw || token.value || '').length
        };
        const insert = TOKEN_INSERT_TEXT[expectedType] ?? null;
        const extra = {
            code: 'E_PARSE_EXPECTED_TOKEN',
            details: { expected: expectedValue ?? expectedType, found: token.type }
        };
        if (insert && token.location) {
            extra.hints = [{ message: `insert '${insert}' here` }];
            extra.fix = {
                range: {
                    start: { ...token.location },
                    end: { ...token.location }
                },
                text: insert
            };
        }
        this.addError(
            `Expected ${expected}, but found ${describeFoundToken(token)}`,
            foundLocation,
            extra);
        /*
        Return a placeholder instead of null. Callers commonly read `.value`
        immediately; returning null turned an ordinary syntax error into an
        "Internal parser error" stack trace.
        */
        const missing = new Token(expectedType, expectedValue ?? '', token.location, '');
        missing.isMissing = true;
        return missing;
    }

    addError(message, location = null, extra = {}) {
        const token = this.getCurrentToken();
        const diagnostic = makeDiagnostic({
            severity: 'error',
            stage: 'parser',
            code: extra.code,
            message,
            location: location ?? token?.location ?? null,
            related: extra.related,
            hints: extra.hints,
            fix: extra.fix,
            details: extra.details
        });
        /*
        Once EOF is reached, a single missing delimiter tends to produce several
        "expected ... at end of file" messages at the same token. Keep the
        first; later ones are cascade noise.
        */
        const previous = this.errors[this.errors.length - 1];
        if (previous && previous.stage === 'parser'
            && previous.line === diagnostic.line
            && previous.column === diagnostic.column) {
            return;
        }
        this.errors.push(diagnostic);
    }

    // =============== 解析方法 ===============

    parseProgram() {
        const program = ASTBuilder.program();
        this.program = program;
        const startLocation = this.getCurrentToken().location;
		
		// 第一遍：收集类型定义
        const typeDefinitions = [];
        const savedIndex = this.currentTokenIndex;
        
        while (!this.matchToken(TokenType.EOF)) {
            const before = this.currentTokenIndex;
            try {
                if (this.matchToken(TokenType.SEMICOLON)) {
                    this.consumeToken(); // 跳过空语句
                    continue;
                }

                // 尝试解析类型定义（typedef）
                if (this.matchToken(TokenType.TYPEDEF)) {
                    const typedefDecl = this.parseTypedefDeclaration();
                    if (typedefDecl) {
                        typeDefinitions.push(typedefDecl);
                        this.link(program, typedefDecl);
                        // 记录类型名
                        typedefDecl.declarators.forEach(d => {
                            if (d.name) {
                                this.addTypeName(d.name);
                            }
                        });
                        continue;
                    }
                }

                // 尝试解析结构体/联合体定义
                if (this.matchToken(TokenType.STRUCT) || this.matchToken(TokenType.UNION)) {
                    const startIdx = this.currentTokenIndex;
                    const typeDef = this.parseStructOrUnionDefinition();
                    if (typeDef && typeDef.isDefinition) {
                        typeDefinitions.push(typeDef);
                        this.link(program, typeDef);
                        // 记录类型名
                        if (typeDef.name) {
                            this.addTypeName(typeDef.name);
                        }
                        continue;
                    } else if (typeDef && typeDef.name && this.matchToken(TokenType.SEMICOLON)) {
                        // `struct P;` -- a forward declaration, not a variable.
                        this.consumeToken();
                        typeDef.isForward = true;
                        typeDefinitions.push(typeDef);
                        this.link(program, typeDef);
                        continue;
                    } else {
                        this.currentTokenIndex = startIdx;
                    }
                }

                // 尝试解析 enum 定义（无变量声明）
                if (this.matchToken(TokenType.ENUM)) {
                    const enumDef = this.parseStandaloneEnumDefinition();
                    if (enumDef) {
                        typeDefinitions.push(enumDef);
                        this.link(program, enumDef);
                        continue;
                    }
                }

                // 跳过其他token
                this.consumeToken();
            } catch (error) {
                /*
                One malformed declaration must not discard the declarations
                around it. Record the internal failure, skip to a top-level
                boundary, and keep collecting type names.
                */
                this.addInternalParseError(error);
                this.synchronizeTopLevel();
            }
            if (this.currentTokenIndex === before) this.consumeToken();
        }

        // 重置位置进行第二遍解析
        this.currentTokenIndex = savedIndex;

        while (!this.matchToken(TokenType.EOF)) {
            const before = this.currentTokenIndex;
            try {
                if (this.matchToken(TokenType.SEMICOLON)) {
                    this.consumeToken(); // 跳过空语句
                    continue;
                }

                // 尝试解析类型定义（typedef）
                if (this.matchToken(TokenType.TYPEDEF)) {
                    const typedefDecl = this.parseTypedefDeclaration();
                    if (typedefDecl) {
                        this.link(program, typedefDecl);
                        program.typeDefinitions = program.typeDefinitions || [];
                        program.typeDefinitions.push(typedefDecl);
                        continue;
                    }
                }

                // 尝试解析结构体/联合体定义（没有变量声明）
                if (this.matchToken(TokenType.STRUCT) || this.matchToken(TokenType.UNION)) {
                    // 先查看后面是否是定义
                    const startIndex = this.currentTokenIndex;
                    const typeDef = this.parseStructOrUnionDefinition();
                    if (typeDef && typeDef.isDefinition) {
                        // 这是一个完整的结构体/联合体定义
                        this.link(program, typeDef);
                        program.typeDefinitions = program.typeDefinitions || [];
                        program.typeDefinitions.push(typeDef);
                        continue;
                    } else if (typeDef && typeDef.name && this.matchToken(TokenType.SEMICOLON)) {
                        this.consumeToken();
                        typeDef.isForward = true;
                        this.link(program, typeDef);
                        program.typeDefinitions = program.typeDefinitions || [];
                        program.typeDefinitions.push(typeDef);
                        continue;
                    } else {
                        // 回退，可能是结构体/联合体变量声明
                        this.currentTokenIndex = startIndex;
                    }
                }

                // 尝试解析 enum 定义（无变量声明）
                if (this.matchToken(TokenType.ENUM)) {
                    const enumDef = this.parseStandaloneEnumDefinition();
                    if (enumDef) {
                        this.link(program, enumDef);
                        /*
                        Enums go into the SAME source-ordered list as structs and
                        typedefs. Keeping them in a separate array made every enum
                        look as if it appeared after every struct, so
                        `struct S { enum Color c; };` could not see `Color`.
                        */
                        program.typeDefinitions = program.typeDefinitions || [];
                        program.typeDefinitions.push(enumDef);
                        continue;
                    }
                }

                if (this.matchToken(TokenType.STATIC_ASSERT)) {
                    const assertion = this.parseStaticAssert();
                    if (assertion) {
                        this.link(program, assertion);
                        program.globalDeclarations.push(assertion);
                        continue;
                    }
                }

                // 解析全局声明或函数定义
                const declaration = this.parseDeclaration();
                if (declaration) {
                    if (declaration.type === 'FunctionDeclaration') {
                        program.functions.push(declaration);
                    } else {
                        /*
                        `enum Color { ... } x;` carries its definition on the
                        declaration's type. Register it at the position where the
                        declaration appears, for the same reason as above.
                        */
                        if (declaration.type?.type === 'TypeSpecifier'
                            && declaration.type.typeName === 'enum'
                            && declaration.type.getAttribute?.('enumDefinition')) {
                            program.typeDefinitions = program.typeDefinitions || [];
                            program.typeDefinitions.push(declaration.type);
                        }
                        program.globalDeclarations.push(declaration);
                    }
                    this.link(program, declaration);
                } else {
                    // 跳过无法解析的token
                    this.consumeToken();
                }
            } catch (error) {
                this.addInternalParseError(error);
                this.synchronizeTopLevel();
            }
            if (this.currentTokenIndex === before) this.consumeToken();
        }

        program.location = startLocation;
        return program;
    }
	
	matchTokenTypeAt(index, types) {
        if (index >= this.tokens.length) return false;
        const token = this.tokens[index];
        return types.includes(token.type);
    }
	
	parseTypedefDeclaration() {
        const typedefToken = this.expectToken(TokenType.TYPEDEF);
        if (!typedefToken) return null;
		
		const functionLookahead = this.lookaheadForFunction();
		if (functionLookahead.isFunction) {
			this.addError('Cannot declare function through typedef');
			return null;
		} else if (functionLookahead.isFunctionPointer) {
			// TODO: Currently, only single name is implemented for function pointer:
			const parsedFunction = this.parseFunctionDeclaration(true);
			let typeSpecifier = new TypeSpecifierNode();
			typeSpecifier.setAttribute('qualifiers', parsedFunction.storageClass);
			typeSpecifier.pointerDepth = parsedFunction.pointerDepth; //functionLookahead.pointerDepth;
			typeSpecifier.pointerQualifiers = parsedFunction.pointerQualifiers;
			
			typeSpecifier.isFunctionType = true;
			typeSpecifier.correspondingFunction = parsedFunction;
			const typeDeclarator = ASTBuilder.variableDeclarator(parsedFunction.name);
			this.addTypeName(parsedFunction.name);
			typeDeclarator.location = typedefToken.location;
			typeDeclarator.pointerDepth = typeSpecifier.pointerDepth;
			typeDeclarator.pointerQualifiers = typeSpecifier.pointerQualifiers;
			// TODO: No array dimension so far
			// I guess nobody wants that, as it's so complex!
			const typedefDecl = ASTBuilder.typedefDeclaration(typeSpecifier, [typeDeclarator]);
			typedefDecl.location = typedefToken.location;
			typedefDecl.isFunction = true;
			typedefDecl.functionDefinition = parsedFunction;
			
			typeSpecifier.parent = typeDeclarator;
			typeDeclarator.parent = typedefDecl;
			parsedFunction.parent = typedefDecl;
			// Might be TODO: More pointer implementation ?
			
			return typedefDecl;
		}

        // 解析类型说明符
		let baseType = null;
		let structDefinition = null;
		if (this.matchToken(TokenType.STRUCT) || this.matchToken(TokenType.UNION)) {
			/*
			`typedef struct Tag { ... } Alias;` / `typedef struct { ... } Alias;`
			used to fall into the generic type-specifier path, which SKIPPED the
			member list. Parse the definition here and let the typedef point at
			its tag (generated for the anonymous form).
			*/
			const typeDef = this.parseStructOrUnionDefinition();
			if (!typeDef) {
				this.addError('Expected struct/union definition after typedef');
				return null;
			}
			if (!typeDef.name) {
				typeDef.name = `__anon_${typeDef.type}_${this.anonymousTypeCounter ?? 0}`;
				this.anonymousTypeCounter = (this.anonymousTypeCounter ?? 0) + 1;
				this.addTypeName(typeDef.name);
			}
			baseType = ASTBuilder.typeSpecifier(typeDef.type);
			baseType.setAttribute('location', typeDef.location);
			baseType.setAttribute('structOrUnionName', typeDef.name);
			baseType.setAttribute('qualifiers', []);
			baseType.storageClass = '';
			if (typeDef.isDefinition) structDefinition = typeDef;
		} else {
			baseType = this.parseTypeSpecifier();
		}
        if (!baseType) {
            this.addError('Expected type specifier after typedef');
            return null;
        }
		
		const typedefDecl = ASTBuilder.typedefDeclaration(baseType, []);
		if (structDefinition) typedefDecl.structDefinition = structDefinition;

        // 解析声明符（类型别名），可以有多个
        const declarators = [];
        do {
            const declarator = this.parseDeclarator(false);
            if (declarator && declarator.name) {
				// Manually merged !!
				this.addTypeName(declarator.name);
                // 创建类型别名声明符
                const typeDeclarator = ASTBuilder.variableDeclarator(declarator.name);
                typeDeclarator.location = declarator.location;
                typeDeclarator.pointerDepth = declarator.pointerDepth;
                typeDeclarator.pointerQualifiers = declarator.pointerQualifiers;
                typeDeclarator.arrayDimensions = declarator.arrayDimensions;
                typeDeclarator.derived = declarator.derived ?? [];
				declarator.parent = typeDeclarator;
				typeDeclarator.parent = typedefDecl;
                declarators.push(typeDeclarator);
            }
        } while (this.matchToken(TokenType.COMMA) && this.consumeToken());

        this.expectToken(TokenType.SEMICOLON);

        typedefDecl.declarators = declarators;
        typedefDecl.location = typedefToken.location;
        
        // 如果声明符有指针信息，需要创建对应的指针类型定义
        if (declarators.some(d => d.pointerDepth > 0)) {
            typedefDecl.hasPointerTypes = true;
        }
        
        return typedefDecl;
    }

    parseTypedefDeclarator() {
        const nameToken = this.expectToken(TokenType.IDENTIFIER);
        if (!nameToken) return null;

        // 创建一个简单的声明符节点
        const declarator = ASTBuilder.variableDeclarator(nameToken.value);
        declarator.location = nameToken.location;
        return declarator;
    }

    parseStructOrUnionDefinition() {
        const isUnion = this.matchToken(TokenType.UNION);
        const structOrUnionToken = this.consumeToken(); // 消耗 'struct' 或 'union'
        
        // 解析结构体/联合体名称（可选）
        let name = null;
        if (this.matchToken(TokenType.IDENTIFIER)) {
            const nameToken = this.consumeToken();
            name = nameToken.value;
        }

        // 检查是否有成员定义
        let members = [];
        let isDefinition = false;
        
        if (this.matchToken(TokenType.LEFT_BRACE)) {
            isDefinition = true;
            this.consumeToken(); // 跳过 '{'
            /*
            The name has to be known BEFORE the members are read: a member may
            point at the struct being defined (`struct node { struct node *next; }`),
            and a type name that is not registered yet is read as an ordinary
            identifier -- which then fails as an unknown member type.
            */
            if (name) this.addTypeName(name);

            // 解析成员列表
            while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
                const member = this.parseStructMember();
                if (member) {
                    members.push(member);
                } else {
                    break;
                }
            }
            
            this.expectToken(TokenType.RIGHT_BRACE);
        }

        // 创建结构体/联合体定义节点
        let typeDef;
        if (isUnion) {
            typeDef = ASTBuilder.unionDefinition(name);
            typeDef.type = 'union';
        } else {
            typeDef = ASTBuilder.structDefinition(name);
            typeDef.type = 'struct';
        }
        
        typeDef.members = members;
        typeDef.isDefinition = isDefinition;
        typeDef.location = structOrUnionToken.location;
        
		members.forEach(member => member.parent = typeDef);
		
		if (name) {
            this.addTypeName(name);
        }
		
        // 检查是否有变量声明部分（如 struct S { ... } var1, var2;）
        // 如果有，需要特殊处理（这里我们暂时不支持）
		// !! Notice this unsupported feature !!
        
        return typeDef;
    }

	
    // 修改struct/union成员解析，支持指针成员
    parseStructMember() {
        // 解析类型说明符
        const memberType = this.parseTypeSpecifier();
        if (!memberType) return null;

        // 解析成员声明符
        const declarator = this.parseDeclarator(false);
        if (!declarator || !declarator.name) {
            this.addError('Expected member name in struct/union');
            return null;
        }

        // 检查是否有位域
		// TODO: Honestly speaking, I don't think I will remember implementing this at all...
		// (Yes, it's of great importance for Mindustry, if possible.)
        let bitField = null;
        if (this.matchToken(TokenType.COLON)) {
            this.consumeToken(); // 跳过 ':'
            const bitFieldExpr = this.parseExpression();
            if (bitFieldExpr) {
				bitFieldExpr.parent = declarator;
                bitField = bitFieldExpr;
            }
        }

        this.expectToken(TokenType.SEMICOLON);

        const member = ASTBuilder.structMember(memberType, declarator.name);
        member.bitField = bitField;
        member.location = declarator.location;
        member.pointerDepth = declarator.pointerDepth;
        member.pointerQualifiers = declarator.pointerQualifiers;
        member.arrayDimensions = declarator.arrayDimensions;
        member.derived = declarator.derived ?? [];
		declarator.parent = member;
        return member;
    }

	/**
	 * Finish a basic type specifier after its first keyword was consumed.
	 *
	 * Both `parseTypeSpecifier()` and `parseCastExpression()` used to read ONE
	 * keyword and leave the rest to the declarator, so every multi-word
	 * spelling (`unsigned int`, `long long`, `signed char`) stopped at the
	 * second word and the declaration failed with "Expected variable name".
	 * Take the rest of the run here and fold it onto one name.
	 *
	 * The folded name is what `TypeInfo` is keyed by, so `signed char` becomes
	 * `char` (which is what keeps a char array a string). The word is not
	 * thrown away entirely: it is recorded on the node as `signedness`, the
	 * one place the backend reads it (bitfield sign extension).
	 *
	 * @param {any} typeNode The TypeSpecifier node being built
	 * @param {any} first The already-consumed first keyword token
	 */
	foldBasicTypeSpecifier(typeNode, first) {
		const words = [first.value];
		while (BASIC_TYPE_TOKENS.includes(this.getCurrentToken()?.type)) {
			words.push(this.consumeToken().value);
		}
		const folded = canonicalBasicType(words);
		if (folded === null) {
			this.addError(`Invalid type specifier '${words.join(' ')}'`, first.location);
			/*
			Carry on with a legal name: the error is recorded already, and
			returning null here would turn one mistake into a cascade of
			"Expected variable name" / "Expected ';'" messages.
			*/
			typeNode.typeName = 'int';
			return;
		}
		typeNode.typeName = folded;
		if (words.includes('signed')) typeNode.setAttribute('signedness', 'signed');
		else if (words.includes('unsigned')) typeNode.setAttribute('signedness', 'unsigned');
	}

	// (This function has manual changes!!!)
	// (Major manual change: support for pointer -- the former ones are really awful !!!)
    parseTypeSpecifier() {
        // 解析类型限定符（const, volatile）

        // [Manually added: inline, 19 Aug]
        let isInline = false;
        /*
        Declaration specifiers may mix `inline` and qualifiers in any order
        (`const inline int f()`). `parseTypeQualifiers()` stops at `inline`,
        so alternate the two readers instead of checking `inline` only first.
        */
        let qualifiers = [];
        while (true) {
            if (this.matchToken(TokenType.INLINE)) {
                this.consumeToken();
                isInline = true;
                continue;
            }
            const more = this.parseTypeQualifiers();
            if (more.length === 0) break;
            qualifiers.push(...more);
        }
        /*
        // 检查基本类型
        const typeTokens = [
            TokenType.INT, TokenType.CHAR, TokenType.FLOAT, TokenType.VOID,
            TokenType.DOUBLE, TokenType.LONG, TokenType.SHORT, 
            TokenType.SIGNED, TokenType.UNSIGNED
        ];
		
        for (const typeToken of typeTokens) {
            if (this.matchToken(typeToken)) {
				// 此处应该取当前 token 而不是下一个 token
				// Change withdrawn with changes in consumeToken
                const token = this.consumeToken();
                const typeNode = ASTBuilder.typeSpecifier(token.value);
                typeNode.setAttribute('location', token.location);
                typeNode.setAttribute('qualifiers', qualifiers);
                return typeNode;
            }
        }

        // 检查结构体/联合体类型
        if (this.matchToken(TokenType.STRUCT) || this.matchToken(TokenType.UNION)) {
            return this.parseStructOrUnionTypeSpecifier(qualifiers);
        }
		
        // 检查枚举类型（简单实现）
        if (this.matchToken(TokenType.ENUM)) {
            const enumToken = this.consumeToken();
            const typeNode = ASTBuilder.typeSpecifier('enum');
            typeNode.setAttribute('location', enumToken.location);
            typeNode.setAttribute('qualifiers', qualifiers);
            // 可以进一步解析枚举定义
            return typeNode;
        }
		*/
		
		const storageTokens = ['static', 'persistent', 'register', 'extern', 'auto'];

		const typeTokens = [
            TokenType.INT, TokenType.CHAR, TokenType.FLOAT, TokenType.VOID, TokenType.BOOL,
            TokenType.DOUBLE, TokenType.LONG, TokenType.SHORT, TokenType.SIGNED, TokenType.UNSIGNED,
            TokenType.STRUCT, TokenType.UNION, TokenType.ENUM
        ];
		
		let checkSpecialTypes = true, doneTypeFetch = false;
		let typeNode = null;
		let storageClass = '';

		for (const storageToken of storageTokens) {
			if (qualifiers.includes(storageToken)) {
				storageClass = storageToken;
			}
		}

        for (const typeToken of typeTokens) {
            if (this.matchToken(typeToken)) {
                const token = this.consumeToken();
                typeNode = ASTBuilder.typeSpecifier(token.value);
                typeNode.setAttribute('location', token.location);
                typeNode.setAttribute('qualifiers', qualifiers);
				typeNode.storageClass = storageClass;
				typeNode.isInline = isInline;
                
                // 处理struct/union/enum类型
                if (token.type === TokenType.STRUCT || token.type === TokenType.UNION) {
                    this.parseStructOrUnionType(typeNode);
                } else if (token.type === TokenType.ENUM) {
                    this.parseEnumType(typeNode);
                } else {
                    /*
                    `unsigned long`, `long long`, `signed char`: the first
                    keyword was consumed just above, so take the rest of the
                    run and fold it onto this one name.
                    */
                    this.foldBasicTypeSpecifier(typeNode, token);
                }
                
				checkSpecialTypes = false;
				doneTypeFetch = true;
                /*
                One specifier only. The loop used to keep going, which is why
                `int long` happened to work while `long int` did not -- and
                why `unsigned struct S x` would silently become `struct S x`
                once the basic words are folded. Stop at the first match.
                */
                break;
            }
        }

        // 特殊类型：device 和 null_t
        if (checkSpecialTypes && this.matchToken(TokenType.IDENTIFIER)) {
            const token = this.getCurrentToken();
			const specials = ['device', 'null_t', 'content_t', 'item_t', 'liquid_t', 'unit_t', 'block_t', 'string_t']
            if (specials.includes(token.value)) {
                this.consumeToken();
                typeNode = ASTBuilder.typeSpecifier(token.value);
                typeNode.setAttribute('location', token.location);
                typeNode.setAttribute('qualifiers', qualifiers);
				typeNode.storageClass = storageClass;
				typeNode.isInline = isInline;
				if (storageClass === 'auto') {
					typeNode.setAttribute('isAutoDevice', true);
				}
                return typeNode;
            }
            
			if (!this.knownTypeNames.has(token.value)) {
				this.addError(`Unknown type ${token.value}`);
				return null;
			}

            // 可能是通过typedef定义的类型别名
            typeNode = ASTBuilder.typeSpecifier(token.value);
            typeNode.setAttribute('location', token.location);
            typeNode.setAttribute('qualifiers', qualifiers);
            typeNode.setAttribute('isTypedef', true);
			typeNode.setAttribute('isCustomType', true);
            // typeNode.setAttribute('isInline', isInline);
            typeNode.isInline = isInline;
			typeNode.storageClass = storageClass;
            this.consumeToken();
			doneTypeFetch = true;
        }
		
		if (!doneTypeFetch) {
			this.addError('Expected type specifier');
			return null;
		}
		
		// Fetch pointers
		while (this.matchToken(TokenType.MULTIPLY)) {
			this.consumeToken();
			typeNode.pointerQualifiers.push(this.parseTypeQualifiers());
			typeNode.pointerDepth++;
		}

        return typeNode;
    }

	// 修改函数参数解析
    parseParameter() {
        // 解析类型说明符
        const paramType = this.parseTypeSpecifier();
        if (!paramType) return null;
        
        // 解析声明符
		let decName = null;
        const declarator = this.parseDeclarator(true);
        if (declarator) decName = declarator.name;	// Function declaration / function pointer has no name
        
        let ast = new ASTNode('Parameter');

        ast = {...ast,
            type: paramType,
            name: decName,
            pointerDepth: declarator.pointerDepth,
            pointerQualifiers: declarator.pointerQualifiers,
            arrayDimensions: declarator.arrayDimensions,
            derived: declarator.derived ?? [],
            location: declarator.location || paramType.location
        };

        return ast;
    }

	parseDeclarator(isFunctionParam = false) {
        let declarator = null;
        
        // 解析指针部分
        const pointerQualifiers = [];
        const prefixPointerOps = [];
        let pointerDepth = 0;
        
        while (this.matchToken(TokenType.MULTIPLY)) {
            this.consumeToken(); // 跳过 '*'
            pointerDepth++;
            
            // 解析指针限定符
            const qualifiers = this.parseTypeQualifiers();
            pointerQualifiers.push(qualifiers);
            prefixPointerOps.push({ kind: 'pointer', qualifiers: [...qualifiers] });
        }
        
        // 解析直接声明符
        if (this.matchToken(TokenType.LEFT_PAREN)) {
            // 处理括号声明符，如：int (*a);
            this.consumeToken(); // 跳过 '('
            declarator = this.parseDeclarator(isFunctionParam);
            this.expectToken(TokenType.RIGHT_PAREN);
        } else {
            // 解析标识符
            const nameToken = this.getCurrentToken();
			// this.expectToken(TokenType.IDENTIFIER);
            if (nameToken.type != TokenType.IDENTIFIER) {
                // 如果是函数参数且没有名称（如：void func(int))
                if (isFunctionParam) {
                    declarator = ASTBuilder.declarator(null);   // Possible that there are follow-up pointer info
                    //return ASTBuilder.declarator(null);
                } else {
                    return null;
                }
            } else {
                declarator = ASTBuilder.declarator(nameToken.value);
                this.consumeToken();
            }
            declarator.location = nameToken.location;
        }
        if (!declarator) return null;
        if (!Array.isArray(declarator.derived)) declarator.derived = [];
        
        // 解析数组和函数后缀
        while (true) {
            // 数组维度
            if (this.matchToken(TokenType.LEFT_BRACKET)) {
                this.consumeToken(); // 跳过 '['
                let dimension = null;
                if (!this.matchToken(TokenType.RIGHT_BRACKET)) {
                    if (this.matchToken(TokenType.MULTIPLY)) {
                        const token = this.getCurrentToken();
                        this.consumeToken();
                        dimension = new ASTNode('VlaStar', token.location);
                    } else {
                        dimension = this.parseExpression();
                    }
                }
                this.expectToken(TokenType.RIGHT_BRACKET);
                declarator.arrayDimensions.push(dimension);
                declarator.derived.push({ kind: 'array', dimension });
            }
            // 函数参数列表
            else if (this.matchToken(TokenType.LEFT_PAREN)) {
                this.consumeToken(); // 跳过 '('
                const params = [];
                if (!this.matchToken(TokenType.RIGHT_PAREN)) {
                    do {
                        const param = this.parseParameter();
                        if (param) {
                            params.push(param);
							// if (this.matchToken(TokenType.IDENTIFIER))
								// this.consumeToken();	// Last parameter identifier is to be consumed !!!
                        }
						
                    } while (this.matchToken(TokenType.COMMA) && this.consumeToken());
                }
				
                this.expectToken(TokenType.RIGHT_PAREN);
                declarator.functionParams = params;
                declarator.derived.push({ kind: 'function', params });
            }
            else {
                break;
            }
		}

        /*
        Pointer prefixes are written before the direct declarator, so in the
        C reading (identifier outwards) they come AFTER every suffix already
        collected. `int * const * p` stores its pointers inner-to-outer in
        `pointerQualifiers`, so replay them outer-to-inner here.
        */
        for (let i = prefixPointerOps.length - 1; i >= 0; i--) {
            declarator.derived.push(prefixPointerOps[i]);
        }

        if (declarator.derived.some(op => op.kind === 'function')) {
            // Function pointer typedef parsing still consumes the legacy
            // fields directly; keep their historical shape.
            declarator.pointerDepth = pointerDepth;
            declarator.pointerQualifiers = pointerQualifiers;
        } else {
            /*
            Legacy flat fields can only describe a type whose outermost shape
            is arrays-of-pointers. Derive them from the ordered declarator so
            `int (*a)[3]` is a POINTER (arrayDimensions empty), while every
            legacy shape keeps the exact old fields.
            */
            const leadingArrays = [];
            let index = 0;
            while (index < declarator.derived.length
                && declarator.derived[index].kind === 'array') {
                leadingArrays.push(declarator.derived[index].dimension);
                index++;
            }
            declarator.arrayDimensions = leadingArrays;
            const pointerOps = declarator.derived.filter(op => op.kind === 'pointer');
            declarator.pointerDepth = pointerOps.length;
            declarator.pointerQualifiers = [...pointerOps].reverse()
                .map(op => [...(op.qualifiers ?? [])]);
        }

		if (!isFunctionParam) {
			if (this.matchToken(TokenType.ASSIGN)) {
				this.consumeToken();
				declarator.initializer = this.parseDeclaratorInitializer(declarator);
			}
		}
        
        return declarator;
    }

    parseTypeQualifiers() {
        const qualifiers = [];
        while (this.matchTokenTypeAt(this.currentTokenIndex, TYPE_QUALIFIER_TOKENS)) {
			const qualifierToken = this.consumeToken();
            qualifiers.push(qualifierToken.value);
        }
        return qualifiers;
    }


	// ****
	// THIS FUNCTION HAS A MANUAL CHANGE
	// ****
    parseStructOrUnionTypeSpecifier(qualifiers) {
        const isUnion = this.matchToken(TokenType.UNION);
		// Withdrawn
        const structOrUnionToken = this.consumeToken();
        
        let name = null;
        if (this.matchToken(TokenType.IDENTIFIER)) {
			// Withdrawn
            const nameToken = this.consumeToken();
            name = nameToken.value;
        }

        // 创建类型说明符节点
        const typeNode = ASTBuilder.typeSpecifier(isUnion ? 'union' : 'struct');
        typeNode.setAttribute('location', structOrUnionToken.location);
        typeNode.setAttribute('qualifiers', qualifiers);
        typeNode.setAttribute('structOrUnionName', name);
        
        return typeNode;
    }
	
	// Is this really useful:
	// 添加解析struct/union类型的方法
    parseStructOrUnionType(structNode) {
        // 检查是否有结构体/联合体名称
        if (this.matchToken(TokenType.IDENTIFIER)) {
            const nameToken = this.consumeToken();
            structNode.setAttribute('structOrUnionName', nameToken.value);
        }

        // 检查是否有结构体体（可选）
        if (this.matchToken(TokenType.LEFT_BRACE)) {
            this.consumeToken(); // 跳过 '{'
            
            while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
                // 跳过成员定义（在类型说明符中不解析成员）
                if (this.matchToken(TokenType.SEMICOLON)) {
                    this.consumeToken();
                } else {
                    this.consumeToken();
                }
            }
            
            if (this.matchToken(TokenType.RIGHT_BRACE)) {
                this.consumeToken(); // 跳过 '}'
            }
        }
        
        return structNode;
    }

    /*
    A standalone `enum Tag { ... };` has no declarator. Parse it only when the
    closing brace is followed by `;`; otherwise rewind and let the ordinary
    declaration parser handle `enum Tag { ... } var;`.
    */
    parseStandaloneEnumDefinition() {
        const start = this.currentTokenIndex;
        const typeNode = this.parseTypeSpecifier();
        if (typeNode && typeNode.typeName === 'enum' && this.matchToken(TokenType.SEMICOLON)) {
            this.consumeToken();
            return typeNode;
        }
        this.currentTokenIndex = start;
        return null;
    }

    // 添加解析enum类型的方法
    parseEnumType(enumNode) {
        // 检查是否有枚举名称
        if (this.matchToken(TokenType.IDENTIFIER)) {
            const nameToken = this.consumeToken();
            enumNode.setAttribute('enumName', nameToken.value);
            this.addTypeName(nameToken.value);
        } else {
            /*
            An anonymous enum still needs a stable type name: a variable such as
            `enum { A, B } x;` and a typedef such as `typedef enum { ... } E;`
            both use it. The name is generated once, here.
            */
            const generated = `__enum_${this.anonymousTypeCounter ?? 0}`;
            this.anonymousTypeCounter = (this.anonymousTypeCounter ?? 0) + 1;
            enumNode.setAttribute('enumName', generated);
            this.addTypeName(generated);
        }

        // 检查是否有枚举体（可选）
        if (this.matchToken(TokenType.LEFT_BRACE)) {
            this.consumeToken(); // 跳过 '{'
            const values = [];
            while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
                const nameToken = this.expectToken(TokenType.IDENTIFIER);
                if (!nameToken) break;
                let valueNode = null;
                if (this.matchToken(TokenType.ASSIGN)) {
                    this.consumeToken();
                    valueNode = this.parseExpression();
                }
                values.push({ name: nameToken.value, value: valueNode, location: nameToken.location });
                if (this.matchToken(TokenType.COMMA)) {
                    this.consumeToken();
                    continue;
                }
                break;
            }
            this.expectToken(TokenType.RIGHT_BRACE);
            enumNode.setAttribute('enumValues', values);
            enumNode.setAttribute('enumDefinition', true);
        }

        return enumNode;
    }

    // 修改lookaheadForFunction方法以考虑类型定义
	// ****
	// THIS FUNCTION HAS A MANUAL CHANGE
	// ****
	// This function now features function-pointer recognition!
    lookaheadForFunction() {
        let startIndex = this.currentTokenIndex;
        let currentIndex = startIndex;
        
        // 跳过类型限定符、存储类说明符和 inline（任意顺序）
        while (true) {
            if (this.matchTokenTypeAt(currentIndex, TYPE_QUALIFIER_TOKENS)
                || this.matchTokenTypeAt(currentIndex, [TokenType.INLINE])) {
                currentIndex++;
                continue;
            }
            break;
        }

		// (手动编写)
		// 注意：如果最后一个是 Identifier，是函数名！
		let endedAsIdentifier = false;

        // 跳过类型说明符
        while (this.matchTokenTypeAt(currentIndex, [
            TokenType.INT, TokenType.CHAR, TokenType.FLOAT, TokenType.VOID, TokenType.BOOL,
            TokenType.DOUBLE, TokenType.LONG, TokenType.SHORT, TokenType.SIGNED, TokenType.UNSIGNED,
            TokenType.STRUCT, TokenType.UNION, TokenType.ENUM,
            TokenType.IDENTIFIER // typedef定义的类型
        ])) {
			const token = this.tokens[currentIndex];
			/*
			A known typedef/struct name is part of the TYPE, not the function
			name. The old heuristic treated every identifier as the function
			name, so `Big *f()` and `shared struct Big *f()` were not seen as
			functions at all.
			*/
			const isTypeName = token.type === TokenType.IDENTIFIER
				&& this.knownTypeNames?.has?.(token.value) === true;
			endedAsIdentifier = token.type === TokenType.IDENTIFIER && !isTypeName;
            currentIndex++;
        }
		
		// 最后一个是函数名称
		if (endedAsIdentifier) currentIndex--;
		
		// Might be a function pointer's type
		if (this.matchTokenTypeAt(currentIndex, [TokenType.LEFT_PAREN])) {
			currentIndex++;	// Simply skip it
			let pointerLayer = 0;
			while (this.matchTokenTypeAt(currentIndex + pointerLayer, [TokenType.MULTIPLY])) {
				pointerLayer++;
			}
			if (this.matchTokenTypeAt(currentIndex + pointerLayer + 1, [TokenType.RIGHT_PAREN])) {
				if (pointerLayer > 0) {
					return { isFunction: false, isFunctionPointer: true, functionPointerLayer: pointerLayer };
				}
				currentIndex++;
			}
		}
        
        // 跳过指针（可能有多个）
        while (this.matchTokenTypeAt(currentIndex, [TokenType.MULTIPLY])) {
            currentIndex++;
            // 跳过指针限定符
            while (this.matchTokenTypeAt(currentIndex, TYPE_QUALIFIER_TOKENS)) {
                currentIndex++;
            }
        }
		
        // 接下来应该是标识符
        if (this.matchTokenTypeAt(currentIndex, [TokenType.IDENTIFIER])) {
            // 再接下来是 '(' 说明是函数
            if (this.matchTokenTypeAt(currentIndex + 1, [TokenType.LEFT_PAREN])) {
                return { isFunction: true };
            }
        }

        return { isFunction: false };
    }

    // 修改parseDeclaration以处理结构体/联合体变量声明
    parseDeclaration() {
		/*
        // 检查是否是结构体/联合体变量声明
        const lookahead = this.lookaheadForStructOrUnionVariable();
        if (lookahead.isStructOrUnionVar) {
            return this.parseStructOrUnionVariableDeclaration();
        }

        // 检查是否为函数声明
        const funcLookahead = this.lookaheadForFunction();
        if (funcLookahead.isFunction) {
            return this.parseFunctionDeclaration();
        } else {
            return this.parseVariableDeclaration();
        }
		*/
		// 检查是否为函数声明
        const lookahead = this.lookaheadForFunction();
        if (lookahead.isFunction) {
            return this.parseFunctionDeclaration();
        }
        
        // 尝试解析变量声明
        const startIndex = this.currentTokenIndex;
        const varDecl = this.parseVariableDeclaration();
        if (varDecl) {
            return varDecl;
        }
        
        // 回退并尝试解析typedef或结构体定义
        this.currentTokenIndex = startIndex;
        
        // 检查是否为typedef
        if (this.matchToken(TokenType.TYPEDEF)) {
            return this.parseTypedefDeclaration();
        }
        
        // 检查是否为结构体/联合体定义
        if (this.matchToken(TokenType.STRUCT) || this.matchToken(TokenType.UNION)) {
            const startIndex2 = this.currentTokenIndex;
            const typeDef = this.parseStructOrUnionDefinition();
            if (typeDef && typeDef.isDefinition) {
                // 这是一个完整的结构体/联合体定义
                return typeDef;
            } else {
                // 回退，可能是结构体/联合体变量声明
                this.currentTokenIndex = startIndex2;
                const varDecl2 = this.parseVariableDeclaration();
                if (varDecl2) {
                    return varDecl2;
                }
            }
        }
        
        return null;
    }

    lookaheadForStructOrUnionVariable() {
        const startIndex = this.currentTokenIndex;
        let currentIndex = startIndex;
        let isStructOrUnionVar = false;

        // 检查是否是struct或union
        if (this.matchTokenTypeAt(currentIndex, [TokenType.STRUCT, TokenType.UNION])) {
            // 跳过struct/union和可能的名称
            currentIndex++;
            if (this.matchTokenTypeAt(currentIndex, [TokenType.IDENTIFIER])) {
                currentIndex++;
            }
            
            // 检查是否有左花括号（定义）
            if (this.matchTokenTypeAt(currentIndex, [TokenType.LEFT_BRACE])) {
                // 跳过成员定义
                currentIndex++;
                let braceCount = 1;
                while (braceCount > 0 && currentIndex < this.tokens.length) {
                    if (this.tokens[currentIndex].type === TokenType.LEFT_BRACE) braceCount++;
                    if (this.tokens[currentIndex].type === TokenType.RIGHT_BRACE) braceCount--;
                    currentIndex++;
                }
            }
            
            // 跳过可能的指针
            while (this.matchTokenTypeAt(currentIndex, [TokenType.MULTIPLY])) {
                currentIndex++;
                // 跳过指针限定符
                while (this.matchTokenTypeAt(currentIndex, [TokenType.CONST, TokenType.VOLATILE])) {
                    currentIndex++;
                }
            }
            
            // 检查后面是否有标识符（变量名）
            if (this.matchTokenTypeAt(currentIndex, [TokenType.IDENTIFIER])) {
                isStructOrUnionVar = true;
            }
        }

        return { isStructOrUnionVar };
    }

    parseStructOrUnionVariableDeclaration() {
        const type = this.parseTypeSpecifier();
        if (!type) return null;

        const declarators = [];
		const varDecl = ASTBuilder.variableDeclaration(type, []);
        do {
            const declarator = this.parseVariableDeclarator();
            if (declarator) {
				declarator.parent = varDecl;
                declarators.push(declarator);
            }
        } while (this.matchToken(TokenType.COMMA) && this.consumeToken());

        this.expectToken(TokenType.SEMICOLON);

        varDecl.location = type.location;
        varDecl.isStructOrUnion = true;
		varDecl.declarators = declarators;
		type.parent = varDecl;
        return varDecl;
    }

    // 修改函数声明解析中的参数列表处理
	// This is expected to work for function pointers as well
	// Also, this function always return function declaration node, EVEN IF IT IS ACTUALLY A FUNCTION POINTER
    parseFunctionDeclaration(allowFunctionPointer = false) {
		let storageClass = null;
        let isInline = false;
        
        while (this.matchToken(TokenType.STATIC) || 
               this.matchToken(TokenType.PERSISTENT) ||
               this.matchToken(TokenType.INLINE) || 
               this.matchToken(TokenType.EXTERN)) {
            const token = this.consumeToken();
            if (token.type === TokenType.INLINE) {
                isInline = true;
            } else if (token.type === TokenType.STATIC || 
                      token.type === TokenType.PERSISTENT ||
                      token.type === TokenType.EXTERN) {
                storageClass = token.value;
            }
        }
		
        const returnType = this.parseTypeSpecifier();
        if (!returnType) return null;
		/*
		`const` / `volatile` before the return type belong to the TYPE. The
		loop above used to consume them and drop the qualifier, so
		`const char *f()` was recorded as `char *f()`; returning a read-only
		literal then looked like discarding const. `parseTypeSpecifier()`
		already reads these qualifiers, so only the storage class / inline
		need the look-ahead loop.
		*/
		if (!storageClass && returnType.storageClass) storageClass = returnType.storageClass;
		if (!isInline && returnType.isInline === true) isInline = true;

        // 解析函数名
        const declarator = this.parseDeclarator(false);
        if (!declarator || !declarator.name) {
            this.addError('Expected function name');
            return null;
        }

        // 函数不能有数组维度
        if (declarator.arrayDimensions.length > 0) {
            this.addError('Function cannot have array dimensions');
        }

        const functionDecl = ASTBuilder.functionDeclaration(declarator.name, returnType);
        functionDecl.location = returnType.location;
		functionDecl.storageClass = storageClass;
        functionDecl.isInline = isInline;
		
		returnType.parent = functionDecl;
		declarator.parent = functionDecl;
		
		// Actually a function pointer
		if (declarator.pointerDepth > 0) {
			if (allowFunctionPointer) {
				functionDecl.isFunctionPointer = true;
				functionDecl.pointerLayer = declarator.pointerDepth;
				functionDecl.pointerQualifiers = declarator.pointerQualifiers;
			} else {
				this.addError('Cannot use function pointer in function declaration or implementation');
				return null;
			}
		}
        
        // 解析函数参数
        if (declarator.functionParams) {
            functionDecl.parameters = declarator.functionParams;
        } else {
            // 没有参数列表，使用空的参数
            functionDecl.parameters = [];
        }

        // 解析函数体
		if (!functionDecl.isFunctionPointer) {
			if (this.matchToken(TokenType.SEMICOLON)) {
				// 函数声明，没有函数体
				this.consumeToken();
			} else {
				// 函数定义，有函数体
				functionDecl.body = this.parseCompoundStatement();
				functionDecl.body.parent = functionDecl;
			}
		}

        return functionDecl;
    }

	// 添加struct定义解析
	parseStructDefinition(structNode) {
		// 检查是否有结构体名称
		if (this.matchToken(TokenType.IDENTIFIER)) {
			const nameToken = this.consumeToken();
			structNode.setAttribute('name', nameToken.value);
		}

		// 检查是否有结构体体
		if (this.matchToken(TokenType.LEFT_BRACE)) {
			this.consumeToken(); // 跳过 '{'
			const members = [];
			
			while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
				const memberType = this.parseTypeSpecifier();
				if (!memberType) break;

				const memberName = this.expectToken(TokenType.IDENTIFIER);
				if (!memberName) break;

				members.push({
					type: memberType,
					name: memberName.value,
					location: memberName.location
				});

				this.expectToken(TokenType.SEMICOLON);
			}

			this.expectToken(TokenType.RIGHT_BRACE);
			structNode.setAttribute('members', members);
		}
		
		return structNode;
	}

	// It used to have a label/bookmark here...
    parseVariableDeclaration() {
        let type = this.parseTypeSpecifier();
        if (!type) return null;
		
        const declarators = [];
		const varDecl = ASTBuilder.variableDeclaration(type, []);
		varDecl.storageClass = type.storageClass;
        do {
            const declarator = this.parseDeclarator(false);
			
            if (!declarator || !declarator.name) {
				// Uncovered on 5 Dec
                this.addError('Expected variable name in declaration');
                break;
				//return null;
            }
            declarator.parent = varDecl;
            // 创建变量声明符节点
            const varDeclarator = this.variableDeclaratorFrom(declarator, type, true);
            declarators.push(varDeclarator);
			varDeclarator.parent = varDecl;
        } while (this.matchToken(TokenType.COMMA) && this.consumeToken());

        this.expectToken(TokenType.SEMICOLON);

        varDecl.location = type.location;
		varDecl.declarators = declarators;
		type.parent = varDecl;
        return varDecl;
    }

    /**
     * Turn the raw declarator `parseDeclarator` returns into the
     * `VariableDeclarator` a variable declaration is made of.
     *
     * A declaration is built one of two ways, and they have to agree: a
     * built-in type goes through `parseVariableDeclaration`, and a type named
     * by the user (`cb f = handler;`, where `cb` is a `typedef`) is first
     * TRIED as a declaration by `tryParseVariableDeclaration` before the
     * statement can be read as an expression. The second path used to keep the
     * raw `Declarator`, so the same source produced two different node types
     * depending only on how the type was spelled.
     *
     * Every later pass looks for `VariableDeclarator`, so a declaration of a
     * named type was invisible to all of them: a function stored into a
     * function pointer was never seen to be stored anywhere, and the `auto`
     * version it needed was never made.
     *
     * The pointer levels the TYPE owns move onto the first declarator, so
     * `extern int *byname r` inside a function keeps both the `*` and the
     * qualifier written after it.
     *
     * @param {any} declarator The node `parseDeclarator` returned
     * @param {any} type The type specifier the declarator belongs to
     * @param {boolean} first Whether this is the declaration's first declarator
     * @returns {any} a `VariableDeclarator`
     */
    variableDeclaratorFrom(declarator, type, first) {
        const varDeclarator = ASTBuilder.variableDeclarator(declarator.name);
        varDeclarator.location = declarator.location;
        varDeclarator.pointerDepth = declarator.pointerDepth;
        varDeclarator.pointerQualifiers = declarator.pointerQualifiers;
        varDeclarator.arrayDimensions = declarator.arrayDimensions;
        varDeclarator.derived = Array.isArray(declarator.derived)
            ? declarator.derived.map(op => ({ ...op, qualifiers: op.qualifiers ? [...op.qualifiers] : undefined }))
            : [];
        varDeclarator.initializer = declarator.initializer;
        if (varDeclarator.initializer) {
            varDeclarator.initializer.parent = varDeclarator;
        }
        if (declarator.noInit === true) {
            varDeclarator.noInit = true;
            if (declarator.noInitLocation) varDeclarator.noInitLocation = declarator.noInitLocation;
        }
        if (first && type && type.pointerDepth > 0) {
            /*
            `parseTypeSpecifier` greedily takes leading `*`s; they are really
            the innermost pointer levels of this declarator. In identifier-
            outward order they come last, outer-to-inner.
            */
            for (let i = type.pointerDepth - 1; i >= 0; i--) {
                varDeclarator.derived.push({
                    kind: 'pointer',
                    qualifiers: [...(type.pointerQualifiers?.[i] ?? [])]
                });
            }
            varDeclarator.pointerDepth += type.pointerDepth;
            type.pointerDepth = 0;
            varDeclarator.pointerQualifiers = varDeclarator.pointerQualifiers.concat(type.pointerQualifiers);
            type.pointerQualifiers = [];
        }
        varDeclarator.derived = varDeclarator.derived ?? [];
        return varDeclarator;
    }

    parseVariableDeclarator() {
        const nameToken = this.expectToken(TokenType.IDENTIFIER);
        if (!nameToken) return null;

        const declarator = ASTBuilder.variableDeclarator(nameToken.value);
        declarator.location = nameToken.location;

        if (this.matchToken(TokenType.ASSIGN)) {
            this.consumeToken();
            declarator.initializer = this.parseDeclaratorInitializer(declarator);
        }

        return declarator;
    }

    /**
     * The value after `=` in a declarator.
     *
     * `= noinit` is a special initializer directive, not an expression: it
     * records that no startup initialization should be emitted. Keeping it out
     * of `parseExpression` also means `noinit` cannot leak into ordinary
     * expressions such as `noinit + 1`.
     *
     * @param {any} declarator
     * @returns {any|null}
     */
    parseDeclaratorInitializer(declarator) {
        if (this.matchToken(TokenType.NOINIT)) {
            const token = this.consumeToken();
            declarator.noInit = true;
            declarator.noInitLocation = token.location;
            return null;
        }
        /*
        `array("impl", noinit)` carries an initializer DIRECTIVE where the
        second argument normally carries an initializer list. `noinit` is kept
        out of `parseExpression` everywhere else, so the array directive is
        recognized here, where that one extra position is known. Requiring a
        string literal right after `(` also keeps a user function named
        `array` on the ordinary call path.
        */
        const arrayDirective = this.matchToken(TokenType.IDENTIFIER, 'array')
            && this.matchTokenTypeAt(this.currentTokenIndex + 1, [TokenType.LEFT_PAREN])
            && this.matchTokenTypeAt(this.currentTokenIndex + 2, [TokenType.STRING]);
        const initializer = arrayDirective
            ? this.parseArrayDirectiveInitializer(declarator)
            : this.parseExpression();
        if (initializer) initializer.parent = declarator;
        return initializer;
    }

    /**
     * Parse `array("<implementation>"[, {...} | noinit])` in a declarator
     * initializer.
     *
     * The result is the same `FunctionCall` the ordinary expression parser
     * would have built, so `consumeArrayDirective` keeps seeing the shape it
     * always did. The difference is only that the second argument may be the
     * `noinit` directive: it is recorded on the declarator and not added to
     * the argument list, because it is not a value.
     *
     * @param {any} declarator
     * @returns {any}
     */
    parseArrayDirectiveInitializer(declarator) {
        const nameToken = this.consumeToken();
        const callee = ASTBuilder.identifier(nameToken.value);
        callee.location = nameToken.location;
        const call = ASTBuilder.functionCall(callee);
        call.location = nameToken.location;
        callee.parent = call;

        this.expectToken(TokenType.LEFT_PAREN);
        let argumentIndex = 0;
        if (!this.matchToken(TokenType.RIGHT_PAREN)) {
            while (true) {
                if (argumentIndex === 1 && this.matchToken(TokenType.NOINIT)) {
                    const token = this.consumeToken();
                    declarator.noInit = true;
                    declarator.noInitLocation = token.location;
                    call.setAttribute('noInitInitializer', true);
                } else {
                    const arg = this.parseExpression();
                    if (arg) {
                        call.arguments.push(arg);
                        arg.parent = call;
                    }
                }
                argumentIndex++;
                if (!this.matchToken(TokenType.COMMA)) break;
                this.consumeToken();
            }
        }
        this.expectToken(TokenType.RIGHT_PAREN);
        return call;
    }

    parseCompoundStatement() {
        const leftBrace = this.expectToken(TokenType.LEFT_BRACE);
        if (!leftBrace) return null;

        const compoundStmt = ASTBuilder.compoundStatement();
        compoundStmt.location = leftBrace.location;

        while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
            const statement = this.parseStatement();
            if (statement) {
				statement.parent = compoundStmt;
                compoundStmt.statements.push(statement);
            } else {
                break;
            }
        }

        this.expectToken(TokenType.RIGHT_BRACE);
        return compoundStmt;
    }

    parseStatement() {
        const token = this.getCurrentToken();

        /*
        A `}` or EOF here is not a statement. Do not consume it: the
        enclosing compound/switch must still see its own closing brace.
        Control-statement bodies check this before calling parseStatement and
        report at the end of the header; this guard covers every other path.
        */
        if (!this.canStartStatement(token)) {
            this.addError(
                `Expected a statement, but found ${describeFoundToken(token)}`,
                token.location,
                {
                    code: 'E_PARSE_EXPECTED_STATEMENT',
                    details: { expected: 'statement', found: token.type },
                    hints: [{ message: 'write a statement here' }]
                });
            return null;
        }

        switch (token.type) {
            case TokenType.LEFT_BRACE:
                return this.parseCompoundStatement();
            
            case TokenType.IF:
                return this.parseIfStatement();
            
            case TokenType.SWITCH:
                return this.parseSwitchStatement();
            
            case TokenType.WHILE:
                return this.parseWhileStatement();
            
            case TokenType.DO:
                return this.parseDoWhileStatement();
            
            case TokenType.FOR:
                return this.parseForStatement();
            
            case TokenType.RETURN:
                return this.parseReturnStatement();
            
            case TokenType.BREAK:
                return this.parseBreakStatement();
            
            case TokenType.CONTINUE:
                return this.parseContinueStatement();
            
            case TokenType.ASM:
                return this.parseAsmStatement();

            case TokenType.STATIC_ASSERT:
                return this.parseStaticAssert();
			
			case TokenType.TYPEDEF:
				return this.parseTypedefDeclaration();

			case TokenType.STRUCT:
			case TokenType.UNION: {
				const start = this.currentTokenIndex;
				const typeDef = this.parseStructOrUnionDefinition();
				if (typeDef && typeDef.isDefinition) {
					if (this.matchToken(TokenType.SEMICOLON)) this.consumeToken();
					return typeDef;
				}
				if (typeDef && typeDef.name && this.matchToken(TokenType.SEMICOLON)) {
					this.consumeToken();
					typeDef.isForward = true;
					return typeDef;
				}
				this.currentTokenIndex = start;
				return this.parseVariableDeclaration() ?? this.parseExpressionStatement();
			}

			case TokenType.ENUM: {
				const start = this.currentTokenIndex;
				const typeNode = this.parseTypeSpecifier();
				if (typeNode && this.matchToken(TokenType.SEMICOLON)) {
					this.consumeToken();
					return typeNode;
				}
				this.currentTokenIndex = start;
				return this.parseVariableDeclaration() ?? this.parseExpressionStatement();
			}
			
			case TokenType.CONST:
			case TokenType.VOLATILE:
            case TokenType.INT:
			case TokenType.BOOL:
            case TokenType.CHAR:
            case TokenType.FLOAT:
            case TokenType.VOID:
            case TokenType.DOUBLE:
            case TokenType.LONG:
            case TokenType.SHORT:
            case TokenType.SIGNED:
            case TokenType.UNSIGNED: {
                // 可能是变量声明
                const startIndex = this.currentTokenIndex;
				const functionLookahead = this.lookaheadForFunction();
				if (functionLookahead.isFunction) {
					return this.parseFunctionDeclaration();
				}
                const declaration = this.parseVariableDeclaration();
                if (declaration) return declaration;
                
                // 如果不是变量声明，回退并解析表达式
                this.currentTokenIndex = startIndex;
                return this.parseExpressionStatement();
            }
            
            default:
                // 检查是否为已知类型名（包括自定义类型）
                //if (this.isTypeName(token.value)) {
				// 尝试解析为变量声明
				const savedIndex = this.currentTokenIndex;
				const savedErrorsLength = this.errors.length;
				
				// 尝试解析为变量声明
				const declaration = this.tryParseVariableDeclaration();
				if (declaration) {
					return declaration;
				}
				
				// 解析失败，恢复状态
				this.currentTokenIndex = savedIndex;
				// 移除尝试解析期间产生的错误
				if (this.errors.length > savedErrorsLength) {
					this.errors.splice(savedErrorsLength);
				}
                //}
                return this.parseExpressionStatement();
        }
    }
	
	// 添加尝试解析变量声明的方法，不产生永久性错误
    tryParseVariableDeclaration() {
        // 临时禁用错误报告
        const originalAddError = this.addError;
        let hadError = false;
        
        // 临时替换addError方法，只标记错误而不记录
        this.addError = (message, location) => {
			// debugging:
			//console.log(message, location);
            hadError = true;
        };
        
        try {
            // 尝试解析变量声明
            const type = this.parseTypeSpecifier();
            if (!type || hadError) {
                return null;
            }
            
            // 保存当前位置，因为parseDeclarator可能会失败
            const savedIndex = this.currentTokenIndex;
            
            const declarators = [];
            let firstDeclarator = null;
            
            // 尝试解析第一个声明符
            firstDeclarator = this.parseDeclarator(false);
            if (!firstDeclarator || !firstDeclarator.name || hadError) {
                // 解析失败，恢复位置
                this.currentTokenIndex = savedIndex;
                return null;
            }
            
            /*
            The same conversion `parseVariableDeclaration` does, so that a
            declaration reads the same whichever way it was parsed. The pointer
            levels the TYPE owns move onto the first declarator, so
            `extern int *byname r` inside a function keeps both the `*` and the
            qualifier written after it.
            */
            const varDeclarator = this.variableDeclaratorFrom(firstDeclarator, type, true);
            declarators.push(varDeclarator);
			const varDecl = ASTBuilder.variableDeclaration(type, []);

			varDeclarator.parent = varDecl;
			type.parent = varDecl;

            // 检查是否有更多声明符
            while (this.matchToken(TokenType.COMMA) && !hadError) {
                this.consumeToken();
                const declarator = this.parseDeclarator(false);
                if (!declarator || !declarator.name) {
                    break;
                }
                const more = this.variableDeclaratorFrom(declarator, type, false);
                more.parent = varDecl;
                declarators.push(more);
            }
            
            // 检查分号
            if (!this.matchToken(TokenType.SEMICOLON) || hadError) {
                return null;
            }
            
            varDecl.location = type.location;
			varDecl.declarators = declarators;
			type.parent = varDecl;
            
            // 解析分号
            this.consumeToken();
            
            return varDecl;
        } finally {
            // 恢复原始的错误报告方法
            this.addError = originalAddError;
        }
    }
	
	// 添加辅助方法判断是否为类型名
	// In short, this is a function that currently always
	// returning true
    isTypeName(name) {
        // 检查是否为已知的内置类型
        const builtinTypes = [
            'int', 'char', 'float', 'void', 'double', 'long', 'short',
            'signed', 'unsigned', 'device', 'null_t', 'content_t',
			'item_t', 'liquid_t', 'unit_t', 'block_t'
        ];
        
        if (builtinTypes.includes(name)) {
            return true;
        }
        
        // 检查是否为已知的结构体/联合体名称
        // 注意：这里我们无法在解析时知道所有自定义类型，
        // 但我们可以通过解析过程中收集的类型名来判断
        
        // 对于struct/union/enum类型，它们已经通过关键字处理了
        // 这里主要处理typedef定义的类型名
        
        // 在完整实现中，应该维护一个类型名符号表
        // 检查是否已经在已知类型名集合中

		// A known type is necessary
        if (!this.knownTypeNames.has(name)) {
            return false;
        }
        
        // 对于未知的标识符，我们需要检查它是否可能是类型名
        // 这里我们采用一个简单的启发式方法：检查后面的token模式
        
        const savedIndex = this.currentTokenIndex;
        let isLikelyType = false;
        
        // 跳过当前标识符
        this.consumeToken();
        
        // 检查常见的类型名后跟的模式
        if (this.matchToken(TokenType.IDENTIFIER)) {
            // 类型名后跟标识符（变量名） - 很可能是变量声明
            isLikelyType = true;
        } else if (this.matchToken(TokenType.MULTIPLY)) {
            // 类型名后跟*（指针） - 很可能是变量声明
            isLikelyType = true;
        } else if (this.matchToken(TokenType.LEFT_PAREN)) {
            // 类型名后跟( - 可能是函数声明或强制类型转换
            // 我们需要进一步检查
            const afterParen = this.tokens[this.currentTokenIndex + 1];
            if (afterParen && afterParen.type === TokenType.IDENTIFIER) {
                // (后跟标识符 - 可能是强制类型转换
                isLikelyType = true;
            }
        }
        
        // 恢复位置
        this.currentTokenIndex = savedIndex;
        
        return isLikelyType;
    }

	// 添加方法来记录已知类型名
    addTypeName(typeName) {
        this.knownTypeNames.add(typeName);
    }

    /**
     * 
     * @param {ASTNode} target 
     */
    wrapToCompound(target) {
        if (!target) {
            /*
            The statement failed to parse -- the errors are already recorded,
            and asserting `target.type` would turn a refusal into a crash
            (docs/OPEN_WORK.md 3.2). An empty compound is the safe recovery.
            */
            return ASTBuilder.compoundStatement();
        }
        if (target.type === 'CompoundStatement') {
            return target;
        } else {
            let neu = ASTBuilder.compoundStatement();
            neu.statements.push(target);
            target.parent = neu;
            return neu;
        }
    }

    parseIfStatement() {
        const ifToken = this.expectToken(TokenType.IF);
        if (!ifToken) return null;

        const condition = this.parseControlCondition('if', ifToken);
        const consequent = this.parseControlBody(condition, "'if' condition");
        let alternate = null;

        if (this.matchToken(TokenType.ELSE)) {
            const elseToken = this.consumeToken();
            alternate = this.parseControlBody(
                { ok: true, end: elseToken }, "'else'");
        }

        const ifStmt = ASTBuilder.ifStatement(condition.test, consequent, alternate);
        this.link(ifStmt, condition.test, consequent, alternate);
        ifStmt.location = ifToken.location;
        return ifStmt;
    }

    parseSwitchStatement() {
        const switchToken = this.expectToken(TokenType.SWITCH);
        if (!switchToken) return null;

        const condition = this.parseControlCondition('switch', switchToken);
        const body = ASTBuilder.compoundStatement();

        /*
        A missing `{` means the body is missing too. Do not fall into the
        statement loop: the token under the cursor may be the enclosing
        function's `}`, which the switch must not consume.
        */
        if (!this.matchToken(TokenType.LEFT_BRACE)) {
            this.addError(
                "Expected '{' after 'switch' condition",
                this.insertionAfter(condition.end),
                {
                    code: 'E_PARSE_EXPECTED_TOKEN',
                    details: { expected: TokenType.LEFT_BRACE, found: this.getCurrentToken()?.type },
                    hints: [{ message: "write '{ ... }' for the switch body" }]
                });
            body.location = condition.end?.location ?? switchToken.location;
        } else {
            const leftBrace = this.consumeToken();
            body.location = leftBrace.location;

            /*
            The body is a FLAT statement list: `case`/`default` are markers,
            and the statements after them are the case bodies. That keeps one
            block scope for the whole switch (C's rule), makes fallthrough the
            natural order, and reuses the compound-statement scope machinery.
            */
            while (!this.matchToken(TokenType.RIGHT_BRACE) && !this.matchToken(TokenType.EOF)) {
                if (this.matchToken(TokenType.CASE)) {
                    this.expectToken(TokenType.CASE);
                    const test = this.parseExpression();
                    this.expectToken(TokenType.COLON);
                    const clause = ASTBuilder.caseClause(test);
                    clause.location = test?.location ?? switchToken.location;
                    this.link(body, clause);
                    body.statements.push(clause);
                } else if (this.matchToken(TokenType.DEFAULT)) {
                    const defaultToken = this.expectToken(TokenType.DEFAULT);
                    this.expectToken(TokenType.COLON);
                    const clause = ASTBuilder.caseClause(null);
                    clause.location = defaultToken?.location ?? switchToken.location;
                    this.link(body, clause);
                    body.statements.push(clause);
                } else {
                    const statement = this.parseStatement();
                    if (!statement) break;
                    this.link(body, statement);
                    body.statements.push(statement);
                }
            }

            if (this.matchToken(TokenType.RIGHT_BRACE)) {
                this.consumeToken();
            } else {
                this.expectToken(TokenType.RIGHT_BRACE);
            }
        }

        const switchStmt = ASTBuilder.switchStatement(condition.test, body);
        switchStmt.location = switchToken.location;
        this.link(switchStmt, condition.test, body);
        return switchStmt;
    }

    parseWhileStatement() {
        const whileToken = this.expectToken(TokenType.WHILE);
        if (!whileToken) return null;

        const condition = this.parseControlCondition('while', whileToken);
        const body = this.parseControlBody(condition, "'while' condition");

        const whileStmt = ASTBuilder.whileStatement(condition.test, body);
        whileStmt.location = whileToken.location;
        this.link(whileStmt, condition.test, body);
        return whileStmt;
    }

    parseDoWhileStatement() {
        const doToken = this.expectToken(TokenType.DO);
        if (!doToken) return null;

        const hasBody = this.canStartStatement();
        const body = this.parseControlBody(
            { ok: true, end: doToken }, "'do'");

        let condition = { test: this.errorExpression(doToken), ok: false, end: doToken };
        if (hasBody) {
            if (this.matchToken(TokenType.WHILE)) {
                const whileToken = this.consumeToken();
                condition = this.parseControlCondition('while', whileToken);
            } else {
                this.expectToken(TokenType.WHILE);
            }
            /*
            A missing condition already explains the header. Do not add a
            second "expected ';'" on the enclosing `}`.
            */
            if (this.matchToken(TokenType.SEMICOLON)) {
                this.consumeToken();
            } else if (condition.ok) {
                this.expectToken(TokenType.SEMICOLON);
            }
        }

        const doStmt = ASTBuilder.doWhileStatement(body, condition.test);
        doStmt.location = doToken.location;
        this.link(doStmt, body, condition.test);
        return doStmt;
    }

    parseForStatement() {
        const forToken = this.expectToken(TokenType.FOR);
        if (!forToken) return null;

        let init = null;
        let test = null;
        let update = null;
        let headerOk = true;
        let headerEnd = forToken;

        if (!this.matchToken(TokenType.LEFT_PAREN)) {
            this.addError(
                "Expected '(' after 'for'; the loop header is missing",
                this.insertionAfter(forToken),
                {
                    code: 'E_PARSE_EXPECTED_TOKEN',
                    details: { expected: TokenType.LEFT_PAREN, found: this.getCurrentToken()?.type },
                    hints: [{ message: "write '(init; condition; update)' after 'for'" }]
                });
            headerOk = false;
        } else {
            const open = this.consumeToken();
            headerEnd = open;

            /*
            `for (` followed by the enclosing `}` (or EOF) has no clauses at
            all. Report the truncated header here instead of letting
            parseForInit() treat `}` as an expression.
            */
            if (this.matchToken(TokenType.RIGHT_BRACE)
                || this.matchToken(TokenType.EOF)
                || this.matchToken(TokenType.RIGHT_PAREN)) {
                this.addError(
                    "Expected ';' clauses and ')' in 'for' header",
                    this.insertionAfter(open),
                    {
                        code: 'E_PARSE_EXPECTED_TOKEN',
                        details: { expected: TokenType.SEMICOLON, found: this.getCurrentToken()?.type },
                        hints: [{ message: "'for' needs '(init; condition; update)'" }]
                    });
                if (this.matchToken(TokenType.RIGHT_PAREN)) {
                    headerEnd = this.consumeToken();
                }
                headerOk = false;
            } else {
                // init -- an empty init leaves the ';' for us to consume here.
                if (this.matchToken(TokenType.SEMICOLON)) {
                    headerEnd = this.consumeToken();
                } else {
                    init = this.parseForInit();
                }

                // test -- empty test is legal: `for (;;)` / `for (; ; )`.
                if (this.matchToken(TokenType.SEMICOLON)) {
                    headerEnd = this.consumeToken();
                } else if (!this.canStartExpression()) {
                    this.addError(
                        "Expected an expression in 'for' condition",
                        this.insertionAfter(headerEnd),
                        {
                            code: 'E_PARSE_EXPECTED_EXPRESSION',
                            details: { expected: 'expression', found: this.getCurrentToken()?.type },
                            hints: [{ message: 'write the loop condition, or leave it empty' }]
                        });
                    headerOk = false;
                } else {
                    test = this.parseExpression();
                    if (!test) {
                        headerOk = false;
                    }
                    if (this.matchToken(TokenType.SEMICOLON)) {
                        headerEnd = this.consumeToken();
                    } else {
                        this.expectToken(TokenType.SEMICOLON);
                        headerOk = false;
                    }
                }

                // update -- empty update is legal too.
                if (this.matchToken(TokenType.RIGHT_PAREN)) {
                    headerEnd = this.consumeToken();
                } else if (!this.canStartExpression()) {
                    this.addError(
                        "Expected an expression in 'for' update",
                        this.insertionAfter(headerEnd),
                        {
                            code: 'E_PARSE_EXPECTED_EXPRESSION',
                            details: { expected: 'expression', found: this.getCurrentToken()?.type },
                            hints: [{ message: 'write the loop update, or leave it empty' }]
                        });
                    headerOk = false;
                } else {
                    update = this.parseExpressionStatement(false, true);
                    if (!update) {
                        headerOk = false;
                    }
                    if (this.matchToken(TokenType.RIGHT_PAREN)) {
                        headerEnd = this.consumeToken();
                    } else {
                        headerEnd = this.expectToken(TokenType.RIGHT_PAREN);
                        headerOk = false;
                    }
                }
            }
        }

        const body = this.parseControlBody(
            { ok: headerOk, end: headerEnd }, "'for' header");

        const forStmt = ASTBuilder.forStatement(init, test, update, body);
        forStmt.location = forToken.location;

        if (init && typeof init.type !== 'string' && init.type.type === 'TypeSpecifier') {
            /*
            C99-style `for (int i = 0; ...)`: the declaration's scope is the
            loop's OWN scope (docs/OPEN_WORK.md 7.2). No pass gives a `for`
            itself a scope, so the loop is wrapped in a block that holds the
            declaration and the `for` with an empty init: `i` is in scope for
            test / update / body and gone after the loop. The inner loop is a
            plain for again, so every existing pass (the for-to-while
            conversion, iteration counting, codegen) sees a shape it knows.
            */
            const wrapper = ASTBuilder.compoundStatement();
            wrapper.location = forToken.location;
            const decl = init;
            forStmt.init = null;
            wrapper.statements = [decl, forStmt];
            this.link(wrapper, decl, forStmt);
            return wrapper;
        }

        this.link(forStmt, init, test, update, body);
        return forStmt;
    }

    /**
     * The for-init clause: a declaration, or an expression statement (which
     * may be empty). The declaration is tried FIRST and non-destructively, so
     * `for (int i = 0; ...)` parses like a statement-level declaration;
     * anything else (including `for (i = 0; ...)`, where `i` is not a type
     * name) falls back to the old expression path unchanged.
     *
     * @returns {ASTNode?}
     */
    parseForInit() {
        const savedIndex = this.currentTokenIndex;
        const savedErrorsLength = this.errors.length;
        const declaration = this.tryParseVariableDeclaration();
        if (declaration) return declaration;
        this.currentTokenIndex = savedIndex;
        if (this.errors.length > savedErrorsLength) {
            this.errors.splice(savedErrorsLength);
        }
        return this.parseExpressionStatement(true, true);
    }

    parseReturnStatement() {
        const returnToken = this.expectToken(TokenType.RETURN);
        if (!returnToken) return null;

        let argument = null;
        if (!this.matchToken(TokenType.SEMICOLON)) {
            argument = this.parseExpression();
        }

        this.expectToken(TokenType.SEMICOLON);

        const returnStmt = ASTBuilder.returnStatement(argument);
        returnStmt.location = returnToken.location;
		if (argument) argument.parent = returnStmt;
        return returnStmt;
    }

    parseBreakStatement() {
        const breakToken = this.expectToken(TokenType.BREAK);
        if (!breakToken) return null;

        this.expectToken(TokenType.SEMICOLON);

        const breakStmt = new ASTNode('BreakStatement');
        breakStmt.location = breakToken.location;
        return breakStmt;
    }

    parseContinueStatement() {
        const continueToken = this.expectToken(TokenType.CONTINUE);
        if (!continueToken) return null;

        this.expectToken(TokenType.SEMICOLON);

        const continueStmt = new ASTNode('ContinueStatement');
        continueStmt.location = continueToken.location;
        return continueStmt;
    }

    parseAsmStatement() {
        const asmToken = this.expectToken(TokenType.ASM);
        if (!asmToken) return null;

        this.expectToken(TokenType.LEFT_PAREN);
        const codeToken = this.expectToken(TokenType.STRING);
        this.expectToken(TokenType.RIGHT_PAREN);
        this.expectToken(TokenType.SEMICOLON);

        if (!codeToken) return null;

        const asmStmt = ASTBuilder.asmStatement(codeToken.value);
        asmStmt.location = asmToken.location;
        return asmStmt;
    }

    parseStaticAssert() {
        const token = this.expectToken(TokenType.STATIC_ASSERT);
        if (!token) return null;
        this.expectToken(TokenType.LEFT_PAREN);
        const condition = this.parseExpression();
        let message = null;
        if (this.matchToken(TokenType.COMMA)) {
            this.consumeToken();
            if (this.matchToken(TokenType.STRING)) {
                message = this.consumeToken().value;
            } else {
                this.addError('_Static_assert message must be a string literal');
            }
        }
        this.expectToken(TokenType.RIGHT_PAREN);
        this.expectToken(TokenType.SEMICOLON);
        const assertion = ASTBuilder.staticAssert(condition, message);
        assertion.location = token.location;
        if (condition) condition.parent = assertion;
        return assertion;
    }

    parseExpressionStatement(expectSemicolon = true, expectSingle = false) {
        const expression = this.parseExpression();
        if (!expression) {
            if (expectSemicolon) this.expectToken(TokenType.SEMICOLON);
            return null;
        }

		let sequence = [expression];
		while (this.getCurrentToken().type == TokenType.COMMA) {
			this.consumeToken();
			const right = this.parseExpression();
			if (!right) {
                this.addError('Expected expression after comma');
                return expression;
            }
			sequence.push(right);
		}
		if (expectSemicolon) this.expectToken(TokenType.SEMICOLON);
		if (expectSingle && sequence.length == 1) return expression;
        const exprStmt = new ASTNode('ExpressionStatement');
        exprStmt.children = sequence;
		sequence.forEach(ast => ast.parent = exprStmt);
        exprStmt.location = expression.location;
        return exprStmt;
    }

    parseExpression() {
		return this.parseAssignmentExpression();

    }

    parseAssignmentExpression() {
        const left = this.parseInitializerList();
        if (!left) return null;

        if (this.isAssignmentOperator()) {
            const operatorToken = this.consumeToken();
            const right = this.parseAssignmentExpression();
            
            if (!right) {
                this.addError('Expected expression after assignment operator');
                return left;
            }

            const assignment = ASTBuilder.assignmentExpression(operatorToken.value, left, right);
            assignment.location = left.location;
			left.parent = assignment;
			right.parent = assignment;
            return assignment;
        }

        return left;
    }

    isAssignmentOperator() {
        const token = this.getCurrentToken();
        return [
            TokenType.ASSIGN, TokenType.PLUS_ASSIGN, TokenType.MINUS_ASSIGN,
            TokenType.MULTIPLY_ASSIGN, TokenType.DIVIDE_ASSIGN, TokenType.MODULO_ASSIGN,
            TokenType.LEFT_SHIFT_ASSIGN, TokenType.RIGHT_SHIFT_ASSIGN,
            TokenType.BITWISE_AND_ASSIGN, TokenType.BITWISE_OR_ASSIGN, TokenType.BITWISE_XOR_ASSIGN
        ].includes(token.type);
    }

	/**
	 * Parse initializer list (manually implemented.)
	 */
	parseInitializerList() {
		if (this.matchToken(TokenType.LEFT_BRACE)) {
			let initList = ASTBuilder.initializerList();
			this.consumeToken();
            if (!this.matchToken(TokenType.RIGHT_BRACE)) {
                while (true) {
                    const designators = [];
                    while (this.matchToken(TokenType.DOT) || this.matchToken(TokenType.LEFT_BRACKET)) {
                        if (this.matchToken(TokenType.DOT)) {
                            this.consumeToken();
                            const name = this.expectToken(TokenType.IDENTIFIER);
                            designators.push({ kind: 'member', name: name ? name.value : '', location: name ? name.location : null });
                        } else {
                            this.consumeToken();
                            const index = this.parseExpression();
                            this.expectToken(TokenType.RIGHT_BRACKET);
                            designators.push({ kind: 'index', expression: index, location: index ? index.location : null });
                        }
                    }
                    if (designators.length > 0) {
                        if (!this.matchToken(TokenType.ASSIGN)) {
                            this.addError('Expected = after initializer designator');
                        } else {
                            this.consumeToken();
                        }
                    }
                    const expr = this.parseInitializerList();
                    if (expr && designators.length > 0) {
                        expr.setAttribute('initializerDesignators', designators);
                    }
                    initList.addChild(expr);
                    if (this.matchToken(TokenType.RIGHT_BRACE)) {
                        break;	// End of the list
                    }
                    this.expectToken(TokenType.COMMA);	// already consuming
                }
            }
			this.consumeToken();	// consume '}'
			return initList;
		}

		return this.parseConditionalExpression();
	}

    parseConditionalExpression() {
        const test = this.parseLogicalOrExpression();
        if (!test) return null;

        if (this.matchToken(TokenType.QUESTION)) {
            this.consumeToken();
            const consequent = this.parseExpression();
            this.expectToken(TokenType.COLON);
            const alternate = this.parseConditionalExpression();

            const conditional = ASTBuilder.conditionalExpression(test, consequent, alternate);
			this.link(conditional, test, consequent, alternate);
            conditional.location = test.location;
            return conditional;
        }

        return test;
    }

    parseLogicalOrExpression() {
        let left = this.parseLogicalAndExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.OR)) {
            const operatorToken = this.consumeToken();
            const right = this.parseLogicalAndExpression();
            
            if (!right) {
                this.addError('Expected expression after logical OR operator');
                break;
            }

            const logicalExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = logicalExpr;
			right.parent = logicalExpr;
            logicalExpr.location = left.location;
            left = logicalExpr;
        }

        return left;
    }

    parseBitwiseAndExpression() {
        let left = this.parseEqualityExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.BITWISE_AND)) {
            const operatorToken = this.consumeToken();
            const right = this.parseEqualityExpression();
            
            if (!right) {
                this.addError('Expected expression after bitwise AND operator');
                break;
            }

            const logicalExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = logicalExpr;
			right.parent = logicalExpr;
            logicalExpr.location = left.location;
            left = logicalExpr;
        }

        return left;
    }

    parseBitwiseOrExpression() {
        let left = this.parseBitwiseAndExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.BITWISE_OR)) {
            const operatorToken = this.consumeToken();
            const right = this.parseBitwiseAndExpression();
            
            if (!right) {
                this.addError('Expected expression after bitwise OR operator');
                break;
            }

            const logicalExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = logicalExpr;
			right.parent = logicalExpr;
            logicalExpr.location = left.location;
            left = logicalExpr;
        }

        return left;
    }

    parseBitwiseXorExpression() {
        let left = this.parseBitwiseOrExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.BITWISE_XOR)) {
            const operatorToken = this.consumeToken();
            const right = this.parseBitwiseOrExpression();
            
            if (!right) {
                this.addError('Expected expression after bitwise XOR operator');
                break;
            }

            const logicalExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = logicalExpr;
			right.parent = logicalExpr;
            logicalExpr.location = left.location;
            left = logicalExpr;
        }

        return left;
    }

    // Should be bitwise operations first !!!
    parseLogicalAndExpression() {
        let left = this.parseBitwiseXorExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.AND)) {
            const operatorToken = this.consumeToken();
            const right = this.parseBitwiseXorExpression();
            
            if (!right) {
                this.addError('Expected expression after logical AND operator');
                break;
            }

            const logicalExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = logicalExpr;
			right.parent = logicalExpr;
            logicalExpr.location = left.location;
            left = logicalExpr;
        }

        return left;
    }

    parseEqualityExpression() {
        let left = this.parseRelationalExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.EQUAL) || this.matchToken(TokenType.NOT_EQUAL)) {
            const operatorToken = this.consumeToken();
            const right = this.parseRelationalExpression();
            
            if (!right) {
                this.addError('Expected expression after equality operator');
                break;
            }

            const binaryExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = binaryExpr;
			right.parent = binaryExpr;
            binaryExpr.location = left.location;
            left = binaryExpr;
        }

        return left;
    }

    parseRelationalExpression() {
        let left = this.parseShiftExpression();
        if (!left) return null;

        while (
            this.matchToken(TokenType.LESS_THAN) ||
            this.matchToken(TokenType.LESS_EQUAL) ||
            this.matchToken(TokenType.GREATER_THAN) ||
            this.matchToken(TokenType.GREATER_EQUAL)
        ) {
            const operatorToken = this.consumeToken();
            const right = this.parseShiftExpression();
            
            if (!right) {
                this.addError('Expected expression after relational operator');
                break;
            }

            const binaryExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = binaryExpr;
			right.parent = binaryExpr;
            binaryExpr.location = left.location;
            left = binaryExpr;
        }

        return left;
    }

    /**
     * C's shift level: between additive and relational.
     *
     * `a + b << c` parses as `(a + b) << c`; `a << b < c` parses as
     * `(a << b) < c`. Without this level the lexer produced LEFT_SHIFT /
     * RIGHT_SHIFT tokens and the expression parser rejected them.
     */
    parseShiftExpression() {
        let left = this.parseAdditiveExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.LEFT_SHIFT) || this.matchToken(TokenType.RIGHT_SHIFT)) {
            const operatorToken = this.consumeToken();
            const right = this.parseAdditiveExpression();

            if (!right) {
                this.addError('Expected expression after shift operator');
                break;
            }

            const binaryExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
            left.parent = binaryExpr;
            right.parent = binaryExpr;
            binaryExpr.location = left.location;
            left = binaryExpr;
        }

        return left;
    }

    parseAdditiveExpression() {
        let left = this.parseMultiplicativeExpression();
        if (!left) return null;

        while (this.matchToken(TokenType.PLUS) || this.matchToken(TokenType.MINUS)) {
            const operatorToken = this.consumeToken();
            const right = this.parseMultiplicativeExpression();
            
            if (!right) {
                this.addError('Expected expression after additive operator');
                break;
            }

            const binaryExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = binaryExpr;
			right.parent = binaryExpr;
            binaryExpr.location = left.location;
            left = binaryExpr;
        }

        return left;
    }

    parseMultiplicativeExpression() {
        let left = this.parseCastExpression(); // 修改这里
		if (!left) return null;

        while (
            this.matchToken(TokenType.MULTIPLY) ||
            this.matchToken(TokenType.DIVIDE) ||
            this.matchToken(TokenType.MODULO)
        ) {
            const operatorToken = this.consumeToken();
            const right = this.parseCastExpression();
            
            if (!right) {
                this.addError('Expected expression after multiplicative operator');
                break;
            }

            const binaryExpr = ASTBuilder.binaryExpression(operatorToken.value, left, right);
			left.parent = binaryExpr;
			right.parent = binaryExpr;
            binaryExpr.location = left.location;
            left = binaryExpr;
        }

        return left;
    }
	
	// 修改 parseCastExpression 方法，使其更健壮
	parseCastExpression() {
		// 检查是否可能是类型转换
		if (this.matchToken(TokenType.LEFT_PAREN)) {
			const startIndex = this.currentTokenIndex;
			
			// 尝试解析类型说明符
			this.consumeToken(); // 跳过 '('
			
			// 解析类型限定符
			const qualifiers = this.parseTypeQualifiers();
			
			// 尝试解析类型说明符
			const typeTokens = [
				TokenType.INT, TokenType.CHAR, TokenType.FLOAT, TokenType.VOID, TokenType.BOOL,
				TokenType.DOUBLE, TokenType.LONG, TokenType.SHORT, 
				TokenType.SIGNED, TokenType.UNSIGNED,
				TokenType.STRUCT, TokenType.UNION, TokenType.ENUM
			];
			
			let isType = false;
			let typeNode = null;
			
			// 检查基本类型
			for (const typeToken of typeTokens) {
				if (this.matchToken(typeToken)) {
					isType = true;
					const token = this.consumeToken();
					typeNode = ASTBuilder.typeSpecifier(token.value);
					typeNode.setAttribute('location', token.location);
					typeNode.setAttribute('qualifiers', qualifiers);
					//typeNode.qualifiers = qualifiers;

					// 处理struct/union/enum类型
					if (token.type === TokenType.STRUCT || token.type === TokenType.UNION) {
						this.parseStructOrUnionType(typeNode);
					} else if (token.type === TokenType.ENUM) {
						this.parseEnumType(typeNode);
					} else {
						// `(unsigned int)` / `(long long)` / `(signed char)`
						this.foldBasicTypeSpecifier(typeNode, token);
					}
					break;
				}
			}
			
			// 检查特殊类型：device 和 null_t
			if (!isType && this.matchToken(TokenType.IDENTIFIER)) {
				const token = this.getCurrentToken();
				if (token.value === 'device' || token.value === 'null_t' || this.knownTypeNames.has(token.value)) {
					isType = true;
					this.consumeToken();
					typeNode = ASTBuilder.typeSpecifier(token.value);
					typeNode.setAttribute('location', token.location);
					typeNode.setAttribute('qualifiers', qualifiers);
					//typeNode.qualifiers = qualifiers;
					typeNode.setAttribute('isCustomType', true);
				}
			}
			
			if (isType && typeNode) {
				// 解析指针部分
				while (this.matchToken(TokenType.MULTIPLY)) {
					this.consumeToken();
					typeNode.pointerQualifiers.push(this.parseTypeQualifiers());
					typeNode.pointerDepth++;
				}
				
				// 解析数组维度（复合字面量中的 `(int[])` / `(int[3])`）
				typeNode.arrayDimensions = [];
				while (this.matchToken(TokenType.LEFT_BRACKET)) {
					this.consumeToken();
					let dimension = null;
					if (!this.matchToken(TokenType.RIGHT_BRACKET)) {
						if (this.matchToken(TokenType.MULTIPLY)) {
							const token = this.getCurrentToken();
							this.consumeToken();
							dimension = new ASTNode('VlaStar', token.location);
						} else {
							dimension = this.parseExpression();
						}
					}
					this.expectToken(TokenType.RIGHT_BRACKET);
					typeNode.arrayDimensions.push(dimension);
				}

				// 检查是否有右括号
				if (this.matchToken(TokenType.RIGHT_PAREN)) {
					this.consumeToken(); // 跳过 ')'
					
					// 复合字面量：`(type){ ... }`
					const isCompoundLiteral = this.matchToken(TokenType.LEFT_BRACE);
					// 解析被转换的表达式
					const expression = isCompoundLiteral
						? this.parseInitializerList()
						: this.parseCastExpression(); // 递归解析，允许嵌套类型转换
					if (expression) {
						// 创建类型转换节点
						const castExpr = new CastExpression(typeNode, expression);
						//castExpr.addChild(typeNode);
						castExpr.setAttribute('pointerDepth', typeNode.pointerDepth);
						castExpr.setAttribute('qualifiers', typeNode.pointerQualifiers);	// Because they are pointer qualifiers
						//castExpr.addChild(expression);
						if (isCompoundLiteral) {
							castExpr.setAttribute('isCompoundLiteral', true);
						} else if (expression.type === 'InitializerList') {
							// 旧写法 `(type)({...})` 也按复合字面量处理
							castExpr.setAttribute('isCompoundLiteral', true);
						}
						castExpr.location = typeNode.location;
						typeNode.parent = castExpr;
						expression.parent = castExpr;
						/*
						A compound literal is itself a postfix expression:
						`(struct P){1,2}.y` and `(int[]){1,2,3}[1]` belong to
						the literal, not to an ordinary cast.
						*/
						if (castExpr.getAttribute('isCompoundLiteral') === true) {
							return this.parsePostfixTail(castExpr);
						}
						return castExpr;
					} else {
						this.addError('Expected expression after cast type');
						return null;
					}
				} else {
					this.addError('Expected right parenthesis in type cast');
					// 回退
					this.currentTokenIndex = startIndex;
					return null;
				}
			} else {
				// 不是类型转换，回退
				this.currentTokenIndex = startIndex;
			}
		}
		
		// 如果不是类型转换，继续解析其他表达式
		return this.parseUnaryExpression();
	}
	
	// Currently, we always allow cast
	isValidCast(targetType, sourceType) {
		return true;
	}
	
	// Consider overriding 
    parseUnaryExpression() {
		
        // 检查一元操作符
        const unaryOperators = [
            TokenType.PLUS, TokenType.MINUS, TokenType.NOT, TokenType.BITWISE_NOT,
            TokenType.INCREMENT, TokenType.DECREMENT, TokenType.MULTIPLY, TokenType.BITWISE_AND
        ];

		// AI does have special styles. If I were the programmer, I would not implement this like that:
        for (const opType of unaryOperators) {
			if (this.matchToken(opType)) {
				const operatorToken = this.consumeToken();
				
				// 特殊处理：*和&可能是解引用和取地址操作符
				let operatorValue = operatorToken.value;
				
				// 解析参数（C 语法：unary-operator cast-expression）
				const argument = this.parseCastExpression();
				
				if (!argument) {
					this.addError('Expected expression after unary operator');
					return null;
				}
				
				const unaryExpr = ASTBuilder.unaryExpression(operatorValue, argument);
				unaryExpr.location = operatorToken.location;
				argument.parent = unaryExpr;
				// 为解引用和取地址操作添加特殊标记
				if (operatorValue === '*') {
					unaryExpr.setAttribute('isDereference', true);
				} else if (operatorValue === '&') {
					unaryExpr.setAttribute('isAddressOf', true);
				}
				
				return unaryExpr;
			}
		}

        return this.parsePostfixExpression();
    }

    parsePostfixExpression() {
        let expression = this.parsePrimaryExpression();
        return this.parsePostfixTail(expression);
    }

    /**
     * Apply `(...)`, `[...]`, `.`, `->` and postfix `++`/`--` to an existing
     * postfix-capable expression. Compound literals `(type){...}` are postfix
     * expressions of their own, so the caller can hand the parsed literal to
     * this helper (`(int[]){1,2,3}[1]`).
     */
    parsePostfixTail(expression) {
        if (!expression) return null;

        while (true) {
            // 函数调用
            if (this.matchToken(TokenType.LEFT_PAREN)) {
                this.consumeToken();
                
                // 检查是否是内建函数
                if (expression.type === 'Identifier' && this.isBuiltinFunction(expression.name)) {
                    const builtinCall = ASTBuilder.builtinCall(expression.name);
                    builtinCall.location = expression.location;
					expression.parent = builtinCall;
                    
                    if (!this.matchToken(TokenType.RIGHT_PAREN)) {
                        do {
                            const arg = this.parseExpression();
                            if (arg) {
								builtinCall.arguments.push(arg);
								arg.parent = builtinCall;
							}
                        } while (this.matchToken(TokenType.COMMA) && this.consumeToken());
                    }
                    
                    this.expectToken(TokenType.RIGHT_PAREN);
                    expression = builtinCall;
                } else {
                    const callExpr = ASTBuilder.functionCall(expression);
                    callExpr.location = expression.location;
					expression.parent = callExpr;
                    
                    if (!this.matchToken(TokenType.RIGHT_PAREN)) {
                        do {
                            const arg = this.parseExpression();
                            if (arg) {
								callExpr.arguments.push(arg);
								arg.parent = callExpr;
							}
                        } while (this.matchToken(TokenType.COMMA) && this.consumeToken());
                    }
                    
                    this.expectToken(TokenType.RIGHT_PAREN);
                    expression = callExpr;
                }
            }
            // 数组下标
            else if (this.matchToken(TokenType.LEFT_BRACKET)) {
                this.consumeToken();
                const index = this.parseExpression();
                this.expectToken(TokenType.RIGHT_BRACKET);
                
                // 创建成员表达式（数组访问）
                const memberExpr = new ASTNode('MemberExpression');
                memberExpr.addChild(expression);
                memberExpr.addChild(index);
                memberExpr.setAttribute('computed', true);
                memberExpr.location = expression.location;
				expression.parent = memberExpr;
                expression = memberExpr;
            }
			// 结构体成员访问（点操作符）
            else if (this.matchToken(TokenType.DOT)) {
                this.consumeToken();
                const memberName = this.expectToken(TokenType.IDENTIFIER);
                
                if (!memberName) {
                    this.addError('Expected member name after . operator');
                    return expression;
                }
                
                const memberExpr = new ASTNode('MemberExpression');
                memberExpr.addChild(expression);
                memberExpr.addChild(ASTBuilder.identifier(memberName.value));
                memberExpr.setAttribute('computed', false);
                memberExpr.setAttribute('operator', '.');
                memberExpr.location = expression.location;
				expression.parent = memberExpr;
                expression = memberExpr;
            }
            // 结构体指针成员访问（箭头操作符）
            else if (this.matchToken(TokenType.ARROW)) {
                this.consumeToken();
                const memberName = this.expectToken(TokenType.IDENTIFIER);
                
                if (!memberName) {
                    this.addError('Expected member name after -> operator');
                    return expression;
                }
                
                const memberExpr = new ASTNode('MemberExpression');
                memberExpr.addChild(expression);
                memberExpr.addChild(ASTBuilder.identifier(memberName.value));
                memberExpr.setAttribute('computed', false);
                memberExpr.setAttribute('operator', '->');
                memberExpr.location = expression.location;
				expression.parent = memberExpr;
                expression = memberExpr;
            }
            // 后置递增/递减
            else if (this.matchToken(TokenType.INCREMENT) || this.matchToken(TokenType.DECREMENT)) {
                const operatorToken = this.consumeToken();
                const unaryExpr = ASTBuilder.unaryExpression(operatorToken.value, expression);
                unaryExpr.prefix = false;
                unaryExpr.location = expression.location;
				expression.parent = unaryExpr;
                expression = unaryExpr;
            }
            else {
                break;
            }
        }

        return expression;
    }

	/**
	 * `sizeof(<type>)` and `sizeof(<expression>)`.
	 *
	 * A type is told from an expression by how the argument STARTS: a type
	 * keyword, or one of the dialect's own type names. Anything else is an
	 * expression. The distinction is recorded in the argument itself -- a
	 * string literal holds the type's name, anything else is a real
	 * expression -- so that the semantic pass can tell them apart without
	 * re-parsing.
	 *
	 * @param {object} token The `sizeof` token
	 * @param {string} [name='sizeof'] The builtin name to record on the call
	 * @returns {ASTNode}
	 */
	parseSizeof(token, name = 'sizeof') {
		this.consumeToken();
		const parenthesized = this.matchToken(TokenType.LEFT_PAREN);
		if (parenthesized) this.consumeToken();
		let argument;
		if (this.isTypeNameStart()) {
			const name = this.readTypeName(parenthesized);
			argument = ASTBuilder.stringLiteral(name).setAttribute('location', token.location);
			argument.setAttribute('isTypeName', true);
		} else {
			argument = this.parseExpression();
			if (argument) argument.parent = null;
		}
		if (parenthesized) this.expectToken(TokenType.RIGHT_PAREN);
		const call = ASTBuilder.functionCall(ASTBuilder.identifier(name));
		call.arguments = [argument];
		if (argument) argument.parent = call;
		call.location = token.location;
		return call;
	}

	/**
	 * Whether the token under the cursor can begin a type name.
	 *
	 * @returns {boolean}
	 */
	isTypeNameStart() {
		const typeKeywords = ['INT', 'CHAR', 'FLOAT', 'DOUBLE', 'VOID', 'LONG', 'SHORT',
			'SIGNED', 'UNSIGNED', 'BOOL', 'STRUCT', 'UNION', 'ENUM'];
		const special = ['device', 'content_t', 'null_t', 'item_t', 'liquid_t', 'unit_t', 'block_t', 'string_t'];
		const token = this.getCurrentToken();
		if (!token) return false;
		if (typeKeywords.includes(token.type)) return true;
		// A storage word can open a type name (`remote int[4]`, `volatile int`),
		// but `remote(x, y)` / `byname(&c)` are calls: a following `(` means the
		// parenthesized text is an expression, not a type name.
		if (['REMOTE', 'BYNAME', 'CONST', 'VOLATILE', 'NEAR', 'REGISTER', 'STATIC',
			'PERSISTENT', 'EXTERN', 'AUTO'].includes(token.type)) {
			const next = this.peekToken(1);
			return !!next && next.type !== TokenType.LEFT_PAREN;
		}
		return token.type === 'IDENTIFIER' && (special.includes(token.value)
			|| this.knownTypeNames?.has?.(token.value) === true);
	}

	/**
	 * Collect the tokens that make up a type name.
	 *
	 * @param {boolean} parenthesized Stop at the closing parenthesis
	 * @returns {string}
	 */
	readTypeName(parenthesized) {
		const parts = [];
		while (true) {
			const token = this.getCurrentToken();
			if (!token) break;
			if (parenthesized && token.type === 'RIGHT_PAREN') break;
			if (token.type === 'LEFT_PAREN' || token.type === 'SEMICOLON' || token.type === 'COMMA') break;
			// `[4]` / `[]` dimensions are one part: `getTypeInfo` reads them
			// attached to the element (`int[4]`), not as separate words.
			if (token.type === TokenType.LEFT_BRACKET) {
				const dim = ['['];
				this.consumeToken();
				const inner = this.getCurrentToken();
				if (inner && inner.type === TokenType.NUMBER) {
					dim.push(inner.value);
					this.consumeToken();
				}
				this.expectToken(TokenType.RIGHT_BRACKET);
				dim.push(']');
				parts.push(dim.join(''));
				continue;
			}
			parts.push(token.value ?? String(token.type).toLowerCase());
			this.consumeToken();
			// `struct pt` / `union u`: the tag belongs to the name. Unlike the
			// pinned base types, the type name keeps going after it (`struct pt *`,
			// `struct pt *byname`), so only pair the tag here and keep reading.
			if ((token.type === 'STRUCT' || token.type === 'UNION')
				&& this.getCurrentToken()?.type === 'IDENTIFIER') {
				parts.push(this.getCurrentToken().value);
				this.consumeToken();
			}
		}
		return parts.join(' ').trim();
	}

    parsePrimaryExpression() {
        const token = this.getCurrentToken();

        switch (token.type) {
			// These cases handles builtin functions.
			// Why aren't they identifiers?
			// These cases handles builtin functions.
			// Why aren't they identifiers?
			case TokenType.SIZEOF: {
				return this.parseSizeof(token);
			}

			case TokenType.WIDTHOF: {
				return this.parseSizeof(token, 'widthof');
			}

			case TokenType.ASM:
			case TokenType.DRAW:
			case TokenType.PRINT:
			case TokenType.PRINTCHAR:
			case TokenType.FORMAT:
			case TokenType.DRAWFLUSH:
			case TokenType.PRINTFLUSH:
			case TokenType.GETLINK:
			case TokenType.UNITBIND:
			case TokenType.UNITCONTROL:
			case TokenType.UNITRADAR:
			case TokenType.UNITLOCATE:
			case TokenType.CONTROL:
			case TokenType.RADAR:
			case TokenType.SENSOR:
			case TokenType.SET:
			case TokenType.OP:
			case TokenType.LOOKUP:
			case TokenType.WAIT:
			case TokenType.STOP:
			case TokenType.END:
			case TokenType.JUMP:
			case TokenType.READ:
			case TokenType.WRITE:
            case TokenType.IDENTIFIER: {
                this.consumeToken();
                return ASTBuilder.identifier(token.value).setAttribute('location', token.location);
            }
			/*
			`byname` is a reserved word so that `int *byname q` needs no
			lookahead -- but it is also the pseudo function `byname(&c)`, so in
			expression position it is handed over as the identifier it looks
			like. The postfix parser then turns `byname(` into a builtin call.
			*/
            case TokenType.BYNAME: {
                this.consumeToken();
                return ASTBuilder.identifier('byname').setAttribute('location', token.location);
            }
			/*
			Same for `remote`: a reserved word, but `remote(dev, var)` is a call,
			so in expression position it is handed over as an identifier.
			*/
            case TokenType.REMOTE: {
                this.consumeToken();
                return ASTBuilder.identifier('remote').setAttribute('location', token.location);
            }
            
            case TokenType.NUMBER: {
                this.consumeToken();
                return ASTBuilder.numericLiteral(token.value).setAttribute('location', token.location);
            }

			case TokenType.TRUE: {
				this.consumeToken();
                return ASTBuilder.numericLiteral(true).setAttribute('location', token.location);
			}

			case TokenType.FALSE: {
				this.consumeToken();
                return ASTBuilder.numericLiteral(false).setAttribute('location', token.location);
			}
            
            case TokenType.STRING: {
                this.consumeToken();
                return ASTBuilder.stringLiteral(token.value, token.raw).setAttribute('location', token.location);
            }
            
            case TokenType.CHARACTER: {
                this.consumeToken();
                return ASTBuilder.characterLiteral(token.value, token.raw).setAttribute('location', token.location);
            }
            
            case TokenType.NULL: {
                this.consumeToken();
                return ASTBuilder.nullLiteral().setAttribute('location', token.location);
            }
            
            case TokenType.PREDEFINED_CONSTANT: {
                this.consumeToken();
                // @开头的预定义常量作为标识符处理
                return ASTBuilder.identifier(token.value).setAttribute('location', token.location);
            }
            
            case TokenType.LEFT_PAREN: {
                this.consumeToken();
                const expression = this.parseExpression();
                this.expectToken(TokenType.RIGHT_PAREN);
                return expression;
            }

            case TokenType.LEFT_BRACE: {
                const inits = this.parseInitializerList();
                return inits;
            }
            
            default:
                this.addError(
                    `Expected an expression, but found ${describeFoundToken(token)}`,
                    token.location,
                    { code: 'E_PARSE_EXPECTED_EXPRESSION',
                        details: { found: token.type } });
                /*
                Never consume the enclosing block's `}` or EOF. The statement
                parser must leave them for the construct that owns them; eating
                one here turns a missing expression into a cascade of
                end-of-file errors.
                */
                if (token.type !== TokenType.RIGHT_BRACE && token.type !== TokenType.EOF) {
                    this.consumeToken();
                }
                return null;
        }
    }

    isBuiltinFunction(name) {
        const builtins = [
			'draw', 'print', 'drawflush', 'printflush', 'getlink', 'ceil', 'floor', 'sqrt', 'rand', 'abs', 'memcpy', 'pow',
			'control', 'radar', 'sensor', 'set', 'op', 'lookup', 'ubind', 'ulocate', 'ucontrol', 'uradar', 'min', 'max',
			'wait', 'stop', 'end', 'jump', 'read', 'write', 'asm', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'adiff',
			'memsp', 'memsp_near', 'printchar', 'format', 'stricteq', 'byname', 'printf', 'assert',
			/*
			`vecalias` / `veccpy` are intrinsics, not functions: they have no
			body to call, and their array arguments are laid out by the generator
			itself. Making them BUILTIN calls is what puts them in front of the
			argument-delivery machinery, which would otherwise alias a caller's
			array to a parameter that does not exist.
			*/
			'vecalias', 'veccpy', 'slice', ...(this.extraFunctions.map(func => func.name))
		];
        return builtins.includes(name);
    }
	
	// Added at 2nd fixing conversation
	// 添加特殊内建函数处理
	parseBuiltinCall(functionName, startLocation) {
		const builtinCall = ASTBuilder.builtinCall(functionName);
		builtinCall.location = startLocation;

		this.expectToken(TokenType.LEFT_PAREN);
		
		// I don't think this is really necessary...
		switch (functionName) {
			case 'draw':
			case 'control':
			case 'ucontrol':
			case 'ulocate':
				// 第一个参数是操作名称（字符串）
				const opNameToken = this.expectToken(TokenType.STRING);
				if (opNameToken) {
					builtinCall.arguments.push(ASTBuilder.stringLiteral(opNameToken.value));
				}
				break;

			case 'radar':
			case 'uradar':
				// 四个操作名称参数
				for (let i = 0; i < 4; i++) {
					const radarOpToken = this.expectToken(TokenType.STRING);
					if (radarOpToken) {
						builtinCall.arguments.push(ASTBuilder.stringLiteral(radarOpToken.value));
					}
					if (i < 3 && !this.matchToken(TokenType.COMMA)) break;
					if (i < 3) this.consumeToken(); // 跳过逗号
				}
				break;
				
			default:
				// 默认参数处理
				break;
		}
		
		// 继续解析剩余参数
		if (!this.matchToken(TokenType.RIGHT_PAREN)) {
			do {
				// 对于set和op等函数，可能有特殊的参数要求
				if ((functionName === 'set' || functionName === 'op') && 
					builtinCall.arguments.length === 0) {
					// 第一个参数是目标变量名
					const targetVar = this.expectToken(TokenType.IDENTIFIER);
					if (targetVar) {
						builtinCall.arguments.push(ASTBuilder.identifier(targetVar.value));
					}
				} else {
					const arg = this.parseExpression();
					if (arg) {
						builtinCall.arguments.push(arg);
						arg.parent = builtinCall;
					}
				}
			} while (this.matchToken(TokenType.COMMA) && this.consumeToken());
		}
		
		this.expectToken(TokenType.RIGHT_PAREN);
		return builtinCall;
	}
}