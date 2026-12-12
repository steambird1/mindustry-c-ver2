/*
MinCCompiler on JS -- 编译 Worker

WHY THIS FILE EXISTS
--------------------
`Compiler.compile()` 是一条完整的流水线：词法 -> 语法 -> 语义 -> 优化（最多
10 轮不动点迭代）-> 代码生成。大一点的程序要跑几百毫秒甚至几秒，而且过程中
会 `console.log` 大量调试输出（优化器每轮都会打印，作用域优化还会 dump 整个
AST 节点对象）。放在主线程意味着：

  - 页面在编译期间完全不响应输入；
  - 成千上万条 console 输出把 DevTools / 主线程一起拖垮。

放进 Worker 后主线程始终空闲可输入、可滚动；编译也能被取消（terminate + 重建）。

协议
----
  主线程 -> worker : { id: number, code: string,
                       memory: [{name, size, role?: 'shared'|'private', stableId?: number}] }
  worker -> 主线程 : { id, ok, success, code, layout, fatalError, errors, warnings }
                   | { id, ok: false, error, stack }

`layout` 是本次编译产出的共享内存 ABI（见 `mindcSharedLayout.js`）：纯数据，
可以结构化克隆，用于在两个程序之间比对布局，而不是运行时指令。

`Compiler` 的返回值里含 Instruction / SymbolEntry 等带循环引用的对象，无法
结构化克隆，所以 errors / warnings 在 Worker 内先净化成纯数据。诊断的
severity/stage/code/range/related/hints/fix/sourceLine/caret 都会保留。
*/

import { Compiler } from './mindc.js';
import { MemoryBlock } from './mindcGeneratorBase.js';

/*
必须关：编译期 console.log 的量非常大（见 mindcOptimizer.js 的每轮日志和
[ScopeOp Stage] dump），在 Worker 里每条日志都要跨线程传回主线程。
*/
const noop = () => {};
console.log = noop;
console.debug = noop;
console.info = noop;
console.warn = noop;

/**
 * Copy a source range without dragging along AST nodes.
 * @param {any} range
 * @returns {{start: object, end: object}?}
 */
function sanitizeRange(range) {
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
 * cycles. The worker boundary is the only place that has to do this; the
 * editor then gets plain data it can render directly.
 *
 * @param {any[]} list
 * @returns {object[]}
 */
function sanitizeDiagnostics(list) {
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

self.onmessage = async event => {
	const { id, code, memory } = event.data ?? {};
	try {
		const blocks = Array.isArray(memory)
			? memory.map(block => new MemoryBlock(String(block?.name), Number(block?.size), {
				role: block?.role,
				stableId: block?.stableId
			}))
			: [];

		const compiler = new Compiler(code ?? '', blocks, null);
		const result = await compiler.compile();

		self.postMessage({
			id,
			ok: true,
			success: !!result.success,
			code: result.code ?? '',
			layout: result.layout ?? null,
			fatalError: result.fatalError ?? null,
			errors: sanitizeDiagnostics(result.errors),
			warnings: sanitizeDiagnostics(result.warnings)
		});
	} catch (error) {
		self.postMessage({
			id,
			ok: false,
			success: false,
			code: '',
			fatalError: ((error && error.message) || `${error}`) + '\n' + ((error && error.stack) || ''),
			errors: [],
			warnings: []
		});
	}
};
