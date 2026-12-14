/*
Shared diagnostic shape and location normalization.

Stages keep their existing `message` / `line` / `column` fields so current
callers and tests continue to work. New consumers also get:

  severity, stage, code, range { start, end }, related, hints, fix

`range` is what a source viewer needs for an insertion point or a multi-character
underline. `line`/`column` are the start of that range.
*/

/**
 * Find a location object on a location, an AST node, or an attribute node.
 *
 * @param {any} where
 * @returns {{line:number, column:number, index?:number, endLine?:number,
 *            endColumn?:number, endIndex?:number, length?:number}}
 */
export function diagnosticLocation(where) {
	if (where === null || where === undefined) return { line: 0, column: 0 };
	if (typeof where === 'number') return { line: where, column: 0 };
	if (typeof where.line === 'number') return where;
	const candidate = (typeof where.location === 'object' && where.location)
		? where.location
		: (typeof where.getAttribute === 'function' ? where.getAttribute('location') : null);
	return candidate ? diagnosticLocation(candidate) : { line: 0, column: 0 };
}

/**
 * Convert any accepted location form into a start/end range.
 *
 * @param {any} where
 * @returns {{start:{line:number,column:number,index?:number},
 *            end:{line:number,column:number,index?:number}}}
 */
export function diagnosticRange(where) {
	const loc = diagnosticLocation(where);
	const start = { line: loc.line ?? 0, column: loc.column ?? 0 };
	if (typeof loc.index === 'number') start.index = loc.index;
	const length = Number.isFinite(Number(loc.length)) ? Number(loc.length) : 0;
	const end = {
		line: typeof loc.endLine === 'number' ? loc.endLine : start.line,
		column: typeof loc.endColumn === 'number'
			? loc.endColumn : start.column + length
	};
	if (typeof loc.endIndex === 'number') end.index = loc.endIndex;
	else if (typeof loc.index === 'number') end.index = loc.index + length;
	return { start, end };
}

function defaultCode(stage, severity) {
	const prefix = severity === 'warning' ? 'W' : 'E';
	switch (stage) {
		case 'lexer': return `${prefix}_LEXER`;
		case 'parser': return `${prefix}_PARSE`;
		case 'semantic': return `${prefix}_SEMANTIC`;
		case 'optimizer': return `${prefix}_OPTIMIZER`;
		case 'codegen': return `${prefix}_CODEGEN`;
		default: return `${prefix}_DIAGNOSTIC`;
	}
}

/**
 * Build one structured diagnostic.
 *
 * @param {object} info
 * @param {'error'|'warning'|'note'} [info.severity]
 * @param {string} [info.stage]
 * @param {string} [info.code]
 * @param {string} info.message
 * @param {any} [info.location]
 * @param {any[]} [info.related]
 * @param {any[]} [info.hints]
 * @param {any} [info.fix]
 * @param {any} [info.details]
 * @returns {object}
 */
export function makeDiagnostic(info) {
	const severity = info.severity ?? 'error';
	const stage = info.stage ?? 'semantic';
	const range = info.range ?? diagnosticRange(info.location);
	const start = range.start ?? { line: 0, column: 0 };
	const end = range.end ?? start;
	const diagnostic = {
		severity,
		stage,
		code: info.code ?? defaultCode(stage, severity),
		message: info.message,
		range: { start, end },
		// Compatibility fields: callers only knew line/column.
		line: start.line ?? 0,
		column: start.column ?? 0,
		endLine: end.line ?? start.line ?? 0,
		endColumn: end.column ?? start.column ?? 0
	};
	if (typeof start.index === 'number') diagnostic.index = start.index;
	if (info.related?.length) {
		diagnostic.related = info.related.map(item => ({
			...item,
			range: item.range ?? diagnosticRange(item.location)
		}));
	}
	if (info.hints?.length) diagnostic.hints = info.hints;
	if (info.fix) diagnostic.fix = info.fix;
	if (info.details !== undefined) diagnostic.details = info.details;
	return diagnostic;
}

/*
Plain-data copies for boundaries that cannot carry AST objects: the Web Worker
message port and the command-line JSON report. `range` and `related` may point
at the AST that produced the diagnostic, so a diagnostic that is fine inside
the compiler still fails `structuredClone` / `JSON.stringify` if it is sent
across as-is.
*/

/**
 * Copy a source range without dragging along AST nodes.
 * @param {any} range
 * @returns {{start: object, end: object}?}
 */
export function sanitizeRange(range) {
	if (!range || !range.start) return null;
	const point = value => {
		const result = {};
		if (value && value.line !== undefined) result.line = value.line;
		if (value && value.column !== undefined) result.column = value.column;
		if (value && value.index !== undefined) result.index = value.index;
		return result;
	};
	return { start: point(range.start), end: point(range.end ?? range.start) };
}

/**
 * Keep the structured diagnostic fields while stripping AST objects and
 * cycles.
 *
 * @param {any[]} list
 * @returns {object[]}
 */
export function sanitizeDiagnostics(list) {
	if (!Array.isArray(list)) return [];
	const result = [];
	for (const item of list) {
		if (!item) {
			result.push({ message: `${item}` });
			continue;
		}
		if (typeof item === 'string') {
			result.push({ message: item });
			continue;
		}
		const entry = {};
		try {
			entry.message = (item.message === undefined || item.message === null)
				? String(item) : String(item.message);
		} catch (error) {
			entry.message = '（错误信息无法序列化）';
		}
		for (const key of ['severity', 'stage', 'code', 'line', 'column',
			'endLine', 'endColumn', 'index', 'source', 'sourceLine', 'caret']) {
			if (item[key] !== undefined && item[key] !== null) entry[key] = item[key];
		}
		const range = sanitizeRange(item.range);
		if (range) entry.range = range;
		if (Array.isArray(item.related)) {
			entry.related = item.related.map(related => {
				const copy = { message: String(related?.message ?? related ?? '') };
				for (const key of ['line', 'column', 'endLine', 'endColumn', 'index']) {
					if (related?.[key] !== undefined && related?.[key] !== null) {
						copy[key] = related[key];
					}
				}
				const relatedRange = sanitizeRange(related?.range);
				if (relatedRange) copy.range = relatedRange;
				if (related?.source !== undefined) copy.source = String(related.source);
				return copy;
			});
		}
		if (Array.isArray(item.hints)) {
			entry.hints = item.hints.map(hint => ({
				message: String(hint?.message ?? hint ?? '')
			}));
		}
		if (item.fix) {
			const fixRange = sanitizeRange(item.fix.range);
			if (fixRange) {
				entry.fix = { range: fixRange, text: String(item.fix.text ?? '') };
			}
		}
		result.push(entry);
	}
	return result;
}
