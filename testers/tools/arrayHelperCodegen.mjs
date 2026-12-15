/*
 * Unit tests for the flat-slot cell helper code generator.
 *
 * Run from the repository root:
 *
 *     node testers/tools/arrayHelperCodegen.mjs
 *
 * The test assembles each generated helper body into a tiny program, lets the
 * mlog simulator execute it, and checks:
 *   - every variant reads the right slot into __arrret;
 *   - every variant writes only the selected slot;
 *   - dispatch jumps and computed handler addresses resolve correctly even when
 *     the helper is not at line 0;
 *   - instruction counts match the documented code-size formulas;
 *   - invalid helper descriptions are refused.
 */

import assert from "assert/strict";
import { Instruction, InstructionBuilder } from "../../mindcInstruction.js";
import { optimizeMlog } from "../../mindcMlog.js";
import {
	buildCellHelperBody,
	buildFlatSelectCellHelper,
	buildLeafChainCellHelper,
	buildElementChainCellHelper,
	buildSlotTreeCellHelper,
	buildComputedHandlerCellHelper,
	estimateCellHelperSize,
	chooseCellHelperPlan
} from "../../mindcArrayHelperCodegen.js";
import { makeDevice, runProgram } from "./sim.mjs";

let passed = 0;
const failures = [];

function test(name, fn) {
	try {
		fn();
		passed++;
		console.log(`ok   ${name}`);
	} catch (error) {
		failures.push({ name, error });
		console.log(`FAIL ${name}: ${error.message}`);
	}
}

/**
 * Build a full mlog program around one helper body. The helper is deliberately
 * placed after several setup instructions so numeric labels and computed
 * handler addresses have to account for the program offset.
 */
function assembleBody(body, { kind, slot, value = 777, names, dynamicTargets = null }) {
	const setup = [];
	const init = [];
	if (dynamicTargets) {
		// names[] hold the NAME of the target register; the targets hold values.
		names.forEach((nameReg, i) => {
			init.push(InstructionBuilder.set(nameReg, `"${dynamicTargets[i]}"`));
			init.push(InstructionBuilder.set(dynamicTargets[i], String(100 + i)));
		});
	} else {
		names.forEach((name, i) => init.push(InstructionBuilder.set(name, String(100 + i))));
	}
	const prefixCount = 1 + init.length + 1 + (kind === "set" ? 1 : 0);
	const returnIndex = prefixCount + body.size();
	setup.push(InstructionBuilder.set("__stackpos", String(returnIndex)));
	setup.push(...init);
	setup.push(InstructionBuilder.set("__arridx", String(slot)));
	if (kind === "set") setup.push(InstructionBuilder.set("__arrval", String(value)));

	const program = new Instruction();
	for (const instruction of setup) program.concat(instruction);
	program.concat(body);
	if (kind === "get") {
		program.concat(InstructionBuilder.print("__arrret"));
		program.concat(InstructionBuilder.printflush("message1"));
	} else {
		program.concat(InstructionBuilder.stop());
	}
	return program.output().join("\n");
}

function runGenerated(body, options) {
	const code = assembleBody(body, options);
	const result = runProgram(code, {
		links: [makeDevice("@message", "message1")],
		maxSteps: 50_000
	});
	assert.equal(result.trap, null, `generated program trapped: ${result.trap}\n${code}`);
	assert.equal(result.stopped || result.halted, true, `program did not stop\n${code}`);
	return result;
}

function namesFor(count) {
	return Array.from({ length: count }, (_, i) => `slot_${i}`);
}

function checkVariantSemantics(label, options) {
	const { names, width, kind } = options;
	const slots = names.length;
	for (let slot = 0; slot < slots; slot++) {
		const body = buildCellHelperBody({ ...options, kind, names, width });
		if (kind === "get") {
			const result = runGenerated(body, { kind, slot, names });
			const expected = 100 + slot;
			assert.equal(result.output().trim(), String(expected),
				`${label}: get slot ${slot} got ${JSON.stringify(result.output())}`);
		} else {
			const value = 900 + slot;
			const result = runGenerated(body, { kind, slot, names, value });
			for (let i = 0; i < slots; i++) {
				assert.equal(result.regs.get(names[i]), i === slot ? value : 100 + i,
					`${label}: set slot ${slot} left ${names[i]} = ${result.regs.get(names[i])}`);
			}
		}
	}
}

/* ------------------------------------------------------------------ *
 * Semantics: every variant and dispatch style
 * ------------------------------------------------------------------ */

const variantCases = [
	["flat-select", "flat-select", null],
	["leaf linear", "leaf-chains", "linear"],
	["leaf binary", "leaf-chains", "binary"],
	["leaf computed", "leaf-chains", "computed"],
	["element linear", "element-chains", "linear"],
	["element binary", "element-chains", "binary"],
	["element computed", "element-chains", "computed"],
	["slot-tree", "slot-tree", null],
	["computed-handlers", "computed-handlers", null]
];

for (const [label, variant, dispatch] of variantCases) {
	for (const [length, width] of [[2, 2], [2, 3], [3, 2]]) {
		test(`${label}: get/set round-trip N=${length} W=${width}`, () => {
			const names = namesFor(length * width);
			const common = {
				names, width, variant,
				...(dispatch ? { dispatch } : {})
			};
			checkVariantSemantics(`${label} get N=${length} W=${width}`, { ...common, kind: "get" });
			checkVariantSemantics(`${label} set N=${length} W=${width}`, { ...common, kind: "set" });
		});
	}
}

test("width 1 falls back to one chain for chain variants", () => {
	const names = namesFor(5);
	for (const variant of ["flat-select", "leaf-chains", "element-chains"]) {
		for (const kind of ["get", "set"]) {
			const body = buildCellHelperBody({ kind, names, width: 1, variant });
			assert.equal(body.size(), kind === "get" ? 6 : 7,
				`${variant}/${kind}: width 1 should not emit dispatch`);
			checkVariantSemantics(`${variant}/${kind} width 1`, { kind, names, width: 1 });
		}
	}
});

test("single-element arrays skip element dispatch", () => {
	const names = namesFor(4);
	for (const variant of ["element-chains", "flat-select"]) {
		for (const kind of ["get", "set"]) {
			const body = buildCellHelperBody({ kind, names, width: 4, variant });
			assert.equal(body.size(), kind === "get" ? 5 : 6);
			checkVariantSemantics(`${variant}/${kind} N=1`, { kind, names, width: 4 });
		}
	}
});

test("dynamic register names work for get and set", () => {
	const length = 2, width = 2;
	const names = ["n0", "n1", "n2", "n3"];
	const targets = ["t0", "t1", "t2", "t3"];
	for (const variant of ["flat-select", "leaf-chains", "element-chains", "slot-tree", "computed-handlers"]) {
		for (const kind of ["get", "set"]) {
			const options = { kind, names, width, variant, dynamic: true, dispatch: "binary" };
			if (kind === "get") {
				for (let slot = 0; slot < names.length; slot++) {
					const body = buildCellHelperBody(options);
					const result = runGenerated(body, {
						kind, slot, names, dynamicTargets: targets
					});
					assert.equal(result.output().trim(), String(100 + slot),
						`dynamic get ${variant} slot ${slot}`);
				}
			} else {
				for (let slot = 0; slot < names.length; slot++) {
					const body = buildCellHelperBody(options);
					const result = runGenerated(body, {
						kind, slot, names, dynamicTargets: targets, value: 555
					});
					for (let i = 0; i < targets.length; i++) {
						assert.equal(result.regs.get(targets[i]), i === slot ? 555 : 100 + i,
							`dynamic set ${variant} slot ${slot} target ${targets[i]}`);
					}
				}
			}
		}
	}
});

/* ------------------------------------------------------------------ *
 * Shape, code-size formulas and resolved jumps
 * ------------------------------------------------------------------ */

test("instruction counts follow the documented size formulas", () => {
	const N = 3, W = 4, M = N * W;
	const names = namesFor(M);
	const count = (kind, variant, dispatch) =>
		buildCellHelperBody({ kind, names, width: W, variant, ...(dispatch ? { dispatch } : {}) }).size();

	assert.equal(count("get", "flat-select"), M + 1);
	assert.equal(count("set", "flat-select"), M + 2);

	assert.equal(count("get", "leaf-chains", "linear"), M + 2 * W + 1);
	assert.equal(count("set", "leaf-chains", "linear"), M + 3 * W + 1);
	assert.equal(count("get", "leaf-chains", "binary"), M + 2 * W);
	assert.equal(count("set", "leaf-chains", "binary"), M + 3 * W);
	assert.equal(count("get", "leaf-chains", "computed"), M + W + 4);
	assert.equal(count("set", "leaf-chains", "computed"), M + 2 * W + 4);

	assert.equal(count("get", "element-chains", "linear"), M + 2 * N);
	assert.equal(count("set", "element-chains", "linear"), M + 3 * N);
	assert.equal(count("get", "element-chains", "binary"), M + 2 * N - 1);
	assert.equal(count("set", "element-chains", "binary"), M + 3 * N - 1);
	assert.equal(count("get", "element-chains", "computed"), M + N + 4);
	assert.equal(count("set", "element-chains", "computed"), M + 2 * N + 4);

	assert.equal(count("get", "slot-tree"), 3 * M - 1);
	assert.equal(count("set", "slot-tree"), 4 * M - 1);

	assert.equal(count("get", "computed-handlers"), 2 * M + 3);
	assert.equal(count("set", "computed-handlers"), 3 * M + 3);
});

test("power-of-two widths use bitwise and instead of mod", () => {
	const names = namesFor(8);
	const body = buildCellHelperBody({
		kind: "get", names, width: 4, variant: "leaf-chains", dispatch: "binary"
	});
	const lines = body.output();
	assert.ok(lines.includes("op and __arrleaf __arridx 3"), lines.join("\n"));
	assert.ok(!lines.some(line => line.includes("op mod ")), lines.join("\n"));
});

test("non-power-of-two widths use mod", () => {
	const names = namesFor(6);
	const body = buildCellHelperBody({
		kind: "get", names, width: 3, variant: "leaf-chains", dispatch: "binary"
	});
	const lines = body.output();
	assert.ok(lines.includes("op mod __arrleaf __arridx 3"), lines.join("\n"));
});

test("all jump placeholders resolve to numeric targets", () => {
	const names = namesFor(12);
	for (const [variant, dispatch] of [
		["leaf-chains", "linear"],
		["leaf-chains", "binary"],
		["element-chains", "linear"],
		["element-chains", "binary"],
		["slot-tree", null]
	]) {
		const body = buildCellHelperBody({
			kind: "get", names, width: 4, variant, ...(dispatch ? { dispatch } : {})
		});
		const lines = body.output();
		assert.ok(!lines.some(line => line.includes("{")),
			`${variant}/${dispatch} left an unresolved placeholder:\n${lines.join("\n")}`);
		assert.ok(lines.filter(line => line.startsWith("jump ")).every(line =>
			/^jump \d+ /.test(line)),
			`${variant}/${dispatch} produced a non-numeric jump`);
	}
});

test("computed dispatch embeds the first handler address as a literal", () => {
	const names = namesFor(8);
	for (const variant of ["leaf-chains", "element-chains", "computed-handlers"]) {
		const body = buildCellHelperBody({
			kind: "get", names, width: 4, variant,
			...(variant === "computed-handlers" ? {} : { dispatch: "computed" })
		});
		const lines = body.output();
		const addLine = lines.find(line => line.startsWith("op add __arrtarget __arrtarget "));
		assert.ok(addLine, `${variant}: missing base-address add`);
		assert.match(addLine, /^op add __arrtarget __arrtarget \d+$/);
	}
});

/* ------------------------------------------------------------------ *
 * Validation and convenience wrappers
 * ------------------------------------------------------------------ */

test("invalid helper descriptions are refused", () => {
	const names = namesFor(4);
	assert.throws(() => buildCellHelperBody({ kind: "nope", names, width: 2 }), RangeError);
	assert.throws(() => buildCellHelperBody({ kind: "get", names: [], width: 2 }), RangeError);
	assert.throws(() => buildCellHelperBody({ kind: "get", names, width: 0 }), RangeError);
	assert.throws(() => buildCellHelperBody({ kind: "get", names, width: 3 }), RangeError);
	assert.throws(() => buildCellHelperBody({
		kind: "get", names, width: 2, variant: "unknown"
	}), RangeError);
	assert.throws(() => buildCellHelperBody({
		kind: "get", names, width: 2, variant: "leaf-chains", dispatch: "unknown"
	}), RangeError);
});

test("convenience wrappers select their named variants", () => {
	const names = namesFor(8);
	const options = { kind: "get", names, width: 4 };
	assert.deepEqual(buildFlatSelectCellHelper(options).output(),
		buildCellHelperBody({ ...options, variant: "flat-select" }).output());
	assert.deepEqual(buildLeafChainCellHelper(options).output(),
		buildCellHelperBody({ ...options, variant: "leaf-chains" }).output());
	assert.deepEqual(buildElementChainCellHelper(options).output(),
		buildCellHelperBody({ ...options, variant: "element-chains" }).output());
	assert.deepEqual(buildSlotTreeCellHelper(options).output(),
		buildCellHelperBody({ ...options, variant: "slot-tree" }).output());
	assert.deepEqual(buildComputedHandlerCellHelper(options).output(),
		buildCellHelperBody({ ...options, variant: "computed-handlers" }).output());
});

/* ------------------------------------------------------------------ *
 * mlog post-pass protection
 * ------------------------------------------------------------------ */

test("generated helper bodies carry the mlogProtected marker", () => {
	const names = namesFor(6);
	for (const variant of ["flat-select", "leaf-chains", "element-chains", "slot-tree", "computed-handlers"]) {
		for (const kind of ["get", "set"]) {
			const body = buildCellHelperBody({
				kind, names, width: 3, variant, ...(variant.endsWith("chains") ? { dispatch: "binary" } : {})
			});
			assert.equal(body.getAttribute("mlogProtected"), true,
				`${variant}/${kind} is not marked mlogProtected`);
		}
	}
});

test("mindcMlog keeps protected instructions intact while optimizing outside", () => {
	const protectedBlock = new Instruction();
	protectedBlock.concat(InstructionBuilder.set("__keep_prot", 3));
	protectedBlock.concat(InstructionBuilder.op("floor", "__keep_prot", "__keep_prot", "__keep_prot"));
	protectedBlock.concat(InstructionBuilder.set("__keep_prot_dead", 9));
	protectedBlock.setAttribute("mlogProtected", true);

	const program = new Instruction();
	program.concat(InstructionBuilder.set("__drop_outside", 7));
	program.concat(new Instruction([protectedBlock]));
	program.concat(InstructionBuilder.set("live_var", 5));

	const lines = optimizeMlog(program).output();
	assert.ok(!lines.includes("set __drop_outside 7"),
		"unprotected dead temporary should still be removed");
	assert.ok(lines.includes("set __keep_prot 3"),
		"protected write must not be removed");
	assert.ok(lines.includes("op floor __keep_prot __keep_prot __keep_prot"),
		"protected foldable op must not be rewritten or removed");
	assert.ok(lines.includes("set __keep_prot_dead 9"),
		"protected dead temporary must not be removed");
});

test("mindcMlog remaps a computed handler base around protected helper bodies", () => {
	const names = namesFor(4);
	const options = { kind: "get", names, width: 2, variant: "computed-handlers" };
	/*
	`output()` mutates referrer placeholders into final literals, so use one
	helper to record the expected relative layout and a fresh helper for the
	program that still has live referrers.
	*/
	const original = buildCellHelperBody(options).output();
	const body = buildCellHelperBody(options);
	const baseLineIndex = original.findIndex(line =>
		/^op add __arrtarget __arrtarget \d+$/.test(line));
	const handlerLine = `set __arrret ${names[0]}`;
	assert.ok(baseLineIndex >= 0, "helper should contain a computed base add");

	const program = new Instruction();
	program.concat(InstructionBuilder.set("__drop_before", 1));
	program.concat(InstructionBuilder.set("live_before", 5));
	program.concat(new Instruction([body]));
	program.concat(InstructionBuilder.set("live_after", 6));

	const lines = optimizeMlog(program).output();
	assert.ok(!lines.some(line => line.includes("__drop_before")),
		"unprotected dead instruction before the helper should be removed");
	const helperStart = lines.findIndex(line => line.startsWith("op mul __arrtarget __arridx"));
	assert.ok(helperStart > 0, "helper body should have moved after live_before");
	const protectedLines = lines.slice(helperStart, helperStart + original.length);
	for (let i = 0; i < original.length; i++) {
		if (i === baseLineIndex) continue;
		assert.equal(protectedLines[i], original[i],
			`protected helper line ${i} changed`);
	}
	const base = Number(protectedLines[baseLineIndex].split(" ").pop());
	const finalHandlerIndex = lines.indexOf(handlerLine, helperStart);
	assert.ok(finalHandlerIndex >= 0, "handler entry missing from final output");
	assert.equal(base, finalHandlerIndex,
		"computed handler base should be remapped to the final line");
});

test("estimates match actual helper body sizes, including dynamic names", () => {
	const cases = [
		["flat-select", null],
		["leaf-chains", "linear"],
		["leaf-chains", "binary"],
		["leaf-chains", "computed"],
		["element-chains", "linear"],
		["element-chains", "binary"],
		["element-chains", "computed"],
		["slot-tree", null],
		["computed-handlers", null]
	];
	for (const [kind, offset] of [["get", 0], ["set", 1]]) {
		for (const dynamic of [false, true]) {
			for (const [variant, dispatch] of cases) {
				for (const [length, width] of [[1, 1], [2, 3], [3, 4]]) {
					if (variant === "slot-tree" && length * width > 8) continue;
					const names = namesFor(length * width);
					const actual = buildCellHelperBody({
						kind, names, width, variant,
						...(dispatch ? { dispatch } : {}),
						dynamic
					}).size();
					const estimated = estimateCellHelperSize({
						kind, length, width, variant,
						...(dispatch ? { dispatch } : {}),
						dynamic
					});
					assert.equal(estimated, actual,
						`${kind}/${dynamic}/${variant}/${dispatch}/${length}x${width}`);
				}
			}
		}
	}
});

test("plan chooser keeps small and width-1 cases on flat-select", () => {
	assert.equal(chooseCellHelperPlan({ kind: "get", length: 5, width: 1 }).variant, "flat-select");
	assert.equal(chooseCellHelperPlan({ kind: "get", length: 2, width: 3 }).variant, "flat-select");
	assert.equal(chooseCellHelperPlan({ kind: "set", length: 8, width: 2, objective: "size" }).variant, "flat-select");
	for (const objective of ["size", "balanced", "speed"]) {
		const plan = chooseCellHelperPlan({ kind: "get", length: 8, width: 4, objective });
		assert.equal(plan.estimate, estimateCellHelperSize({
			kind: "get", length: 8, width: 4, variant: plan.variant,
			dispatch: plan.dispatch
		}));
	}
	const tight = chooseCellHelperPlan({
		kind: "get", length: 8, width: 4, objective: "speed", instructionBudget: 1
	});
	assert.equal(tight.variant, "flat-select", "budget too small should fall back to shortest body");
	const balanced = chooseCellHelperPlan({ kind: "get", length: 8, width: 4, objective: "balanced" });
	assert.notEqual(balanced.variant, "flat-select", "large arrays should benefit from a chain plan");
});

test("protected helper bodies stay intact through repeated optimizeMlog passes", () => {
	const names = namesFor(4);
	const options = { kind: "get", names, width: 2, variant: "computed-handlers" };
	const original = buildCellHelperBody(options).output();
	const program = new Instruction();
	program.concat(InstructionBuilder.set("__drop_before", 1));
	program.concat(new Instruction([buildCellHelperBody(options)]));
	const first = optimizeMlog(program);
	const second = optimizeMlog(first);
	const lines = second.output();
	const helperStart = lines.findIndex(line => line.startsWith("op mul __arrtarget __arridx"));
	assert.ok(helperStart >= 0);
	for (let i = 0; i < original.length; i++) {
		const line = lines[helperStart + i];
		if (/^op add __arrtarget __arrtarget \d+$/.test(original[i])) {
			assert.ok(/^op add __arrtarget __arrtarget \d+$/.test(line),
				`computed base changed on pass 2: ${line}`);
		} else {
			assert.equal(line, original[i], `protected line ${i} changed on pass 2`);
		}
	}
});

if (failures.length > 0) {
	console.log(`\n${failures.length} test(s) failed, ${passed} passed`);
	for (const { name, error } of failures) {
		console.log(`\n--- ${name} ---\n${error.stack ?? error.message}`);
	}
	process.exitCode = 1;
} else {
	console.log(`\n${passed} array helper codegen tests passed`);
}
