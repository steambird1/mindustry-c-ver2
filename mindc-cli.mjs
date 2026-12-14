#!/usr/bin/env node
/*
Mindustry-C command-line compiler.

WHY THIS FILE EXISTS
--------------------
The compiler itself is browser-first: `main.html` supplies `MemoryBlock`s and
calls `Compiler.compile()`, and the two things the lexer asks the browser for
are `fetch('/include/<file>')` and `import('/include/<file>.js')`. Neither
works in Node, so this file is the host layer the browser had:

  - `fetch` is answered from the repository's own `include/` directory (plus
    any `-I` directory), exactly like `testers/tools/runsim.mjs` does it;
  - `#include "*.js"` extensions are loaded from disk and handed to the
    `Compiler` constructor, with the directive line replaced by a comment so
    line numbers in diagnostics still match the source;
  - the compiler's debug `console.log` output is silenced while `compile()`
    runs (see AI_README.md pitfall 3: never replace it with a logger that
    calls `String()`, because the optimizer prints AST nodes that are still
    being built).

MULTIPLE INPUTS
---------------
One input file is one processor program. Several inputs are several programs,
compiled independently -- never linked into one. The only cross-program fact
the compiler can check is the `shared` memory ABI (`mindcSharedLayout.js`), so
`--check-layout` compares every program's manifest against the first input's.
`remote(processor, name)` targets are runtime names and cannot be checked.

The command has no package.json to lean on: the root `.js` modules are ES
modules, which Node only loads without a package.json thanks to its syntax
detection (Node >= 22.7). Importing them dynamically is what lets an older
Node get a readable message instead of `Unexpected token 'export'`.
*/

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/* The repository's `include/` directory, resolved from this file, not cwd. */
const INCLUDE_ROOT = path.join(HERE, 'include');
const DEFAULT_TARGET = 154.3;

const EXIT = {
	ok: 0,
	compile: 1,
	usage: 2,
	internal: 3,
	layout: 4
};

/*
There is no package.json by design, so Node's ESM loader prints
MODULE_TYPELESS_PACKAGE_JSON the first time it reparses a root `.js` module as
ESM. That warning is about Node's own startup cost and says nothing the user
can act on; keep every other warning.
*/
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...args) {
	const options = args[0];
	const code = (warning && typeof warning === 'object' && warning.code)
		|| (options && typeof options === 'object' && options.code);
	if (code === 'MODULE_TYPELESS_PACKAGE_JSON') return undefined;
	return emitWarning.apply(process, [warning, ...args]);
};

/* The compiler needs a host-provided include root; keep this in one place. */
class CliError extends Error {
	constructor(message, exitCode = EXIT.usage) {
		super(message);
		this.name = 'CliError';
		this.exitCode = exitCode;
	}
}

const USAGE = `mindc -- compile Mindustry-C source to Mindustry logic (mlog)

usage:
  node mindc-cli.mjs [options] <input.c>                 code to stdout
  node mindc-cli.mjs [options] <input.c> -o program.mlog
  node mindc-cli.mjs [options] a.c b.c --out-dir build   one .mlog per program
  node mindc-cli.mjs [options] a.c b.c --out-dir build --check-layout

options:
  -o, --output <file>            write the generated code to <file>; '-' is stdout
      --out-dir <dir>            write <input-name>.mlog into <dir> (multi-input)
  -m, --memory <spec>            link a memory block: name=size[:private|shared[:stableId]]
                                 repeatable, applies to every program
      --memory-for <input>=<spec> override the memory blocks of one input
                                 (a comma-separated list, replaces -m for it)
  -I, --include <dir>            add a header/extension search directory
  -t, --target <version>         target Mindustry version (default ${DEFAULT_TARGET})
      --legacy-char-string       read 'char' as 'string_t' (transition mode)
      --layout                   print each program's shared-memory manifest
      --print-layout-pragma      print #pragma shared_layout("hash") per program
      --stats                    print instruction/byte counts per program
      --json                     machine-readable report on stdout (code included)
      --check                    compile only; write no code
      --check-layout             verify that every program's shared layout matches
      --fail-fast                stop after the first failing program
      --verbose                  show the compiler's own debug output on stderr
  -h, --help                     show this help
  -V, --version                  show compiler and Node versions

notes:
  * One input is one processor program. Several inputs are compiled
    independently; they are never linked into one program.
  * Without -m no memory block is linked. Programs that need memory must be
    given blocks, for example: -m cell1=64
  * --check-layout compares the shared manifest of every input against the
    first one. Differences exit with code ${EXIT.layout}.
  * exit codes: ${EXIT.ok} ok, ${EXIT.compile} compile error, ${EXIT.usage} usage/IO,
    ${EXIT.internal} internal compiler error, ${EXIT.layout} shared layout mismatch
`;

/**
 * A usage error has no diagnostics to report; an option value that looks like
 * a memory block is the same kind of mistake.
 *
 * @param {string[]} argv
 * @returns {object}
 */
function parseArgs(argv) {
	const options = {
		inputs: [],
		memorySpecs: [],
		memoryFor: [],
		includes: [],
		target: DEFAULT_TARGET,
		legacyCharString: false,
		layout: false,
		printLayoutPragma: false,
		stats: false,
		json: false,
		check: false,
		checkLayout: false,
		failFast: false,
		verbose: false,
		output: null,
		outDir: null,
		help: false,
		version: false
	};

	for (let index = 0; index < argv.length; index++) {
		const raw = argv[index];
		if (raw === '--') {
			options.inputs.push(...argv.slice(index + 1));
			break;
		}
		/* A lone '-' is stdin, not an option. */
		if (raw === '-' || !raw.startsWith('-')) {
			options.inputs.push(raw);
			continue;
		}

		let name = raw;
		let value = null;
		const equals = raw.indexOf('=');
		if (equals >= 0) {
			name = raw.slice(0, equals);
			value = raw.slice(equals + 1);
		}

		const takeValue = () => {
			if (value !== null) return value;
			if (index + 1 >= argv.length) {
				throw new CliError(`option ${name} needs a value`);
			}
			return argv[++index];
		};
		const rejectValue = () => {
			if (value !== null) {
				throw new CliError(`option ${name} does not take a value`);
			}
		};

		switch (name) {
			case '-h':
			case '--help':
				rejectValue();
				options.help = true;
				break;
			case '-V':
			case '--version':
				rejectValue();
				options.version = true;
				break;
			case '-o':
			case '--output':
				options.output = takeValue();
				break;
			case '--out-dir':
				options.outDir = takeValue();
				break;
			case '-m':
			case '--memory':
				options.memorySpecs.push(takeValue());
				break;
			case '--memory-for':
				options.memoryFor.push(takeValue());
				break;
			case '-I':
			case '--include':
				options.includes.push(takeValue());
				break;
			case '-t':
			case '--target': {
				const text = takeValue();
				const target = Number(text);
				if (!Number.isFinite(target) || target <= 0) {
					throw new CliError(`--target expects a positive number, got '${text}'`);
				}
				options.target = target;
				break;
			}
			case '--legacy-char-string':
				rejectValue();
				options.legacyCharString = true;
				break;
			case '--layout':
				rejectValue();
				options.layout = true;
				break;
			case '--print-layout-pragma':
				rejectValue();
				options.printLayoutPragma = true;
				break;
			case '--stats':
				rejectValue();
				options.stats = true;
				break;
			case '--json':
				rejectValue();
				options.json = true;
				break;
			case '--check':
				rejectValue();
				options.check = true;
				break;
			case '--check-layout':
				rejectValue();
				options.checkLayout = true;
				break;
			case '--fail-fast':
				rejectValue();
				options.failFast = true;
				break;
			case '--verbose':
				rejectValue();
				options.verbose = true;
				break;
			default:
				throw new CliError(`unknown option '${raw}'`);
		}
	}

	return options;
}

/**
 * `name=size[:role[:stableId]]`, comma separated. This is the same grammar as
 * a test's `// MEMORY:` annotation, but it is validated here instead of being
 * silently coerced: a mistyped block is an argument error, not a compiler
 * error.
 *
 * @param {string} text
 * @param {string} label
 * @returns {{name: string, size: number, role: 'private'|'shared',
 *            stableId: number|null}[]}
 */
function parseBlockSpec(text, label) {
	const blocks = [];
	for (const raw of String(text).split(',')) {
		const part = raw.trim();
		if (!part) continue;
		const equals = part.indexOf('=');
		if (equals <= 0) {
			throw new CliError(`${label}: expected name=size[:private|shared[:stableId]], got '${part}'`);
		}
		const name = part.slice(0, equals).trim();
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
			throw new CliError(`${label}: '${name}' is not a valid block name`);
		}
		const [sizeText, roleText = '', stableText = ''] =
			part.slice(equals + 1).split(':').map(value => value.trim());
		const size = Number(sizeText);
		if (!Number.isInteger(size) || size <= 0) {
			throw new CliError(`${label}: block '${name}' needs a positive integer size, got '${sizeText}'`);
		}
		if (roleText && roleText !== 'private' && roleText !== 'shared') {
			throw new CliError(`${label}: block '${name}' role must be 'private' or 'shared', got '${roleText}'`);
		}
		let stableId = null;
		if (stableText) {
			stableId = Number(stableText);
			if (!Number.isInteger(stableId) || stableId <= 0) {
				throw new CliError(`${label}: block '${name}' stable id must be a positive integer, got '${stableText}'`);
			}
		}
		const role = roleText === 'shared' ? 'shared' : 'private';
		if (role !== 'shared' && stableId !== null) {
			throw new CliError(`${label}: block '${name}' is private but has a stable id; only shared blocks can have one`);
		}
		blocks.push({ name, size, role, stableId });
	}
	if (blocks.length === 0) {
		throw new CliError(`${label}: no memory blocks in '${text}'`);
	}
	return blocks;
}

/**
 * `--memory-for <input>=<blocks>`. The first `=` splits the input away from
 * the block list, because a block list itself contains `=`.
 *
 * @param {string[]} entries
 * @param {string} cwd
 * @returns {Map<string, object[]>}
 */
function parseMemoryFor(entries, cwd) {
	const byInput = new Map();
	for (const entry of entries) {
		const equals = entry.indexOf('=');
		if (equals <= 0) {
			throw new CliError(`--memory-for expects <input>=<blocks>, got '${entry}'`);
		}
		const input = entry.slice(0, equals).trim();
		const absolute = path.resolve(cwd, input);
		if (byInput.has(absolute)) {
			throw new CliError(`--memory-for is given twice for '${input}'`);
		}
		byInput.set(absolute, parseBlockSpec(entry.slice(equals + 1), `--memory-for ${input}`));
	}
	return byInput;
}

/**
 * @param {object} options
 * @param {string} cwd
 * @param {Map<string, object[]>} memoryFor
 * @param {object[]} globalBlocks
 * @returns {object[]}
 */
function buildPrograms(options, cwd, memoryFor, globalBlocks) {
	const used = new Set();
	const programs = options.inputs.map(input => {
		const stdin = input === '-';
		const absolute = stdin ? null : path.resolve(cwd, input);
		const blocks = absolute && memoryFor.has(absolute)
			? memoryFor.get(absolute) : globalBlocks;
		if (absolute && memoryFor.has(absolute)) used.add(absolute);
		return {
			input,
			absolute,
			sourceDir: stdin ? cwd : path.dirname(absolute),
			blocks,
			source: ''
		};
	});
	for (const key of memoryFor.keys()) {
		if (!used.has(key)) {
			throw new CliError(`--memory-for names '${key}', which is not one of the inputs`);
		}
	}
	return programs;
}

/**
 * Where each program's code goes. `null` means stdout. `--check` writes
 * nothing at all.
 *
 * @param {object[]} programs
 * @param {object} options
 * @param {string} cwd
 * @returns {(string|null)[]}
 */
function resolveOutputs(programs, options, cwd) {
	if (options.output !== null && options.outDir !== null) {
		throw new CliError('use either -o or --out-dir, not both');
	}
	const multiple = programs.length > 1;
	let outDir = options.outDir === null ? null : path.resolve(cwd, options.outDir);
	let singleOutput = null;

	if (options.output !== null && options.output !== '-') {
		const resolved = path.resolve(cwd, options.output);
		if (multiple) {
			if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
				throw new CliError('with more than one input, -o must be a directory; use --out-dir <dir>');
			}
			outDir = resolved;
		} else {
			singleOutput = resolved;
		}
	}
	if (multiple && outDir === null) {
		throw new CliError('more than one input needs --out-dir <dir> (one .mlog per program)');
	}
	if (options.check) return programs.map(() => null);

	const outputs = programs.map(program => {
		if (outDir === null) return singleOutput;
		const base = path.basename(program.absolute ?? 'stdin.c', '.c');
		return path.join(outDir, `${base}.mlog`);
	});

	/* Two processors with the same file name would overwrite each other. */
	if (outDir !== null && multiple) {
		const seen = new Map();
		for (const [index, output] of outputs.entries()) {
			const key = path.resolve(output).toLowerCase();
			if (seen.has(key)) {
				throw new CliError(`'${programs[index].input}' and '${programs[seen.get(key)].input}' `
					+ `would both write '${output}'; rename one or use separate output directories`);
			}
			seen.set(key, index);
		}
	}
	return outputs;
}

/**
 * First root that contains `name`. Roots are searched in order; the resolved
 * path must stay inside the root it was found in.
 *
 * @param {string} name
 * @param {string[]} roots
 * @returns {string|null}
 */
function findInRoots(name, roots) {
	for (const root of roots) {
		const base = path.resolve(root);
		const file = path.resolve(base, name);
		if (file !== base && !file.startsWith(base + path.sep)) continue;
		try {
			if (fs.statSync(file).isFile()) return file;
		} catch (error) {
			/* keep looking */
		}
	}
	return null;
}

/**
 * Answer the lexer's `fetch('/include/<file>')` from the local disk.
 * @param {string[]} roots
 * @returns {() => void} restore
 */
function installFetch(roots) {
	const original = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		const text = String(url ?? '');
		if (text.startsWith('/include/')) {
			const file = findInRoots(text.slice('/include/'.length), roots);
			if (file) {
				return new Response(fs.readFileSync(file, 'utf8'), { status: 200 });
			}
			return new Response('', { status: 404 });
		}
		if (original) return original(url, init);
		throw new Error(`fetch is not available (${text})`);
	};
	return () => {
		if (original) globalThis.fetch = original;
		else delete globalThis.fetch;
	};
}

/**
 * `#include "*.js"` names a compiler extension. The browser resolves it with
 * `import('/include/<file>.js')`; in Node that absolute specifier cannot be
 * resolved, so the line is replaced by a comment (line numbers matter) and the
 * module is handed to the Compiler instead. A `.js` file that cannot be found
 * is left alone on purpose: the lexer then reports its own "Cannot open
 * included file" diagnostic.
 *
 * @param {string} source
 * @param {string[]} roots
 * @param {Map<string, any>} cache
 * @returns {Promise<{source: string, extensions: any[]}>}
 */
async function prepareSource(source, roots, cache) {
	let text = String(source ?? '');
	const extensions = [];
	const pattern = /^[ \t]*#[ \t]*include[ \t]+"([^"]+\.js)"[ \t]*$/gm;
	for (const match of text.matchAll(pattern)) {
		const file = findInRoots(match[1], roots);
		if (!file) continue;
		let module = cache.get(file);
		if (!module) {
			try {
				module = await import(pathToFileURL(file).href);
			} catch (error) {
				throw new CliError(`cannot load extension '${match[1]}': ${error?.message ?? error}`,
					EXIT.compile);
			}
			cache.set(file, module);
		}
		const extension = module?.extension;
		if (!extension) continue;
		extensions.push(extension);
		text = text.replace(match[0], `// (extension ${match[1]} loaded by mindc-cli)`);
	}
	return { source: text, extensions };
}

/**
 * The optimizer logs every round, and its logs call `String()` on AST nodes
 * that may not be fully constructed. Silent means noop; verbose means stderr,
 * never stdout, because stdout is the generated program.
 *
 * @param {boolean} verbose
 * @returns {() => void} restore
 */
function withCompilerLogs(verbose) {
	const saved = {
		log: console.log,
		debug: console.debug,
		info: console.info,
		warn: console.warn
	};
	const noop = () => {};
	if (verbose) {
		console.log = console.error;
		console.debug = console.error;
		console.info = console.error;
	} else {
		console.log = noop;
		console.debug = noop;
		console.info = noop;
		console.warn = noop;
	}
	return () => {
		console.log = saved.log;
		console.debug = saved.debug;
		console.info = saved.info;
		console.warn = saved.warn;
	};
}

/**
 * Load the compiler modules. Everything is dynamic so an old Node that cannot
 * parse the repository's `.js` ES modules gets a readable message.
 *
 * @returns {Promise<object>}
 */
let compilerModules = null;
async function loadCompiler() {
	if (compilerModules) return compilerModules;
	try {
		const [mindc, base, generatorBase, shared, diagnostics] = await Promise.all([
			import('./mindc.js'),
			import('./mindcBase.js'),
			import('./mindcGeneratorBase.js'),
			import('./mindcSharedLayout.js'),
			import('./mindcDiagnostics.js')
		]);
		compilerModules = {
			Compiler: mindc.Compiler,
			defaultExtensions: mindc.defaultExtensions,
			AttributeClass: base.AttributeClass,
			MemoryBlock: generatorBase.MemoryBlock,
			compareSharedLayouts: shared.compareSharedLayouts,
			describeSharedLayout: shared.describeSharedLayout,
			sanitizeDiagnostics: diagnostics.sanitizeDiagnostics
		};
	} catch (error) {
		const text = String(error?.message ?? error);
		if (/Unexpected token 'export'|Cannot use import statement|ERR_REQUIRE_ESM/.test(text)) {
			throw new CliError(`the repository's modules are ES modules, which this Node `
				+ `(${process.version}) cannot import without a package.json; use Node 22.7 or newer`);
		}
		throw error;
	}
	return compilerModules;
}

/**
 * Compile one program. The source is already read and the blocks are already
 * validated.
 *
 * @param {object} program
 * @param {object} options
 * @param {object} modules
 * @param {Map<string, any>} extensionCache
 * @returns {Promise<object>}
 */
async function compileProgram(program, options, modules, extensionCache) {
	const roots = [...options.includeDirs, program.sourceDir, INCLUDE_ROOT];
	const prepared = await prepareSource(program.source, roots, extensionCache);

	const config = new modules.AttributeClass();
	config.setAttribute('targetVersion', options.target);
	if (options.legacyCharString) config.setAttribute('legacyCharString', true);

	const blocks = program.blocks.map(block => new modules.MemoryBlock(block.name, block.size, {
		role: block.role,
		stableId: block.stableId
	}));

	const restoreFetch = installFetch(roots);
	const restoreLogs = withCompilerLogs(options.verbose);
	try {
		const compiler = new modules.Compiler(prepared.source, blocks, config,
			prepared.extensions.length
				? [...modules.defaultExtensions, ...prepared.extensions]
				: undefined);
		return await compiler.compile();
	} finally {
		restoreLogs();
		restoreFetch();
	}
}

/**
 * @param {string} file
 * @param {object} diagnostic
 * @returns {string}
 */
function formatDiagnostic(file, diagnostic) {
	if (diagnostic === null || diagnostic === undefined) return `${file}: error: (empty diagnostic)`;
	if (typeof diagnostic === 'string') return `${file}: error: ${diagnostic}`;

	const severity = diagnostic.severity ?? 'error';
	const code = diagnostic.code ? `[${diagnostic.code}]` : '';
	const line = Number(diagnostic.line) || 0;
	const column = Number(diagnostic.column) || 0;
	const source = diagnostic.source ?? file;
	const where = line > 0 ? `${source}:${line}:${column}` : source;
	const lines = [`${where}: ${severity}${code}: ${diagnostic.message ?? String(diagnostic)}`];

	if (line > 0 && diagnostic.sourceLine !== undefined) {
		const gutter = ' '.repeat(4);
		lines.push(`${gutter}${line} | ${diagnostic.sourceLine}`);
		if (diagnostic.caret !== undefined) {
			lines.push(`${' '.repeat(4 + String(line).length)} | ${diagnostic.caret}`);
		}
	}
	for (const hint of diagnostic.hints ?? []) {
		lines.push(`  help: ${hint?.message ?? hint}`);
	}
	for (const related of diagnostic.related ?? []) {
		const relatedLine = Number(related?.line) || 0;
		const relatedWhere = relatedLine > 0
			? `${related.source ?? file}:${relatedLine}:${Number(related.column) || 0}`
			: (related?.source ?? file);
		lines.push(`  note: ${relatedWhere}: ${related?.message ?? related}`);
	}
	if (diagnostic.fix?.text !== undefined) {
		lines.push(`  fix: ${diagnostic.fix.text}`);
	}
	return lines.join('\n');
}

/**
 * @param {object[]} entries
 * @param {object} modules
 * @returns {object}
 */
function checkLayouts(entries, modules) {
	const reference = entries[0];
	const result = {
		ok: true,
		reference: reference.input,
		differences: [],
		warnings: []
	};
	for (const entry of entries.slice(1)) {
		const comparison = modules.compareSharedLayouts(reference.layout, entry.layout);
		if (!comparison.ok) {
			result.ok = false;
			for (const difference of comparison.differences) {
				result.differences.push(`${entry.input}: ${difference}`);
			}
		}
		for (const warning of comparison.warnings) {
			const text = `${entry.input}: ${warning}`;
			if (!result.warnings.includes(text)) result.warnings.push(text);
		}
	}
	return result;
}

/**
 * @param {object} entry
 * @returns {{lines: number, bytes: number}}
 */
function codeStats(entry) {
	const code = String(entry.code ?? '');
	return {
		lines: code.split('\n').filter(line => line.trim()).length,
		bytes: Buffer.byteLength(code, 'utf8')
	};
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>} exit code
 */
export async function main(argv) {
	const options = parseArgs(argv);
	if (options.help) {
		process.stdout.write(USAGE);
		return EXIT.ok;
	}
	if (options.version) {
		process.stdout.write(`mindc (mindustry-c command-line compiler)\n`);
		process.stdout.write(`node ${process.version}\n`);
		process.stdout.write(`default target ${DEFAULT_TARGET}\n`);
		return EXIT.ok;
	}

	const cwd = process.cwd();
	if (options.inputs.length === 0) {
		throw new CliError('no input file; see --help');
	}
	const stdinInputs = options.inputs.filter(input => input === '-').length;
	if (stdinInputs > 0 && options.inputs.length > 1) {
		throw new CliError("'-' (stdin) can only be used as the single input");
	}

	options.includeDirs = options.includes.map(dir => path.resolve(cwd, dir));
	const memoryFor = parseMemoryFor(options.memoryFor, cwd);
	const globalBlocks = options.memorySpecs.flatMap(spec => parseBlockSpec(spec, '-m'));
	const programs = buildPrograms(options, cwd, memoryFor, globalBlocks);
	const outputs = resolveOutputs(programs, options, cwd);

	/* Read everything before compiling: a missing file is an IO error, not a
	   diagnostic with a source line. */
	for (const program of programs) {
		try {
			program.source = (program.absolute === null
				? fs.readFileSync(0, 'utf8')
				: fs.readFileSync(program.absolute, 'utf8')).replace(/^\uFEFF/, '');
		} catch (error) {
			throw new CliError(`cannot read '${program.input}': ${error?.message ?? error}`);
		}
	}

	const modules = await loadCompiler();
	const extensionCache = new Map();
	const report = {
		format: 1,
		success: true,
		programs: [],
		layoutCheck: null
	};

	for (const [index, program] of programs.entries()) {
		let result;
		try {
			result = await compileProgram(program, options, modules, extensionCache);
		} catch (error) {
			if (error instanceof CliError && error.exitCode === EXIT.usage) throw error;
			if (error instanceof CliError) {
				/* An extension that cannot be loaded is a program-level error. */
				result = {
					success: false,
					code: '',
					warnings: [],
					errors: [{ severity: 'error', stage: 'driver', message: error.message }]
				};
			} else {
				result = {
					success: false,
					code: '',
					warnings: [],
					errors: [],
					fatalError: `${error?.message ?? error}\n${error?.stack ?? ''}`
				};
			}
		}

		const entry = {
			input: program.input,
			output: outputs[index],
			success: !!result.success,
			code: options.check ? '' : String(result.code ?? ''),
			fatalError: result.fatalError ?? null,
			errors: modules.sanitizeDiagnostics(result.errors),
			warnings: modules.sanitizeDiagnostics(result.warnings),
			layout: result.layout ?? null,
			layoutPragma: result.layout ? `#pragma shared_layout("${result.layout.hash}")` : null
		};
		entry.stats = codeStats(entry);
		report.programs.push(entry);

		if (!options.json) {
			for (const diagnostic of entry.errors) {
				process.stderr.write(`${formatDiagnostic(entry.input, diagnostic)}\n`);
			}
			for (const diagnostic of entry.warnings) {
				process.stderr.write(`${formatDiagnostic(entry.input, diagnostic)}\n`);
			}
			if (entry.fatalError) {
				process.stderr.write(`${entry.input}: internal compiler error: ${entry.fatalError}\n`);
			}
		}

		if (entry.success) {
			if (!options.check && outputs[index] !== null) {
				fs.mkdirSync(path.dirname(outputs[index]), { recursive: true });
				fs.writeFileSync(outputs[index], entry.code, 'utf8');
			}
		}
		if (!entry.success && options.failFast) break;
	}

	if (options.checkLayout) {
		const allCompiled = report.programs.length === programs.length
			&& report.programs.every(entry => entry.success);
		if (!allCompiled) {
			report.layoutCheck = {
				ok: null,
				skipped: true,
				reason: 'not every program compiled',
				reference: report.programs[0]?.input ?? null,
				differences: [],
				warnings: []
			};
		} else {
			report.layoutCheck = checkLayouts(report.programs, modules);
		}

		if (!options.json && report.layoutCheck.ok !== null) {
			const check = report.layoutCheck;
			if (check.ok) {
				process.stderr.write(`ok   shared layout matches ${check.reference}`
					+ `${report.programs[0]?.layout?.hash ? ` (${report.programs[0].layout.hash})` : ''}\n`);
			} else {
				process.stderr.write(`FAIL shared layout differs from ${check.reference}\n`);
				for (const difference of check.differences) {
					process.stderr.write(`     ${difference}\n`);
				}
			}
			for (const warning of check.warnings) {
				process.stderr.write(`warn ${warning}\n`);
			}
		}
	}

	if (!options.json) {
		for (const entry of report.programs) {
			if (!entry.success) continue;
			if (options.stats) {
				process.stderr.write(`${entry.input}: ${entry.stats.lines} instruction(s), `
					+ `${entry.stats.bytes} byte(s)`
					+ `${entry.layout?.hash ? `, layout ${entry.layout.hash}` : ''}\n`);
			}
			if (options.layout) {
				process.stderr.write(`--- ${entry.input}\n`);
				for (const line of modules.describeSharedLayout(entry.layout)) {
					process.stderr.write(`    ${line}\n`);
				}
			}
			if (options.printLayoutPragma) {
				process.stderr.write(`${entry.input}: ${entry.layoutPragma ?? '(no shared layout)'}\n`);
			}
		}
	}

	let exitCode = EXIT.ok;
	if (report.programs.some(entry => entry.fatalError)) exitCode = EXIT.internal;
	else if (report.programs.some(entry => !entry.success)) exitCode = EXIT.compile;
	else if (report.layoutCheck && report.layoutCheck.ok === false) exitCode = EXIT.layout;
	report.success = exitCode === EXIT.ok;

	if (options.json) {
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	} else if (programs.length === 1 && outputs[0] === null && !options.check
		&& report.programs[0]?.success) {
		/* Single input, no -o: the program is the output. Exactly the string
		   the compiler produced, so it is byte-identical to the IDE's copy. */
		process.stdout.write(report.programs[0].code);
	}

	return exitCode;
}

const invokedDirectly = process.argv[1]
	&& path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
	main(process.argv.slice(2)).then(code => {
		process.exitCode = code;
	}).catch(error => {
		if (error instanceof CliError) {
			process.stderr.write(`mindc: ${error.message}\n`);
			if (error.exitCode === EXIT.usage) process.stderr.write(`\ntry --help\n`);
			process.exitCode = error.exitCode;
			return;
		}
		process.stderr.write(`mindc: internal error: ${error?.stack ?? error}\n`);
		process.exitCode = EXIT.internal;
	});
}
