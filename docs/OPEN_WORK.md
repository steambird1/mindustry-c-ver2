# Open work

What is still undone, measured rather than estimated, with a suggested
implementation where one is obvious.

This is a companion to [`PLAN_array_layout.md`](PLAN_array_layout.md), which records
what the array-layout phases did and why. That document is a design record for one
piece of work; this one is the outstanding list, and it is not limited to array layout.
Where the two overlap, this one is the one to trust for status �?auditing it turned up
three claims in the plan that did not survive checking, all corrected in place and
marked below.

Everything here was measured against `94f5737`, re-checked at `f391690`, and the status
rows below were refreshed at `e79416a` �?every suite was re-run then, and the defects in
§3.3–�?.6 were each re-measured against `2dc683e` (before this work's phases) to confirm
none of them was caused by a phase. Line numbers drift; symbol names do not, so each item
cites both and the symbol is the thing to grep for.

Reproduce the baselines from `testers/unit_tests`:

| runner | result |
|---|---|
| `node ../tools/check.mjs` | 390 passed, 0 failed (315 shape assertions, 1752 pragma-invariance runs) |
| `node ../tools/negative.mjs` | 202 passed, 0 failed |
| `node ../tools/nomem.mjs` | 18 passed, 0 failed |
| `node ../tools/loadorder.mjs` | 15 passed, 0 failed, 2 exempt |
| `node ../tools/layout.mjs` | 8 passed, 0 failed |
| `node ../tools/runall.mjs` | 268/276 — the 8 misses are reported as known gaps, not failures |

The two invariants any new work has to keep:

- **No pragma may change program output.** Every `check/` case is re-run under each
  `optimize(...)` variant; none opts out.
- **Never record the same fact twice.** A test that asserts what another test already
  asserts is a test that will keep passing after the thing it guards is deleted.

## Where everything stands

One line per item, so this file can be read a piece at a time. The reasoning is where the
last column says, and the order of work is the order of the rows: **§1, §2 and §3 are
closed** — their work rows read done or struck, and §1.5 records what the closure left
open. What remains is the known gaps recorded in §6 and `testers/INFO.md`.

| item | state | detail |
|---|---|---|
| 3a �?decide `chosenArrayStyle` at semantic time | **done** �?`07636d0`; a split, not a hoist | §1.1 |
| 3b �?`arrayImplementationOf` reads the decision | **done** �?`2dc683e` + `8e54302` | §1.2 |
| 3c �?delete the six dead `'remote'` / `'names'` reads | **done** �?`2dc683e` | §1.3 |
| 3d �?`isRequireMem()` consults the canonical style | **struck �?do not implement** | §1.4 |
| the `null === null` comparison the payoff left open | **done** �?`2dbb911`; a named layout answers its own name | §1.5 |
| Phase 7: `MESSAGE:` on the 28 negative cases | **done** �?`1584cf3` | §2.1 |
| typedef'd data pointer, second half | **done** �?`245c163`, `check/t160` | §2.2 |
| remote-`&x` difference regression | **done** �?`245c163`, `check/t161` | §2.3 |
| out-of-bounds subscript | **done** — `8d8fb43`; a constant index is refused where the length is known at compile time | §7.4 |
| a case for the zero-candidate overload refusal | **done** �?`1584cf3` | §2.5 |
| `'x'` loses its text (§3.1) | **done** �?`0784da0`, `check/t162`; int↔char works now (§7.18) | §7.1, §3.1 |
| `for (int i = 0; �?` (§3.2) | **done** �?`189f546`, `check/t163`; every clause may be empty, the init declaration is scoped to the loop | §7.2, §3.2 |
| both `stackcheck` overflow paths trap (§3.3) | **done** �?`9cbaf8c`; both overflow paths stop cleanly, so1/so2/so3 all clean | §3.3 |
| &global_array[i] / &global_struct.field (§3.4) | **done** — mindcGenerator.js pair init + static struct-store at boot | §3.4 |
| `compiler.arrayOptimize` reads a flag nobody sets (§3.5) | **done** �?`c9dd030`; the two dead reads are deleted, the flag is not wired | §3.5 |
| same-layout array assignment does not copy (§3.6) | **done** �?`e74df68`; same-layout pairs copy, an encoded target is refused | §3.6 |
| assigning an open-dimension array parameter (§3.7) | **done** — `613cafa`; refused at semantic time, element writes stay supported | §7.5, §3.7 |
| sized array parameter receiving a bound handle (§3.8) | **done** — `f970d51`; the call-site note follows the argument's packed handle | §7.6, §3.8 |
| element writes through an array alias (§3.9) | **done** — `e13d454`; the optimizer follows `arrayAliasOf`, encoded/const targets are refused cleanly | §7.7, §3.9 |
| `break` / `continue` outside a loop (§3.10) | **done** — `d34951c`; semantic context counters | §7.8, §3.10 |
| `do ... while` (§3.11) | **done** — `4f44071`; parser/semantic/generator + deterministic optimization | §7.9, §3.11 |
| `switch ... case` (§3.12) | **done** — `eaa54f6`; fallthrough + comparison dispatch, break/continue contexts | §7.10, §3.12 |
| constant switch folding (§7.11) | **done** — `e7a89be`; a constant discriminant is replaced by the taken path | §7.11 |
| switch-aware loop simulation (§7.12) | **done** — `bb6bcd3`; a `switch (i)` selects its taken case per simulation round | §7.12 |
| encoded switch jump table (§7.13) | **done** — `f84b829`; case addresses live in base-57 strings, one `read` per plane | §7.13 |
| switch table pragma (§7.14) | **done** — `304611d`; force, disable or bound the encoded table | §7.14 |
| for-init loop scopes and switch side effects (§7.15) | **done** — `6c0c2a4`; per-scope seeding and switch-aware side effects | §7.15 |
| shift operators (§7.16) | **done** — `37dca8e`; `<<`/`>>` precedence and `<<=`/`>>=` tokenization | §7.16 |
| run-local static / cross-run persistent (§7.17) | **done** — `b4ecba9`; explicit lifetimes, zeroing, inlining veto, multi-run tests | §7.17 |
| `char` numeric / `string_t` / `char*` / `string_view` (§7.18) | **done**; v150 gates, message `@bufferSize`, literal materialisation | §7.18 |
| A3 integral builtins skip redundant `floor` (§7.19) | **done**; `abs`/`min`/`max` over ints return `IntRet`, test t196 | §7.19 |
| conditional evaluation order + `stdbool.h` (§7.20) | **done**; short-circuit/`?:` side effects, tests t197/t198 | §7.20 |
| `enum` + `typedef struct` (§7.21) | **done**; constants, typedef members, tests t199/t200 | §7.21 |
| `printf` / `assert` / `__FILE__` / `__LINE__` (§7.22) | **done**; builtins, tests t201–t203 | §7.22 |
| union layout: multi-member unions in memory (§7.23) | **done**; offset 0, max size, nested members, test t204 | §7.23 |
| unsigned/signed bitfields, register + memory (§7.24) | **done**; 52-bit cells, mask/shift, tests t205–t207 | §7.24 |
| prototypes, forward declarations, block scope (§7.25) | **done**; signature merge, incomplete types completed in place, local types/prototypes, tests t208–t212 | §7.25 |
| enum types in struct/union members and function parameters (§7.26) | **done**; source-ordered enum collection, inline member enums, test t213 | §7.26 |
| low-version `printf` / stdio and no-memory byname (§7.27) | **done**; multi-`print` below v150, no-memory pass fix, tests t214/t215 | §7.27 |
| nominal pointers / removal of volatile output casts (§7.28) | **done**; `&x` for `ulocate`/`ucontrol`, extension `nominalPointers`, tests t216/t217 | §7.28 |
| runtime `printf` width/precision (§7.29) | **done**; inline int width, `__printf_int/float/string`, tests t218–t221 | §7.29 |
| C99 headers + static assert/__func__/restrict (§7.30) | **done**; compatibility headers, NDEBUG, declaration touches, tests t222–t224 | §7.30 |
| designated initializers + macro #/##/__VA_ARGS__ (§7.31) | **done**; designator normalization, macro operator expansion, tests t225/t226 | §7.31 |
| standard compound literals (§7.32) | **done**; scalar/aggregate/array forms, hidden objects, postfix access and address-of, test t227 | §7.32 |
| extern array representation + compound array initializers (§7.33) | **done**; actual-layout exports, alias roots, handle warnings/refusals, array-initializer normalization, tests t228–t231 | §7.33 |
| multidimensional local arrays + flat handles (§7.34) | **done**; flat row-major layout, nested-subscript lowering, embedded/encoded multidim, 1D span handles, 16-bit handle length, tests t232/t233/n12 | §7.34 |
| multidimensional remote arrays (§7.35) | **done**; shaped/flat remote views, flat owner exports, remote lenof, tests t234/t235 | §7.35 |
| complex-element arrays are memory-backed (§7.36) | **done**; embedded/lookup/encoded reject multi-cell elements, automatic traditional layout, tests t236 + negatives | §7.36 |
| byname pointer arrays (§7.37) | **done**; name pointers in register arrays, dynamic access, handles, tests t237 | §7.37 |
| flat registry-struct register arrays (§7.38) | **done**; coordinate/struct members, constants and nested structs, tests t238/t239 + negatives | §7.38 |
| dynamic multi-register struct subscripts (§7.39) | **done**; per-leaf select reads, selected-name writes, whole-element copy, test t240 | §7.39 |
| complex struct member initializers (§7.40) | **done**; enum/nested-enum register arrays, memory-layout coverage for array/union/pointer/byname/bitfield members, tests t241/t242 + negative | §7.40 |
| bitfield and byname struct members in register arrays (§7.41) | **done**; packed `__bitsN` leaves, name-pointer leaves, constant/dynamic access, tests t243/t244/n14 | §7.41 |
| struct assignment through memory references (§7.42) | **done**; content copy for `arr[i] = value`, reverse reads, dereferenced pointer targets, recursion guard, test t245 | §7.42 |
| remote register struct arrays (§7.43) | **done**; per-leaf remote names, dynamic selection, nested/bitfield/byname members, whole-element copy, export recursion, tests t246/t247 + negative | §7.43 |
| `#pragma checkRemote` / byname device checks (§7.44) | **done**; default `strictEqual` device check, handler/disable pragma, tests t248–t250 | §7.44 |
| persistent register-struct array zeroing (§7.45) | **done**; zero storage leaves directly instead of `copyStruct` from literal `0`, test t251 | §7.45 |
| packed lookup structs + lookup handles (§7.46) | **done**; one-register packed structs use lookup, multi-register falls back to divided, lookup handles use lookup+sensor+read/write, tests t252–t254/n15/n16 + negative | §7.46 |
| packed 4/8/16-bit header (§7.47) | **done**; `packed.h` cell accessors and declaration macros, tests t255/t256 | §7.47 |
| remote array binding validation (§7.48) | **done**; reject `remote` arrays initialized by local `array(...)`, document `remote(dev, name, layout)`; tests t257/t258 + negatives | §7.48 |
| structured diagnostics (§7.49) | **done**; stage/code/range/related/hints, human token names, parser placeholders, dedupe/sort, `runsim.diagnostics`, negative CODE/LINE checks, test `parser_error_structured.c` | §7.49 |
| automatic array cost model (§7.50) | **done**; `#pragma optimize(array)` compares setup, constant/dynamic access and memory costs, `array()` still wins, test t259 | §7.50 |
| product-level peepholes (§7.51) | **done**; `mindcMlog.js` runs before line numbering, folds encoded corrections and removes dead internal temporaries, test t260 | §7.51 |
| arithmetic-progression const arrays (§7.52) | **done**; auto-selected encoded arrays become `base + i * step`, explicit `array("encoded")` still uses a table, test t262 | §7.52 |
| quadratic / packed const arrays (§7.53) | **done**; degree-2 polynomials and ≤53-bit packed integers, test t264 | §7.53 |
| integral facts remove redundant `floor` (§7.54) | **done**; generator lattice plus mlog fallback, test t265 | §7.54 |
| pointer building alias (§7.55) | **done**; non-escaping single-block arrays keep the building in `_block` and read/write directly, test t266 | §7.55 |
| shared pointer stable ids (§7.56) | **done**; `shared` address space, program-level stable ids, stable-id pointer slots, shared struct members, and reusable mapping helpers, tests t268/t277/t278/t290 | §7.56 |
| shared chain + two-processor handoff (§7.56) | **done**; stable neighbour registers, peer round-trip test t269, metadata test t270 | §7.56 |
| qualifier/type matrix (§7.57) | **done**; shared scalar/array decay, aggregate pointer members, and aggregate array elements keep their fixed-storage building, including dynamic indices | §7.57 |
| shared layout manifest / ABI (§7.57.3) | **done**; `Compiler.compile().layout`, stable-id/order/size hash, `#pragma shared_layout`, `#pragma checkShared`, `testers/tools/layout.mjs`, tests t356/t357 and l01–l08 | §7.57.3 |
| shared `memcpy` / handles / `auto` (§7.57.4–§7.57.7) | **done**; mixed address-space copy helpers, shared handle walker, recursive `auto`; tests t358–t364 | §7.57.4–§7.57.7 |
| struct deref copy, pointer members, const (§7.68) | **done**; `*q = *p`, `(*p).m`, pointer-member init/assignment, const pointee conversions and members; tests t366–t368 + negatives | §7.68 |
| unified byname name packets (§7.58) | **partial**; register structs (flat or nested, including device/string_t), ordinary/shared pointer members and `byname` pointer members use name packets, arrays still rejected | §7.58 |
| C99 VLA (§7.59) | **partial**; parameter and recursive function-scope VLAs, `[*]` prototype parameters, function-scope VLA typedefs, multidimensional runtime strides, runtime stack allocation, runtime `sizeof`/`lenof`; block/loop VLAs and inner `[*]` remain out of scope | §7.59 |
| slice views (§7.60) | **done**; `g[i]` for memory, embedded and encoded, `slice(x,start[,end])` intrinsic, handle reslicing, direct subscripts, read-only propagation; `&a[i]`/`a+i` remain memory-only; tests t298/t299 and t327–t329 + negatives | §7.60, §7.66 |
| open-dimension array struct members (§7.3) | **done**; `struct S { int data[]; }` is a 1-cell handle in both register and memory structs, bound by `q.data = arr;`; `q.data[i]`, `lenof(q.data)`, open-dimension parameter passing, conditional binding and multidim flattening work; multi-cell elements (structs/unions, inner rows, block/position pointers) are reached by address, so `q.s[i]` supports members, whole-element copy and pointer elements; a pointer member (`tmpS *s`) no longer folds constant subscripts into the enclosing struct, including `o.p->arr[i]`; `slice(q.data,…)`, `int b[] = q.data;`, `veccpy`/`vecalias` sources from `q.data` work (t401); `&q.data`/`vecalias(&q.data,…)` as destination/initializer lists/union/remote/shared/const/`auto` are refused; tests t381/t382, t385–t389, t401 + negatives | §7.3 |
| flat-slot cell helpers + struct/lookup slices | **done**; `mindcArrayHelperCodegen.js` builds protected width-1 cell helpers (`flat-select`, leaf/element chains, slot tree, computed handlers); `ensureArrayHandle` selects a plan per array/direction and uses self-returning protected bodies; flat register structs and memory flat structs use slot=`element*width+leaf` with lazy leaf refs, lookup tables are slice roots (including multidim rows), and large direct divided struct accesses switch to the flat helper by cost model; fixed member arrays (`s.a`, `o.grid[1]`, `p->a`) and handle members (`q.data`) are bindable/sliceable runtime handles; tests t393–t404, `testers/tools/arrayHelperCodegen.mjs` and negative diagnostics | §7.69 |
| `m = remote(@this, r)` (§6) | **done** �?`be3aeb8`, `negative/remote_as_value_refused.c`; `remote()` is a binding form and is refused as a value | §7.3, §6 |
| §4 harness debt | **closed** — `2dc683e` fixed the roots; §4.4's note was stale | §4 |

---

## 1. Phase 3 �?the canonical array decision

**All four are disposed of.** The plan recorded 3b as done early; that was wrong when
written, and §1.2 below says what it had actually achieved then and what closed it. What
landed: 3a as a split, not a hoist (`07636d0`); 3b in two steps (`2dc683e`, `8e54302`);
3c (`2dc683e`); 3d struck (§1.4). The sections below keep the measurements that shaped
each decision �?they are why the implementations look the way they do �?and each now ends
with what was done about it. One promise from §1.1's verification did not land, and it is
written down as §1.5.

### 1.1 3a cannot be done as written: the inputs do not exist yet

> Decide `chosenArrayStyle` in semantic analysis, not in the generator.

The premise is that `arrayStyleFor` (`mindcGenerator.js:3752`–`3815`) is a pure function
of facts semantic analysis already has, and can simply be hoisted. It cannot. Three of
its nine inputs are **generation-time** quantities that do not exist while semantic
analysis runs:

| input | needs | available at semantic time? |
|---|---|---|
| `length`, `size`, `isConst`, `values` | the symbol | yes |
| `requested` | `requestedArrayImplementation` | yes |
| `targetVersion` | config | yes |
| `availableMemory` | `remainingMemory()` (`mindcGenerator.js:3634`) and `symbol.memoryAllocationFailed`, set at `mindcGenerator.js:719` and `:743` | **no** �?it depends on how much memory earlier symbols already took |
| `instructionBudget` | `instructionBudget()` (`mindcGenerator.js:3648`) �?a running "instructions still available" counter | **no** |
| `lookupNames`, `lookupUnavailable` | `lookupNamesOf()` (`:3659`), `lookupUnavailable` (`:3700`, driven by `contentTable.hasOverrides`, which `mindc.js:516` only sets once the content table is built) | **no** |

So the honest shape of 3a is not a hoist. It is a **split**: decide everything that is
knowable during semantic analysis, and let the generator only *narrow* the result.

Suggested implementation:

1. Add a semantic-time `arrayStyleFor(symbol)` that handles `arrayParamRep`, `isRemote`,
   `forcedTraditionalReason` and `requestedArrayImplementation`, and calls
   `selectArrayImplementation` with the three resource inputs left `undefined`.
2. Give `selectArrayImplementation` (`mindcInfrastructure.js:3713`) a second entry point,
   `narrowArrayImplementation(style, { availableMemory, instructionBudget, lookupNames })`,
   that may only move a decision *towards* `traditional` �?never away from it. That
   direction is the safe one: memory running out can force an array out of registers,
   but registers cannot be conjured back after the fact.
3. The generator's `arrayStyleFor` becomes `narrowArrayImplementation` plus a memo read.
4. `symbol.chosenArrayStyle` becomes a semantic-time fact, which is what 3b and 3d both
   need.

**Verify it by** the thing that makes the split worth doing: `refuseIncompatibleArrayAssignment`
(`mindcSemantic.js:4253`) currently compares two independently-derived answers, so it can
compare `null === null` and admit a program it should refuse. After the split both sides
read the same fact, and that hole closes. `null === null` becoming a real "undecided"
state is the other half of the payoff, and it only works because the generator can no
longer be the only place that knows.

**Done in `07636d0`** �?as the split, not the hoist: semantic time settles exactly the
four classes that exist at semantic time (parameter representation, `isRemote`, volatile,
a non-lookup `array()` request) in a new `finalizeArrayStyles()` pass, and the generator
keeps everything whose inputs are its own (memory budget, initial values, `lookup`
categories, recursion). What the final design rejected about the suggested implementation
above �?semantic-time `selectArrayImplementation` and the `narrowArrayImplementation`
half �?and the measurements behind that rejection are in the plan's Phase 3 section.
The verification's first half landed: after `8e54302`, `arrayImplementationOf` and
`arrayStyleFor` read each other and cannot disagree. The second half �?`null === null`
becoming a real, distinct state �?did **not** land, and §1.5 writes down what is
actually reachable.

### 1.2 3b �?`arrayImplementationOf` still re-derives

> `arrayImplementationOf` stops re-deriving; `'register'` is retired.

`arrayImplementationOf` exists, at `mindcSemantic.js:6242`, with five call sites
(`:4253`, `:4254`, `:4353`, `:4402`, `:4449`). Measured against the item's own wording:

- it reads `arrayParamRep` �?**yes**;
- it reads `chosenArrayStyle` �?**no**. That field is generator-local: written only at
  `mindcGenerator.js:3772`, `:3778`, `:3812`, read only at `:3764`. Nothing in semantic
  analysis consults it, so there is nothing for this function to read even if it wanted to;
- it says so explicitly when undecided �?**partly**. It returns `null` for the
  `optimize(array)` case (`:6258`), which Phase 6 added;
- it stops guessing `'memory'` �?**no**. It still falls through to `return 'memory'`
  (`:6259`);
- `'register'` is retired �?**no**. It is still returned at `:6257`, and nothing consumes
  it: all five call sites compare against `'remote'` or `'handle'`. It is a dead return
  value.

So 3b is advanced, not met. Two independent pieces of work, and the second is
independent of 3a:

- **Now, no dependencies:** delete the `'register'` return. Nothing reads it, so this is a
  two-line change plus a check that all five call sites still behave.
- **After 3a:** make it a reader of `chosenArrayStyle` and delete the `arrayParamRep` and
  `requestedArrayImplementation` re-derivation. This is the part that needs the decision
  to exist at semantic time.

**Verify it by** the fact only one of the two derivations can be right: after 3b, a
`remote` array must report the same implementation from `arrayImplementationOf` as from
the generator's `arrayStyleFor`. Today they are two functions that can disagree, and
`refuseIncompatibleArrayAssignment` is where that would show.

**Done in two steps.** `2dc683e` deleted the `'register'` return �?the first bullet
above �?and no call site noticed, as the measurement predicted. `8e54302` did the second
bullet: `arrayImplementationOf` now asks `arrayStyleFor` and maps the style's reason onto
the words its five call sites know, so the two derivations cannot disagree �?the
verification above, landed. Two answers moved as a result of reading the canonical
decision: an alias of a remote array now answers `'remote'` (the function follows the
alias now), and a volatile array reaches `'memory'` through its style instead of by
falling through to the default �?the same answer as before, now stated by the decision
rather than by accident (the branch meant to answer "undecided" under
`#pragma optimize(array)` is dead, §3.5). All five suites stayed green at `8e54302`.
What remains of this item's promise is §1.5.

### 1.3 3c �?the dead reads, and this one is safe to delete

> Delete the dead `'remote'` / `'names'` reads.

Verified, and it is the cleanest item on this list. `arrayParamRep` is written in exactly
ten places �?`mindcSemantic.js:2094`, `:5562`, `:6034`, `:6454`, `:6477`, `:6482`, `:6489`,
`:6496`, and `mindcOptimizer.js:7429` �?and every one of them writes `'handle'`,
`'traditional'`, or `null`. **Nothing writes `'remote'` or `'names'`.** So the six reads
are dead:

`mindcGenerator.js:1540`, `:1541`, `:3752`, `:3753`, `:3837`, `:3838`

Suggested implementation, and the trap in it. The six sites come in **two** shapes, and
conflating them is how this gets half-done.

**Four of them** �?`:3752`–`:3753` and `:3837`–`:3838` �?are the standalone form, and dropping
their dead disjuncts is mechanical:

```js
if (symbol?.arrayParamRep === 'handle' || symbol?.arrayParamRep === 'remote'
    || symbol?.arrayParamRep === 'names') {
```

becomes

```js
if (symbol?.arrayParamRep === 'handle') {
```

**Keep `=== 'handle'`.** It is not dead, and at `:3752`–`:3753` it gates a real decision
inside `arrayStyleFor` �?the mapping onto `{ type: 'embedded', implement: 'divided' }`
with `reason: 'array parameter'` at `:3754`, which is what makes a handle-parameter array
behave as embedded rather than as memory.

**The other two**, `:1540`–`:1541`, are a different shape: the variable is `sym`, not
`symbol`, and the disjuncts sit inside a larger guard, so they cannot collapse the same way.
They are in the parameter-copy loop of `visitFunctionDeclaration` (`mindcGenerator.js:1513`),
whose `// Copy the parameters` step ends at `:1546`, and the condition is the whole `if`:

```js
if (sym.myType?.()?.kind === 'array'
    && (sym.arrayParamRep === 'handle' || sym.arrayParamRep === 'remote'
    || sym.arrayParamRep === 'names')) {
```

becomes

```js
if (sym.myType?.()?.kind === 'array' && sym.arrayParamRep === 'handle') {
```

That one deserves a second look while editing it, because the dead disjuncts sit directly
under the comment that explains the branch, and a careless deletion takes the reasoning
with them. The comment's point: a handle-parameter arrives as ONE packed register, so
copying `_block` / `_pos` �?which `writeSymbol` would do �?leaves them undefined, and the
first access then jumps through a register that is still 0, for an endless loop. Keeping
the comment is the point; the disjuncts were never what it warns about.

**Verify it by** the suite staying green. This is a pure deletion with no behaviour change
available to observe, so the tests are the only evidence there is �?which is also why it
is worth doing now, while the code is fresh, rather than as part of a larger change where
a regression would be hard to attribute.

**Done in `2dc683e`.** All six reads are gone �?both shapes, the `sym` guard collapsed to
`kind === 'array' && arrayParamRep === 'handle'` with the comment above it kept �?the
`'handle'` disjuncts stayed, and the suites were green at that commit.

### 1.4 3d �?drop it; it is answering a different question

> `isRequireMem()` consults the canonical style, so a handled array is not given memory
> of its own. This deletes the dead 4-cell block that every `remote` array currently
> allocates (`set __step 4`, `x_block`/`x_pos`) and never uses.

All three claims in that are wrong, and the item should be struck rather than
implemented.

**A `remote` array allocates no block.** Compiled output for six remote shapes �?`remote
int[4]`, `remote int[3][4]`, `remote Pair p[3]`, `remote Node n[2]` (with a pointer
member), plus the local versions of each for contrast �?contains no `set __step 4` and no
`x_block`/`x_pos` allocation. The *local* `struct Pair p[3]` allocates
`set g:.p_block cell1_id` / `set g:.p_pos 4`; the `remote` one allocates nothing. The
`__step` that does appear in remote output is the **pointer-stride register** used by
`__pointerForward` (`mindcGeneratorBase.js:1022`–`:1031`), emitted when a struct member
needs block-crossing arithmetic. It is not a memory block and it is not dead.

**`isRequireMem()` is not what gives an array memory.** It is `TypeInfo.isRequireMem()`
(`mindcSemantic.js:632`), and its three callers all ask it the same question �?*may a
struct containing this member be held in registers?*:

- `intrinsicallyRequiresMemory()` (`:577`, used at `:585`)
- `isStrictPointerImpl()` (`:588`, used at `:606`) �?and its comment at `:599`–`:604`
  states the reason outright: a struct containing an array cannot live in registers,
  because the array needs memory of its own and a recursive call may need arbitrarily many
- `mindcGenerator.js:1176`, inside `recWork`, which only runs for `isRegStruct()` types

**Its answer is load-bearing.** `check/n2.c` is the test that depends on it: a `near
struct box { int n; int data[3]; }` used recursively. Its generated code contains **four**
block-crossing pointer pairs (`__tempsym_ptr_0` through `__tempsym_ptr_1`, plus the two
`__tempsym_0/__tempsym_1` sets that feed them); the same `near struct` **without** an array
member contains **zero** `__tempsym_ptr_*` pairs. The array member is exactly what forces
the expensive addressing, and `isRequireMem()` is what says so.

Making it consult the canonical array style would therefore not delete an allocation �?
there is none �?and would risk permitting a struct with an array in registers, which is
the thing `:599`–`:604` explicitly rules out.

**What to do instead:** nothing. If the intent behind 3d was to stop remote arrays paying
for storage they do not use, that cost does not exist and the item closes. The
`null_block` / `null_pos` pair that *does* appear in every program is the Phase 5
unbound-handle trap and is deliberate �?it is what makes an unbound handle fail loudly.

### 1.5 The payoff's second half is open: `null` is not one state

§1.1's verification promised that once both sides read the same fact, `null === null`
would become a real "undecided" state. The first half landed at `8e54302` �?the two
functions cannot disagree. What did not land: `null` still answers for several *different*
layouts, and the comparison cannot tell them apart.

Measured, all accepted by the compiler today:

| assignment | the two answers | outcome |
|---|---|---|
| `int a[4]; int b[4]; a = b;` | `'memory'` `'memory'` | admitted �?and then it does not copy (§3.6) |
| `array("encoded")` assigned to `array("encoded")` | `null` `null` | admitted �?a silent no-op (§3.6) |
| `array("embedded")` assigned to `array("encoded")` | `null` `null` | **admitted although the layouts differ** �?the hole proper |
| two plain arrays under `#pragma optimize(array)` �?the case §1.1 predicted | would be `null` `null` | **cannot occur**: the flag that would make them `null` is never set (§3.5) |

So the reachable hole is narrower than written down: it needs two differently-*named*
non-traditional layouts, which is unusual code �?but it is silently accepted today while
the refusal it would hit says "not stored the same way", i.e. the compiler already
considers differing layouts a reason to refuse. The decision this needs is small and
belongs with §3.5 and §3.6, which are the same mismatch seen at run time: either `null`
has to carry the layout it is hiding, or `null === null` has to refuse and the
identically-named pair gets refused beside it until the comparison can see they match.

**Done in `2dbb911`** �?the first option. A request now answers the layout it named:
`traditional` stays `'memory'` (as does `array("embedded_divided")` �?the two reach the
same divided storage, so one word), `array("encoded")` answers `'encoded'`, and
`array("embedded")` answers `'embedded'`. `null` is left to what only the generator can
tell: a `lookup` request, whose category comes from the content table.
`embedded` = `encoded` is now refused -- `Cannot assign an encoded array to an embedded
array: �?not stored the same way` -- pinned by the new
`negative/array_assign_embedded_to_encoded.c`; `embedded` = `embedded` (and `memory` =
`memory`) stays admitted, which is exactly the same-layout set §3.6's copy work
targets. The `encoded` pair is settled there too: an encoded array is a constant table
of contents, so §3.6 refused a whole-array write INTO one rather than copying it.
The two register-vs-memory negative cases that quoted the old `undecided
layout` wording now say `an embedded array`; the negative suite goes 54 to 55.

---

## 2. Phase 7 �?test debt

**Done.** Four items: the width/size matrix was already complete (`check/t13`–`t17`,
`t25`, `t32`, `t39`, `t44`, `t45`, not repeated here); the other three closed at
`1584cf3` and `245c163`, each recorded in its section below.

### 2.1 `MESSAGE:` on 30 negative cases

**30 of the 52 cases then in `testers/unit_tests/negative/` had no `MESSAGE:`**; 22 did.
They pass on "did it fail" alone, so deleting the check that refuses them turns the case
green rather than red. The directory has grown since; §4.3 has the current count.

The two `KNOWN-GAP`s this list started with (`ovl_auto.c`, `ovl_pragma.c`) have since
been removed: the auto-template / overload work made those programs legal, and
`check/t109` / `t110` now pin them as positive cases, so an "accepted today" gap would
assert the same fact twice. `negative/` has no known gaps left. The other 28 are listed
with per-file reasoning in the plan's §9 and in
[`../testers/INFO.md`](../testers/INFO.md); they are not repeated here.

`negative/fn_arity_mismatch.c` is the worked example of why this matters. It was written
for the arity fix, and against the *unfixed* compiler it reported
`FAIL �?refused, but with no message` �?the crash produced an empty error list, which is
precisely the state a `MESSAGE:` assertion exists to catch and precisely the state a
did-it-fail assertion cannot.

Suggested implementation: work from the "say nothing" list the runner already prints.
Add one `MESSAGE:` per distinct reason, not one per error �?a case that quotes every
message it happens to produce stops discriminating the moment an unrelated error appears
alongside.

**Done in `1584cf3`.** All 28 carry `MESSAGE:` lines taken from the compiler's own
wording (regex-escaped, short unique prefixes), and the runner gained `NOT-MESSAGE:` so
a case can also forbid an error. The two `KNOWN-GAP`s that stood then have since been
removed (see above), so `negative/` now states a reason for every case. The rule
applied throughout is the one above — one `MESSAGE:` per distinct refusal reason.

### 2.2 Typedef'd **data** pointer, the second half

`check/t40_typedef_data_pointer.c` covers the first half, done in Phase 1. What is still
wanted is a typedef'd data
pointer �?not a function pointer �?used in a way that reaches the alias builder. Worth
re-checking rather than writing fresh, because Phases 5 and 6 added handle typedefs and
the shape may now be covered by accident.

**Re-checked, then done in `245c163` as `check/t160`.** The re-check found no accidental
coverage: no test from Phases 5 or 6 contains a `typedef` at all �?the only typedef'd data
pointers in the tree were t40 and t41, both first-half. t160 walks the alias builder's
remaining paths: an alias of an alias (the copy path, no pointer wrap), the typedef'd
pointer as a PARAMETER written through, an element of a local array, and a pointer whose
target is itself a typedef'd array. The global-array shape (`&arr[i]` on a global) is
deliberately absent: probing it exposed a pre-existing defect instead, recorded as §3.4,
and the file's header says so.

### 2.3 A dedicated remote-`&x` regression

`check/t118_addr_of_remote.c` partly covers it. The dedicated test should assert that
remote and non-remote `&x` produce **different** code �?Phase 4's actual finding was that
`remote int x[4]` and `int x[4]` generated byte-identical code, so the discriminating
assertion is the difference itself, not either side of it.

**Done in `245c163` as `check/t161`.** The difference itself, from both directions:
`widthof` constant-folds into the emitted `print`, so the two `EMIT` lines *are* the
widths �?1 for the remote address, 2 for a memory pair, where Phase 4's bug made both
`print 2` �?and three `EMIT-NOT` lines forbid either address taking the other's form.
t118 keeps asserting each side's positive form; t161 states the difference with its own
names, so the guard survives t118 being trimmed and nothing is asserted twice.

### 2.4 Out-of-bounds subscripting — decided in §7.4

```c
int r[3];
int s[] = r;
s[5] = 7;      // silently succeeds, and prints 7
```

This is C-like permissiveness versus trapping, and it is **not** a blind fix: a bound
check changes codegen for every subscript in the language, and it changes what existing
correct programs do. It needs a decision and a scope, not a patch. Whoever takes it should
start by finding out how many of the 532 driven cases would notice �?that number is the
real cost.

**Decided and done in §7.4** (`8d8fb43`). A constant index is refused only where the
length is a compile-time fact; the measurement this paragraph asks for came back empty
(no driven case contained a constant out-of-range index), and the dynamic `s[i]` and
the length-less pointer/handle stay unchecked, left to run time.

### 2.5 The zero-candidate overload refusal has no case

`94f5737` made a shared name whose argument count matches no version say exactly one
thing �?`No version of 'add' accepts these arguments (int, int, int, int)` �?and
`f391690` closed the read past the end of the parameter list that suppressing the count
check had opened (`mindcSemantic.js:6742`, guarding the `:6743` read). Nothing in the
tree locks either one: no case matches `No version of`, and
`negative/fn_arity_mismatch.c` only asserts the *single-function* count message.

One negative case covers both �?two `add` versions (2 and 3 parameters) called with four
arguments. On the compiler at `53ce864` that input threw a `TypeError` before any
diagnostic existed, which `negative.mjs` reports as `refused, but with no message`, so the
case is red on the old code and green now.

It does not cover the other half. Deleting the `shared` guard (`mindcSemantic.js:6717`)
puts the count message back *next to* `No version of …`, and a case that carries only
`MESSAGE:` lines still passes �?every `MESSAGE:` still matches, because matching is
"some error", not "every error". Saying what must **not** be reported needs an annotation
the runner does not have: **`NOT-MESSAGE: <regex>`**, one per line, failing the case if
any error matches. That is a small runner change, and it is the only shape that can
assert silence.

**Done in `1584cf3`.** `negative/ovl_shared_noversion.c` is the case written above (two
`add` versions, four arguments: red on the old compiler as `refused, but with no message`,
green since), and the runner change exists �?`negative.mjs` reads `NOT-MESSAGE:` lines
and fails the case if any error matches them. The count message coming back alongside
`No version of …` is now asserted against, not just suspected.

---

## 3. Defects found while auditing, in no plan

The first two were surfaced by probing the arity fix and neither is reachable from an
overload. The last four were surfaced while closing §1 and §2. All are pre-existing �?
§3.3–�?.6 were each re-measured against `2dc683e`, before this work's phases �?and none
is attributable to a phase.

### 3.1 Single-quoted character literals lose their text

The lexer **does** classify `'x'` as a `char` �?`int c = 'x';` is refused with
`Cannot initialize 'int' with 'char'`, so the classification is right. What is missing is
the text: `visitCharacterLiteral` (`mindcGenerator.js:4867`) reads `node.raw.replace(...)`,
and `node.raw` is `undefined` for the single-quoted form. One missing field, two different
failures depending on where the value lands:

| program | outcome |
|---|---|
| `char c = 'x';` | **runtime trap** �?`Cannot read properties of undefined (reading 'string')` at `set g:.f:main.b:1.c` |
| `void p(char c) {…} p('x');` | **generator crash** �?`Cannot read properties of undefined (reading 'replace')` at `mindcGenerator.js:4868` |
| `char c = "a";` | works |
| `p("a")` | works �?this is what `check/t117_auto_scalar_overload.c` does |

Suggested implementation: the double-quoted form works and goes through
`visitStringLiteral`, so the fix is most likely one line in the lexer �?carry the literal
text onto the node the same way the string form does �?rather than anything in the
generator. Fix the lexer and both failures go at once.

**This is the only place in the test suite that exercises a `char` parameter**
(`t117_auto_scalar_overload.c`), and it uses the double-quoted form, which is why the gap
survived.

**Resolved with §7.1 in `0784da0`.** The lexer now carries the literal text
(`readCharacter` passes a `raw`, the way `readString` already did), and the
optimizer's `cloneAST` copies both `value` and `raw` for a `CharacterLiteral` �?the
missing case that silently dropped them and turned a cloned literal into the crash
at `visitCharacterLiteral`. Both failures are gone: `p('x')` into a `char` parameter
is now a clean one-line `int`→`char` argument refusal, and `char c = 'x';` refuses
the same way (`negative/char_literal_is_int_refused.c`).

### 3.2 `for (int i = 0; �?` is not parseable

The for-init takes an expression, not a declaration:

```
Unexpected token in expression: INT 'int' | Expected SEMICOLON, but found IDENTIFIER 'i' | �?
```

and it ends in a parser crash: `wrapToCompound` (`mindcParser.js:1457`) throws at `:1458`
on a `null` target, reached from `parseForStatement` (defined at `:1509`, which calls it
at `:1529`). `int i; for (i = 0; i < 2; i++)` works, and so does `while`.

Worth deciding deliberately: either the dialect does not support C99-style declarations
in for-init, in which case the parser should say so in one line instead of four plus a
crash, or it should support them. What it should not do is both.

**Resolved with §7.2 in `189f546`.** The init now parses non-destructively
(`parseForInit` tries a declaration first and restores the token stream otherwise),
and the loop is wrapped so the declaration lives in the loop's OWN scope:

    { int i = 0; for (; test; update) body }

�?the inner `for` keeps the shape every pass already knows, and the wrapper block
gives `i` the same scope a nested block would: gone after the loop (undeclared-
identifier refusal), and an enclosing `i` is shadowed. The empty-init `;` is now
consumed in place (it never was, so `for (; test; update)` misread its test as the
update); every clause may be empty and `for (;;)` runs until a break. Fixing it
surfaced a PRE-EXISTING optimizer bug �?a `for` over a variable that shadows an
outer one hung in an infinite loop, because the per-scope constant-propagation
pass folded a shadowed loop variable to the outer value and deleted its own `i++`;
both writes are fixed in `189f546` (see §7.2). Cases: `check/t163_for_clauses.c`
and `negative/for_loop_init_scoped_refused.c`.

### 3.3 Both `stackcheck` overflow paths trap instead of reporting

`stack/so1.c` �?the default behaviour, write a fixed message to `__error` and stop �?runs
clean and is among runall's passing cases. The two pragma variants do not: they carry
`KNOWN-GAP` annotations in the cases themselves, and this is the record those annotations
point at (`Defect: docs/OPEN_WORK.md 3.3`).

| case | pragma | what happens |
|---|---|---|
| `stack/so2.c` | `stackcheck(onOverflow)` | the handler returns with `__stackframe_block` left at -1; the next frame allocation does `getlink` on it, gets null, and the walker reads through it �?`TRAP: Cannot read properties of null (reading 'cells') (at instruction 34: read __block __curptrblock 2)` |
| `stack/so3.c` | `stackcheck()` | no capacity guard is emitted at all, so on exhaustion the walker follows `next block = -1` off the chain and reads through a null link �?the same trap |

Same trap, two different omissions: the overflow handler does not restore the frame, and
the no-argument form does not check. The decision to make before fixing is what
`stackcheck()` with no arguments *promises* �?"no check, running out is the contract"
(and then the crash should still be a clean report, like so1's) or "fall back to the
default guard". so1's path is the working precedent either way.

**Done in `9cbaf8c`.** The decision was "running out is the contract". The no-argument
form still does not WATCH for overflow -- no `__error` message is written and no handler
is called -- but the walker's chain-end check is unconditional now, and for
`stackcheck()` it lands in a bare `end`: running out stops the walker cleanly instead
of following `next block = -1` off the chain and reading through a null link. The
handler form no longer resumes the walker through the caller's continuation with
`__stackframe_block` left at -1 either: the handler now returns straight into `end`, so
it reports and the walker stops -- the half-allocated frame has nowhere safe to continue,
which is why abandoning it is the only honest outcome. so2 prints `999` and stops, so3
stops silently, both without a trap; so1 is untouched and so is every non-overflowing
program, since the chain-end check only fires when the next block is unusable. Runall
goes 265/277 to 267/277 (12 -> 10 known gaps) and the KNOWN-GAP annotations come out of
the two cases.

### 3.4 The address of a global array element or struct field

```c
int arr[4] = {2, 3, 4, 5};
void main() { int *t = &arr[2]; print(*t); �?}
```

The bug had two parts:

- a global access-through-pointer container (array/struct/union) never had its
  LIVE address pair `X_block`/`X_pos` written at boot: only the
  `X.__pointer` slot was. Everything that walked or used the live pair
  (`&arr[i]` generation reading that pair, etc.) fell back to uninitialised
  registers. Locals get the pair from frame machinery/init temp. (Done)
- a global struct/union initialized with a braced list was assembled by
  walking from its pair via `__pointerForward` at boot -- BEFORE the
  function machinery (and thus __pointerForward's register prologue) ran.
  The call jumped back to the program start (step limit). For global
  access-through-pointer structs/unions at boot, the member values from a
  registry-struct temp are now written straight into the data cells at
  `X.__pointer` (the same way the array initializer writes into assigned
  space). The union case stores only the members the list assigns. (Done)

Measured results:

| program | outcome |
|---|---|
| `int *t = &arr[2]; print(*t);` �?global array | works |
| `&arr[0]` �?the same | works |
| `&arr[2]` passed into a function and dereferenced there | works |
| `int *t = &s.y;` �?global struct field (with init) | works |
| `struct P s = {4,5}; print(s.y); print(*&s.x);` �?both read and address | works |
| `union U u = {7}; int *t = &u.x; print(*t);` | works |
| `&g` �?global scalar | works |
| `print(arr[2])` �?direct subscript, no address taken | works |
| `&a[2]` �?element of a *local* array | works |
| typedef'd or plain pointer | identical either way |

`check/t160` was amended to drop its "global-array shape �?deliberately absent" caveat, and `check/t166` now pins global element/field address-of.
The fix keeps `#pragma` invariants and all existing suites green; `&s.b` (the recorded hang) and array element address-of now work.
### 3.5 `compiler.arrayOptimize` is read twice and set nowhere

Two reads decide what an auto-chosen array layout answers:

- `arrayImplementationOf` (`mindcSemantic.js`, the `arrayOptimize` line): `return null` �?
  the "genuinely undecided" path §1.2 credited Phase 6 with adding;
- `autoRepresentationOf` (`mindcSemantic.js:5747`): the comment above it says *"the choice
  is not visible here �?so refuse instead"*, then `return 'ambiguous'` �?the refusal.

Neither can fire. `#pragma optimize(array)` writes `optimizerConfig.doArrayOptimize`
(`mindc.js:394`) and optionally `optimizerConfig.arrayOptimize = JSON.parse(...)`, an
*object*, at `:396`; every other reader picks the config up as
`extraConfig.getAttribute('optimizeOption')` �?`mindcGenerator.js:363`,
`mindcOptimizer.js:368`, `mindcSemantic.js:5084`. A repo-wide search finds no assignment
to a property `compiler.arrayOptimize` at all, and `=== true` could not match the object
form anyway.

Measured consequence: under `#pragma optimize(array)` a plain array still answers
`'memory'` from `arrayImplementationOf` �?`int a[4]; int c[4] = array("encoded", �?; a = c`
is refused with *"an array in memory"* for the plain side, at `245c163` **and** at
`2dc683e`. And in `autoRepresentationOf` the `'ambiguous'` refusal never happens: auto
versions always take the `'memory'` guess the comment directly above it says to avoid.

The fix is a decision, not a deletion: what *should* `optimize(array)` answer here �?
`null` (undecided, refuse in both directions) or `'memory'` (what happens today, by
accident)? The optimizer's own behaviour under the pragma is untouched; only these two
reads are dead. The answer was to keep today's behaviour; `c9dd030` deleted them (below).

**Done in `c9dd030`.** The decision made itself: keep today's answer. Under
`#pragma optimize(array)` a plain array answers `'memory'`, exactly as it always
actually has �?the `null`/`'ambiguous'` branches were gated on
`compiler.arrayOptimize`, and no assignment to that property exists anywhere, so
they could not fire. Wiring the flag would be the one thing the invariants
forbid: a pragma that changes an array's representation answer changes program
output. So the two dead reads are deleted (both `mindcSemantic.js`), their
defaults (`'memory'` in `arrayImplementationOf` and in `autoRepresentationOf`)
are now stated in the comments, and nothing a suite can measure moved �?all five
stayed green.

### 3.6 Same-layout array assignment is accepted and does not copy

`refuseIncompatibleArrayAssignment` (`mindcSemantic.js:4253`) refuses arrays whose layouts
differ and admits the rest �?and the refusal's own wording ("not stored the same way")
says matching layouts are the precondition for the exchange. Measured, the admitted cases
then do not exchange anything:

| program | outcome |
|---|---|
| `a = b`, two plain globals `{1,2,3,4}` / `{5,6,7,8}`, `print(a[0])` after | accepted, `a[0]` reads **0** �?neither its old 1 nor b's 5 |
| the same, both local | accepted, `a[0]` reads **0** |
| `c = d`, both `array("encoded")`, `print(c[0])` after | accepted, `c[0]` unchanged �?a silent no-op |
| `array("embedded")` assigned to `array("encoded")` | accepted (that is §1.5's hole), also a no-op |
| `for (i = 0; i < 4; i++) a[i] = b[i];` �?the manual version | copies correctly: `5` |
| `x = y` inside a function on two array parameters | the one form that changes the left side: `5` |

All of it reproduced at `2dc683e`, so no phase caused it �?and nothing in the 521 driven
cases pins what the assignment is *meant* to do (all five suites are green through
`245c163`). The semantics need deciding before any fix: copy element-wise, which is what
the parameter form suggests, or refuse outright, which is what C does (arrays are not
assignable). Distinct from §5's `s = b;` no-op, which is a handle *parameter* and was
decided there.

**Done in `e74df68`.** The copy. `visitAssignmentExpression` used to send array pairs
down the generic lvalue write, which held the array "by reference" and wrote nothing;
the element loop `veccpy` already had is now shared (`emitElementCopy`), and `a = b;`
runs it with the smaller of the two lengths as the bound, so the sides only need the
same layout, not the same length. `check/t164` pins the memory copy, `check/t165` the
register (embedded_divided) copy, with the veccpy-shaped EMITs; the parameter form
(`x = y` on two array parameters) that already copied keeps copying, through the same
loop.

One row of the table above did not survive as a COPY. `c = d` on two encoded arrays was
"accepted" only because the reference-write copied nothing; the copy makes the no-op
impossible to hide, and the layout settles the question: an encoded array is a constant
table of contents -- `EncodedSlotRet.set` refuses writes, so there are no cells for the
copied elements to land in. `refuseIncompatibleArrayAssignment` now refuses a non-const
encoded DESTINATION with a message that names the layout
(`negative/array_assign_into_encoded.c`); a target that is genuinely `const` keeps the
plain "Cannot assign to const variable" refusal it already had. That is why §1.5's note
above narrows "stays admitted" to `embedded` = `embedded` and `memory` = `memory`.

### 3.7 Assigning an open-dimension array parameter

`int s[]` is an open-dimension array parameter. It arrives as a packed handle
**by value** — a copy of the caller's handle, with the length inside the packed
value. So `s = b;` has neither a stored length to copy against nor a cell of
its own to rebind:

| program | outcome |
|---|---|
| `void rebind(int s[]) { s = other; }` called with a memory array, default | the caller's array is overwritten (`1 2 3`) |
| the same with `#pragma noinline` | the caller's array is untouched (`5 6 7`) |
| `void f(int a[], int b[]) { a = b; }` | the same split |
| a SIZED parameter `void g(int s[3]) { s = other; }` | copies `1 2 3` in both modes |

The first two rows are the same program; only the pragma differs. §3.6 made
`a = b;` an element copy, and that is what exposed it: at `e74df68^` both modes
printed `5 6 7`, because the assignment copied nothing anywhere. With the copy
in, inlining replaces `s` with the caller's array and the line becomes a real
copy, while the out-of-line parameter still has a static destination length of
0 (`emitElementCopy` takes `min(destinationLength, sourceLength)`, and a
handle's length is a run-time fact). The two modes then disagree — a pragma
changing program output.

`negative/vecalias_into_parameter.c` had already refused the intrinsic form
(`vecalias(&s, b)`) for the same reason. The decision is §7.5.

### 3.8 A sized array parameter that receives a bound handle traps

`void f(int s[4])` is a SIZED parameter, so it trusts the call-site note to pick
its representation. A bound unbound handle (`int h[]; h = e;`) holds a packed handle
in its ONE cell, but `arrayArgumentNotes` classified it by
`requestedArrayImplementation` alone -- null for `h` -- so the note said
"traditional", and the callee was built as a two-word pointer from a one-word value.
Reading it walked through garbage:

| program | outcome |
|---|---|
| `f(int s[4])` called with `h` (bound to an embedded array) | trapped: `memory index 0 out of range` |
| the same, writing `s[1]` | trapped the same way |
| `f(int s[])` called with the same `h` | worked (`1 4`) |
| `f(int s[4])` called with the embedded array directly | worked (`1`) |
| `f(int s[4])` called with a memory array | worked (`1`) |

The open-dimension parameter never had the bug because `hasOpenDimension` forces it
to a handle before the notes are read. The fix makes the note follow the argument: a
symbol that is `isUnboundHandle` says "handle", whatever it was bound to. The decision
is §7.6.

### 3.9 Element writes through an array alias

`int al[] = mem;` is an alias: the declaration makes `al` the same array as
`mem`, not a copy. Reads went through the target, but writes were wrong in
three ways:

| program | outcome |
|---|---|
| `int mem[4] = {1,2,3,4}; int al[] = mem; al[0] = 9;` | crashed: `Internal parser error: an encoded array is constant and cannot be written to` |
| the same on an `array("embedded_divided", ...)` target | `al[0]` read 9 but `mem[0]` stayed 1 |
| `int a[] = mem; int b[] = a; b[0] = 9;` | the root was never reached |
| `int mem[4];` (no initializer) + the same write | worked |

Two independent causes:

- the optimizer's constant bookkeeping looked at the ALIAS symbol, which has
  no constant contents, never at the target. A small constant target was
  promoted to an encoded table (`finalizeConstantArrays`), so the real write
  had no cells; or the target's known elements were kept and `mem[0]` folded
  back to its initial value (`applyArrayWrite`).
- an explicit `array("encoded", ...)` target has no cells at all, and the
  write reached the generator, which threw an `InfrastructureNotImplemented`
  that surfaces as `Internal parser error`.

The decision is §7.7.

### 3.10 `break` / `continue` outside a loop

`break` and `continue` were parsed but never checked. Outside any loop they
emitted an unresolved `jump {loop_break}` / `jump {loop_continue}`, and the
program then ran away:

| program | outcome |
|---|---|
| `void main(){ break; }` | compiled; `jump {loop_break}` never resolved; step limit |
| `void main(){ continue; }` | the same |
| `void main(){ if (1 == 1) break; }` | the same (the block is not the context) |

The decision is §7.8.

### 3.11 `do ... while` was not parseable

The lexer had the `do` token and `DoWhileStatement` existed as a node type,
but the parser had no `DO` branch, so a do-while failed with
`Unexpected token in expression: DO 'do'`. The semantic analyzer and the
generator had no visitor either.

The decision is §7.9.

### 3.12 `switch ... case` was not parseable

The lexer had `switch` / `case` / `default` tokens (with a `/* Unsupported */`
note on `switch`), but the parser had no branch for them. A switch failed at
the parser, and the semantic analyzer and generator had no node for it.

The decision is §7.10.

---

## 4. Harness debt

### 4.1 Six tools imported `sim.mjs` from the wrong directory �?fixed in `2dc683e`

`ex6run.mjs`, `hdrsim.mjs`, `ms2run.mjs`, `ms3run.mjs`, `ms4run.mjs` and `pdtest.mjs` all
`import �?from '../sim.mjs'`, but they live in `testers/tools/` next to `sim.mjs`. Fixed
to `'./sim.mjs'` in `2dc683e` �?it was the cheapest thing on this list. Left alone: the
same-shaped files under `testers/unit_tests/tools/`, which import `'../sim.mjs'` where no
`sim.mjs` exists; they are not entry points of any runner and nothing imports them, so
there is nothing to fix for.

### 4.2 `runall.mjs` omitted `stack/` �?fixed in `2dc683e`, the gap was §3.3

`runall.mjs:3` walked `['suite', 'mem', 'arr', 'arr2', 'ptr2']` �?101 cases �?while the
three cases in `testers/unit_tests/stack/` (`so1.c`, `so2.c`, `so3.c`, the last two using
`#pragma stackcheck`) were in no runner at all. Fixed in `2dc683e`: the directory list
carries 14 directories and 275 cases, and `KNOWN-GAP:` lines report known-broken cases on
their own line instead of failing the run (8 today). So `#pragma stackcheck` is driven
in all three forms: `so1.c` passes as it always did, and §3.3 fixed both overflow paths,
so `so2.c` and `so3.c` pass too.

### 4.3 "176 cases have no runner" �?stale; re-measured, all 679 are driven

The original measurement (518 `.c` files, 342 driven, **176** in nine directories no
runner read) predates `2dc683e`. Re-measured at `245c163`: 521 `.c` files; the §3 and §7 cases
bring the count to 679 under `testers/unit_tests`, every one of
them driven �?

| runner | cases | covers |
|---|---|---|
| `check.mjs` | 271 + 11 peers | `check/`, plus the 11 `check/peers/*.c` it drives on their owners' behalf |
| `negative.mjs` | 106 | `negative/` |
| `nomem.mjs` | 16 | `nomem/` |
| `runall.mjs` | 275 across 14 directories | the five original dirs plus `t/`, `hdr/`, `big/`, `u/`, `uc/`, `tests/`, `stack/`, `cases/`, `exttests/` |

271 + 11 + 106 + 16 + 275 = 679. The caveat that replaces "no runner" is weaker but real:
most of those directories are driven *by runall*, whose bar is "it ran" �?only six files
in these directories carry an `EXPECT:` line; `suite/04_struct`, `mem/d1`,
`ptr2/p1` and `tests/compound` are the four added most recently. Assertion density per directory is
`testers/INFO.md`'s subject, not this file's.

### 4.4 Extension loading: roots fixed in `2dc683e`, the warning note was stale

The original claim was that `runsim.mjs` pointed `EXT_ROOT` at `testers/tools/src/ext/`,
which does not exist, so `collectExtensions` found nothing, `#include "*.js"` was
silently skipped, and a case relying on an extension would pass by accident. Fixed in
`2dc683e`: `EXT_ROOT` and `INCLUDE_ROOT` now point at the repository's top-level
`include/`, which exists and carries `.h` and `.js` files, and all four `exttests/` cases
pass through the include→extension path �?the silent-skip scenario no longer holds for
them.

**The note was stale.** It dates from the initial upload (`d98dd2b "Upload New File"`),
before the merge existed. The constructor's `extensions` parameter is used
(`embeddedExtensions`), and `compile()` merges it with the `#include "*.js"` modules the
lexer imports (`mindcLexer.js:1131`, `mindc.js:350-368`) into the parser's
type/function/handler tables. The four `exttests/` are the proof: `ex1`/`ex2` include
`archon.js`, `ex3`/`ex4` include `sharelist.js`, and all four pass in `runall`. The comment
now says what the parameter does; nothing is deferred.

---

## 5. Deliberate non-decisions �?do not "fix" these

Each was a decision, taken with the reason recorded. Re-litigating them without new
information is how they get broken.

- A handle **cannot cross processors**. The packed get/set helpers are line numbers in
  the program that built them, so a remote→local handle copy (`b = a`) yields a local
  handle whose helpers are wrong. Stays refused.
- `veccpy` is element-wise into owned storage; a handle **destination** is refused.
  `vecalias` into a handle **parameter** is refused too.
- `vecalias(&a, b)` **keeps** the `&`. A handle is one register, so the address of a
  handle is an ordinary one-word pointer �?the cheapest signature available, and a
  one-store body.
- `&` on a handle is **not** refused.
- `remote` / register / embedded arrays are handles unless inlined.

## 6. Known pre-existing behaviour, not attributable to any phase

Every item here is now fixed or closed; each points at the record and the case that pins it.

- ~~`int al[] = mem;` alias followed by an inlined write — *"an encoded array is
  constant and cannot be written to"*.~~ → fixed in `e13d454`; §3.9/§7.7, `check/t169`.
- ~~A handle parameter that is sized (`int s[4]`) traps; so does an unbound handle sized
  the same way.~~ → fixed in `f970d51`; §3.8/§7.6, `check/t168`.
- `m = remote(@this, r)` produced an **empty error list** and a
  `fatalError: Cannot read properties of undefined (reading 'type')`. The empty list was
  the dangerous half: it makes a crash indistinguishable from a clean refusal to
  anything reading `errors` alone. (§7.3 closes it; the record was already
  stale �?the walk guard was added the same day `94f5737`, before the record.)

---

## 7. Decisions on the defects in §3 and §6

Recorded so these are not re-opened, in the order they were given. **§1, §2 and §3 are
closed**: their defects have decisions either in their own §3 record or below; §7.18 is the last one added.

### 7.1 `'x'` is an `int` holding its ASCII value

A single-quoted literal has type `int` and evaluates to the character's ASCII code, so
`int c = 'x';` compiles and printing `c` prints `120`.

This is more than §3.1's "carry the text onto the node". The lexer classifies `'x'` as
`char` today, which is why `int c = 'x';` is refused with `Cannot initialize 'int' with
'char'` �?so there are two halves, and they land together:

- the expression's type becomes `int`. This is the half that changes behaviour: the
  refusal above disappears, and a literal used as a value is a number;
- the node carries the literal text, which is what `visitCharacterLiteral`
  (`mindcGenerator.js:4867`) reads. §3.1's generator crash and its runtime trap both go
  with it.

`char c = 'x';` then became an `int`→`char` initialization. At that time
`int`→`char` was a refusal; **§7.18 later made `char` a numeric type**, so
`char c = 'x'` is now valid and yields 120. The current rule is recorded there.

**Done in `0784da0`.** Both halves landed together. The expression's type is `int`
(semantic `visitCharacterLiteral` + `getExpressionType`'s case), so `int c = 'x';`
compiles and prints 120, `'x' - 'a' + 1` is 24, and escapes decode to their codes.
What codegen emits is the ASCII number (`visitCharacterLiteral` no longer echoes the
raw text). The node also carries its text �?`readCharacter` now gives the token a
`raw`, the way `readString` always did �?and the optimizer's `cloneAST` gained the
`CharacterLiteral` case (value + raw), which is the half that made `p('x')` reach
codegen textless and crash: the `raw` was dropped by the clone, not by the lexer.
Cases: `check/t162_char_literal_is_int.c` (int value, escapes, overload picks `int`
for `'x'` and `string_t` for `"a"`). The old negative case for `int`→`char` was
replaced by `negative/char_ptr_string_literal_refused.c` when `char` became numeric
(§7.18).

### 7.2 `for (int i = 0; �?` parses, and every clause may be empty

Support a declaration in the for-init, and check the forms that leave a clause out:

```c
for (int i = 0; i < 2; i++) �?  // declaration in init: four errors and a crash today
for (; i < 5; i++) �?             // empty init
for (;; i++) �?                   // empty init and empty condition
for (;;) �?                       // all three empty
```

The crash is not the parse: `wrapToCompound` (`mindcParser.js:1457`) throws on a `null`
target at `:1458`, reached from `parseForStatement` (`:1509`, calling at `:1529`). So the
work is (a) parse a declaration where the init expression is expected, in the loop's own
scope, and (b) make an absent clause reach `wrapToCompound` as something it can handle.
Each empty form needs a case proving it *runs*, because "parses" and "runs" are separate
claims here: `int i; for (i = 0; �?` and `while` already work, so the generator has an
existing shape to copy.

**Done in `189f546`.** All four forms parse, run and terminate, and each empty form
has a case proving it runs (`check/t163_for_clauses.c`):

- the declaration-init is wrapped as `{ int i = 0; for (; test; update) body }`, so
  `i` is in scope for test / update / body and gone after the loop �?an enclosing
  `i` is shadowed exactly like a nested block (`0 1 2 99` is part of the case);
- the empty-init `;` is consumed in place �?it never was, so `for (; test; update)`
  mis-parsed its test as the update clause;
- `for (;;)` runs until a break, and the multi-declarator init
  (`for (int a = 1, b = 3; �?`) parses too.

Two optimizer fixes ride along, and both fix a PRE-EXISTING defect that §7.2 turns
into a user-reachable hang: a `for` over a variable that shadows an outer one used
to run forever. `traverseAndReplaceConstants` (`mindcOptimizer.js`, per-scope pass)
saw the loop's `i++` with the scope of the scope it started in, and folded a
shadowed read to the OUTER variable's value; the walk now honours scope boundaries
(each child scope is walked by its own pass), and the identifier fold requires the
symbol ITSELF to be a constant (`symbol.isConstant`), not a same-named outer one.

`negative/for_loop_init_scoped_refused.c` pins the scope: using `i` after the loop
is `Undeclared identifier 'i'`.

### 7.3 `m = remote(@this, r)`

Fix it, in two steps, because the failure has two halves.

1. **The empty error list goes first.** The compiler crashes with
   `fatalError: Cannot read properties of undefined (reading 'type')` after producing no
   message at all �?and an empty `errors` array is indistinguishable from a clean refusal
   to anything that reads only that (§2.1's argument for `MESSAGE:` is the same weakness,
   on the path `fn_arity_mismatch.c` covers). Whatever this call turns out to be, it must
   not be able to reach the crash without saying something.
2. **Then decide what it should be.** Accepting it means `m` takes over `r`'s
   representation; refusing it means joining the handle/array conversions that are
   deliberately refused (§5). Start from the read that produced the `undefined` �?the name
   it was looking for is the fact that is missing, and that says which of the two the
   language already intends.

**Done in `be3aeb8`.** Both halves are closed, and the record of the first was
wrong in a way that matters: the crash was gone before §7 even started.

1. `94f5737` (the same-day arity fix §2.5 covers) added the walk guard that had
   been missing, so by the time §6 recorded the crash it had already become a
   message �?"Function 'remote' expects 0 arguments, but 2 were provided" �?and
   `f391690` guarded the type walk too. The empty list was gone. What §6 still
   got right is the weakness: *nothing here can be allowed to die without saying
   something*. What it got wrong is the cause �?`remote` takes no declared
   parameters at all, so "expects 0 arguments" states nothing about the call.
2. The read that used to produce the `undefined` looked for
   `expectedParams[0].type`, the parameter list of an ordinary call �?and that
   list does not exist, because `remote` is a BINDING FORM: it names another
   processor's variable, only meaningful as the initializer of a `remote`-
   qualified declaration (which `consumeRemoteDirective` detaches before the
   expression walk). Used as a value it is refused in `visitFunctionCall`
   (`mindcSemantic.js`), at the CALL rather than by the assignment's conversion
   check: the conversion check cannot see the `void*` case and an array or a
   struct-pointer target behaves the same way �?typing it `void*` let all three
   reach the generator as `{not_implemented}` when probed.

`negative/remote_as_value_refused.c` pins the refusal for the two shapes the
record named (`int m` and the looser `void *m`), and its `NOT-MESSAGE:` line
asserts the bogus arity message is gone. That is the first real use of
`NOT-MESSAGE:`, which surfaced a latent bug in the shared annotation reader:
`\bMESSAGE:` matches the `MESSAGE` inside `NOT-MESSAGE:` (the `-` is a word
boundary), so a case that must stay silent about a pattern could not say so.
`annotationsOf` (`testers/tools/annotations.mjs`) now requires the marker not
to follow a word character or `-`.

### 7.4 Out-of-bounds subscript — the static check, where the length is known

**Decided and done in `8d8fb43`.** Of the four options the record weighed, the one
taken is the one the compiler can answer for free: a constant subscript against an
array whose length is a compile-time number is refused while it is still a source-level
fact.

- `int r[3]` refuses `r[3]`; `int m[2][3]` refuses `m[5]` (the index binds to the
  outermost dimension, 2) and `m[1][5]` (the inner one, 3). A typedef, or an
  initializer-bound `int s[] = r;`, carries the length and is checked the same way.
- A dynamic subscript (`s[i]`) is not looked at: nothing at compile time knows `i`. Nor
  is a `pointer`, nor an array whose length is not known — an unbound handle, or a
  parameter, where the length does not exist yet; the existing unbound-handle rules
  already refuse a read that provably precedes its binding.
- No generated code changes. The check is purely semantic, so every program that
  compiled before still compiles and still emits the same instructions. One consequence
  worth stating: a constant subscript is refused wherever it appears, so the
  one-past-the-end address `&arr[len]` is refused too. Nothing in the tree uses that
  idiom; it can be relaxed if it is ever wanted.

**The two measurements the record asked for**, taken before the check was written:

- `int s[] = r;` DOES leave `r`'s length on `s`: the symbol's array type carries it, so
  a constant subscript on `s` is checked. A bare `int s[];` bound later (`s = r;` or
  `vecalias(&s, r)`) keeps an unknown length and is left unchecked.
- No driven case contained a constant out-of-range index. With the check in, `check`
  stays 179/0, `nomem` 7/0, `loadorder` 12/0/2 and `runall` 267/277; `negative/` gains
  the one case (56 → 57).

`negative/array_subscript_out_of_bounds.c` pins it, asking for both refusals by name:
`r[3]` on length 3 and `m[5]` on length 2.

### 7.5 Assignment to an array parameter

**Done in `613cafa`.** Refuse it, for the open-dimension shape only.

`int s[]` arrives as a by-value handle: assigning it can only rebind the
callee's copy, and that copy has no static length for the element loop to
stop at. Both facts say the same thing — the caller's array cannot change —
so `s = b;` is refused at semantic time, in
`refuseIncompatibleArrayAssignment`, with the same advice
`vecalias_into_parameter.c` gives: write the elements (`s[i] = ...`) or bind
a handle you own.

A SIZED parameter (`int s[4]`) is left alone: its outer length is a
compile-time fact, so §3.6's element copy has a bound and reaches the caller's
storage in every compile mode (measured `1 2 3` with and without
`#pragma noinline`). Refusing it too would be a larger semantic change than
this defect needs.

Cases: `negative/array_parameter_assignment_refused.c` (both spellings) and
`check/t167_handle_param_element_write.c` (the supported element-write path,
re-run under all five invariance pragmas). Nothing else in the driven corpus
assigned to an open-dimension parameter, so no expected output moved.

### 7.6 A sized parameter receiving a handle

**Done in `f970d51`.** Trust the argument, not the declaration.

A sized array parameter cannot force a handle the way an open one does: its declared
length is a compile-time fact, so it takes the shape the call site hands it. A bound
unbound handle is one register holding a packed handle (get / set / length / size), so
`arrayArgumentNotes` now records "handle" for an `isUnboundHandle` argument. The
parameter arrives as a handle, and reads, `lenof` and element writes all go through
the packed helpers.

A function called with BOTH a memory array and a handle keeps the existing refusal --
`Parameter 's' is passed both an array held in registers and an ordinary in-memory
array; they have no layout in common` -- which is the honest answer: one parameter
cannot be two shapes.

Cases: `check/t168_sized_param_receives_handle.c` binds the handle to an embedded
array and to a memory one, reads both, writes through the handle, and checks the
caller sees the write, under all five invariance pragmas.

### 7.7 Writes through an array alias

**Done in `e13d454`.** Follow the alias; refuse only what has no cells.

`applyArrayWrite` now follows the `arrayAliasOf` chain to the target before
touching the constant table, and marks the target `arrayHasRuntimeWrite` even
when the value or index is unknown. That keeps a constant-initialized target
in memory (instead of promoting it to an encoded table) and stops its known
elements from folding back after a write through the alias.

An explicit `array("encoded", ...)` target is different: it has no cells, so
no alias can write it. That is refused in `visitAssignmentExpression`, by a
new `arrayAliasOfElement` helper that resolves the chain, with a message that
names both the alias and the target; it no longer reaches the generator's
`Internal parser error`. A `const` target keeps the ordinary
`Cannot assign to const variable` refusal, which now also fires through the
alias.

Cases: `check/t169_alias_element_write.c` (genuine memory, a small
initializer, embedded, alias-of-alias; each written through the alias and
read through the owner) and
`negative/alias_write_into_constant_refused.c` (encoded and const, with
`NOT-MESSAGE: Internal parser error`).

### 7.8 `break` / `continue` need a context

**Done in `d34951c`.** Refuse them where they have nothing to act on.

The semantic analyzer tracks two counters while visiting a loop body:
`breakableDepth` (a loop or, later, a switch) and `loopDepth` (a loop only).
`break` outside both, and `continue` outside a loop, are semantic errors now.
The counters are separate because a `switch` will provide only the breakable
half -- `continue` inside a switch still belongs to the enclosing loop.

Cases: `negative/break_outside_loop_refused.c` and
`negative/continue_outside_loop_refused.c`. Break/continue inside for/while
and nested loops are unchanged.

### 7.9 `do ... while`

**Done in `4f44071`.**

- parser: `parseDoWhileStatement` for `do <stmt> while ( <expr> ) ;`, plus
  `DoWhileStatementNode` and `ASTBuilder.doWhileStatement`;
- semantic: `visitDoWhileStatement` visits the body with the loop context
  (break/continue work) and then the test;
- generator: `visitDoWhileStatement` emits body -> test -> jump back to the
  BODY; `continue` targets the test. A while's back-edge targets the test.
- optimizer: `analyzeDoWhileStatement` analyzes the body/test. The
  deterministic while model is reused only when the ENTRY test is true -- the
  one case where the body/test sequence and final values are a while's.
  `simulateLoop` no longer applies the separate `for`-style update to a
  do-while (it double-stepped the loop variable). A false entry test, a body
  with side effects, break/continue or a nested loop keep the loop as it is.

Cases: `check/t170_do_while.c` (body-first, continue->test, break, nesting)
and `check/t171_do_while_optimized.c` (a do-while and a while with the same
trip count both fold; `EMIT-NOT: op lessThan`).

### 7.10 `switch ... case`

**Done in `eaa54f6`.** C semantics: fallthrough unless `break`.

- parser: `switch ( expr ) { ... }`; the body is a FLAT compound statement
  with `CaseClause` markers (a null test is `default`). One block scope for
  the whole switch, and source order is fallthrough order.
- semantic: integer discriminant; case labels are integer constant
  expressions (literals, arithmetic, chars -- identifiers are rejected, as C
  requires); duplicate case/default checks. The body is one BREAKABLE
  context, while `continue` still needs an enclosing loop.
- generator: evaluate the discriminant once, compare and jump to the matching
  case, emit the cases in source order, and place `break` targets at the end;
  `continue` is inherited from the enclosing loop. The body's block scope
  is entered explicitly, so a declaration at the switch's flat level is
  visible to the cases.
- optimizer: the body is analysed `isUnsure` (like an unknown `if`), so a
  value is not folded to whichever case was analysed last; `CaseClause`
  analysis; `cloneAST` / scope / collect lists know `discriminant`;
  `replaceNode` replaces the discriminant (an inlined parameter); `caseValue`
  is an ATTRIBUTE so a cloned switch keeps it; loops containing a switch are
  kept out of the deterministic loop optimizations, including `do-while`
  (`tryOptimizeDoWhile` checks `containsSwitch` too).

Cases: `check/t172_switch.c` (fallthrough, default in the middle, two labels
on one statement, case expressions, char case, continue-through-switch,
nested switches, inlined function with a switch);
`check/t173_switch_loop_nesting.c` (do-while containing a switch, a switch
case containing for/while/do-while, and while -> switch -> for); and five
negative cases (duplicate case, non-constant case, duplicate default, float
discriminant, continue outside a loop).

### 7.11 Constant switch folding

**Done in `e7a89be`.** A constant discriminant means one path.

`analyzeSwitchStatement` now, before the conservative whole-body analysis,
tries `foldConstantSwitch`:

- the discriminant must be a finite number (`bool` normalized to 0/1) with
  no side effects;
- the matching `CaseClause` (or `default`) is selected; if neither matches,
  the switch is removed;
- the statements from that label onward are moved into a new compound
  (fallthrough), stopping at a top-level `break` of this switch;
- the compound keeps the switch body's scope, so the moved statements'
  symbols still resolve;
- the fold is skipped when a declaration sits at the switch's FLAT level, or
  when a switch-owned `break` is nested inside another statement (it cannot
  be removed without a goto). Nested loops/switches are kept whole; their
  breaks are theirs.

The generator now enters the switch body's scope explicitly, so a flat-level
declaration is visible to the cases (it used to fail with `Could not get
symbol t`).

Cases: `check/t174_switch_const_fold.c` (a top-level constant switch folds
to `print 5`; `while ... switch(0)` folds to `print 3`; `EMIT-NOT: op
lessThan`) and `check/t175_switch_no_fold.c` (a conditional break and a flat
declaration keep the switch; a declaration inside a case block folds;
outputs `1 5 7`; §7.12 extended it to `1 5 7 3`).

### 7.12 Switch-aware loop simulation

**Done in `bb6bcd3`.** `switch (i)` can now be optimized per simulation
round.

`analyzeSwitchStatement` first tries the constant fold; while a loop is being
simulated it then calls `simulateSwitch` (non-mutating), which:

- evaluates the discriminant in the current round (the loop variable and every
  other loop-written variable have been seeded with their pre-loop constants);
- picks the matching `CaseClause`, else `default`;
- analyses only the statements from that label onward, stopping at a top-level
  `break` that belongs to the switch (fallthrough is therefore preserved).

The safe subset is `canSimulateSwitch`: no declaration at the switch's flat
level and no nested loop/switch, `break`, `continue` or `return` inside a case
statement. `containsUnsafeSwitch` keeps a loop containing anything else out of
the deterministic optimizer as before; the `do-while` and endless-loop
optimizers remain guarded by `containsSwitch`.

Because a switch body is analysed conservatively as "unsure", it drops the
constants of every variable it writes. `analyzeWhileStatement` therefore
snapshots those pre-loop values (only loop-written names) before the body
analysis, and `simulateLoop` seeds them (and lifts their `canOptimize` mark)
for the simulation. A switch may step the loop variable by a different amount
on each case, so these loops are simulated with `MAX_OPTIMIZE_ITERATIONS` and
stop on the test rather than on a static update step.

Two pre-existing correctness problems surfaced with the new guard:

- a condition that evaluated from a stale loop-written value used to turn one
  branch of an enclosing `unsure` region into the definite path
  (`switch (i) { case 1: if (i == 1) q = q + 1; }` folded `q` to 1). An
  enclosing unsure region now stays unsure for `if` branches;
- a write in an unsure region is never folded; it invalidates the stale
  constant instead.

Cases: `check/t176_switch_loop_sim.c` (uniform step, non-uniform step, and a
fallthrough accumulator: outputs `3 3 4 221`; `EMIT-NOT: op lessThan`) and
`check/t175_switch_no_fold.c` (now also runs the conditional-break switch
inside a loop: `1 5 7 3`).

### 7.13 Encoded switch jump table

**Done in `f84b829`.** A dense, non-constant switch now dispatches
through an encoded table instead of a comparison chain.

The case targets are line numbers, which are only known after layout, so
the table is filled by `InstructionReferrer` at output time:

- every value in `[minCase, maxCase]` gets one slot; a slot holds the
  target line number in base-57 digits, one digit plane per string;
- the referrer placed at a case label receives its final line number and
  writes one character into the plane string (`fromCharCode(35 + digit)`);
- `op sub idx disc min`, two bounds jumps, one `read` per plane, Horner's
  rule and one correction rebuild the address; `set @counter` jumps;
- fallthrough is unchanged: the table jumps to a case label and the bodies
  stay in source order. Missing values, out-of-range values and a missing
  `default` go to `default` / `switch_end`.

A referrer replaces exactly one character. That is load-bearing:
`Instruction.raw_replace` is a JavaScript string replacement, so a
multi-character value containing `$&`, `$'` or `$$` would be mangled; a
lone `$` is literal. The encoded set (35..91) contains `$`, and t177 is
placed past line 57 so the high plane and those characters are exercised.

Selection: v150+, at least 8 cases, `range <= 256` and
`range <= 2 * cases + 8`. Two digits cover 0..3248 (the default budget
is 1000); a larger `maxInstructions` uses three. Sparse ranges and older
targets keep the comparison chain. No memory block and no per-case
instruction are needed.

Cases: `t177_switch_encoded_table.c` (dense table, both planes, `$`/`&`),
`t178_switch_encoded_fallback.c` (a sparse range keeps the chain) and
`t179_switch_encoded_semantics.c` (default in the middle, fallthrough,
loop break/continue, nested switch).

### 7.14 Switch table pragma

**Done in `304611d`.** `#pragma optimize(switch_table[, off|auto|N])`:

- no argument: force the table even when the heuristic would not;
- `N`: force it and allow a case-value range of up to `N` (capped at 4096);
- `off`: never use it;
- `auto`: restore the heuristic.

The pragma only chooses the dispatch strategy; it never changes output.
Cases: `t180_switch_table_off.c` (a dense switch stays on the chain) and
`t181_switch_table_force.c` (a 3-case sparse switch is forced into a
table with a range limit).

### 7.15 `for (int i = ...)` scopes and switch side effects

**Done in `6c0c2a4`.**

`for (int i = ...)` is lowered to a compound with a synthesized `forinit`
scope. The loop variable and an accumulator declared before the loop live
in different scopes, so the switch-aware simulation now snapshots
pre-loop constants per declaring scope and seeds each scope's
`localConstants` table separately. `simulateLoop` saves every seeded scope
and `restoreLoopConstants` restores all of them when the loop is left
alone. This makes `for (int i = 0; i < 5; i++) switch (i) ... sum += ...`
fold to the constant `150` (and the `break` variant to `65`) while the
`while` form already did.

`hasSideEffects` now recurses into `SwitchStatement.body` (and
`DoWhileStatement`). Previously a `print` inside a switch was invisible to
the side-effect check, so an enclosing loop could be considered
side-effect-free and deleted. Cases t182–t184 cover fallthrough/break
accumulators, other for-init loop shapes, and the conservative
side-effecting/unsafe guards.

### 7.16 Shift operators

**Done in `37dca8e`.** The lexer already had `LEFT_SHIFT` / `RIGHT_SHIFT`
tokens and the generator already mapped `<<` / `>>` to `shl` / `shr`, but
the expression parser had no shift precedence level, so the tokens were
rejected. The lexer also matched only two-character operators, which split
`a <<= b` into `<<` and `=`.

- `parseShiftExpression` now sits between additive and relational
  precedence; both sides of a relational operator use it;
- `readOperator` tries three-character operators (`<<=`, `>>=`) before
  two-character ones;
- `t185_shift_operators.c` covers runtime and constant shifts, precedence
  with `+` and `<`, left associativity, compound assignments, unsigned
  values, a variable shift count, and `case 1 << 3`.

### 7.17 Run-local `static` and cross-run `persistent`

**Done in `b4ecba9`.**

`static` now explicitly means one processor pass; `persistent` is a new
storage duration that survives the implicit restart. The prologue resets
all static initialization tags (including file-scope statics); persistent
tags are left alone. Uninitialized static/persistent scalars, arrays and
structs are explicitly zeroed, and embedded-array initializers now sit
behind the same lifetime guard. Pointers are deliberately NOT zeroed:
Mindustry has no meaningful null address, so writing 0 to a pointer (or to
one half of its two-word representation) is not an initialization.
Non-pointer members of nested structs are still zeroed, and nested
aggregate initializers (`{{1, 2}, 3}`) now work; the crash there was
`TypeInfo.extractKth` returning a `MemberInfo` where a `TypeInfo` was
required. Ordinary globals are per-run: initialized
ones rerun their initializer, uninitialized ones are zeroed;
`extern`/remote are left to their owners, though an `extern` WITH an
initializer still performs that initializer on this side every run.

Functions containing static/persistent locals are hard-vetoed by the
inliner: a clone would otherwise own a separate object per call site.
Explicit `inline` cannot override that.

The test runner accepts `// RUNS: N`: after `end()` it restarts at pc 0
while preserving registers/memory, so cross-run behavior is testable.
`stop()` still halts permanently. Cases: t186 (static local/global ->
`2 1` twice), t187 (persistent local/global/uninitialized -> `2 1 0` then
`4 2 1`), t188 (static/persistent arrays and structs, ordinary globals),
t189 (`extern` with/without an initializer), and t190 (nested struct
initialization, pointer members skipped while non-pointer members zero).

### 7.18 `char` is a number; `string_t` is the native string

The old dialect used `char` as the name of Mindustry's 1-cell string value.
That made `char c = 'A'` impossible and left `char*` without a real C meaning.
The two are now separate:

- `char` is a one-cell character/number; `'A'` is 65, `char c = 65` works,
  `char[]` is a numeric array and `char*` is an ordinary block+offset pointer.
- `char a[] = "hi"` expands to `{'h','i',0}`; `sizeof("hi")` is 3.
- `string_t` is the native one-cell Mindustry string. String literals are
  `string_t`; `s[i]` yields a `char`, `sensor s @size` is its length.
- A literal is materialised as a hidden, traditional-memory `const char[]` only
  when a `const char*` needs an address. `const char* p = "hi"`, a matching
  function argument and `return "hi"` all use that path. `char* p = "hi"` is
  refused because the text is read-only; `char a[] = "hi"` is the mutable copy.
- `string_t` and `char*` do not convert implicitly. `include/string.h` adds a
  length-bounded read-only `string_view`, `sv_at`/`sv_len`/`sv_print`, and
  `concat_to_message`. A message board's length is `sensor m @bufferSize`
  (not `@size`), and overwriting the board invalidates old views.
- `string_t` indexing, `@size`, `@bufferSize`, reading a string by index,
  `printchar`, `format` and the character-level view helpers require v150+.
  A lower target gets a compile-time refusal (or `concat_print` for output-only
  concatenation).
- Transitional entry: `#pragma legacy_char_string` (or the compiler
  `legacyCharString` attribute) makes the lexer read `char` as `string_t`, so
  old `char s = "..."` sources keep compiling. It is a mode switch, not a
  second meaning for `char`; new code should migrate to `string_t`.

Cases: t191 (char literal/arithmetic/array/pointer/sizeof), t192 (`string_t`,
`string_view`, `@bufferSize`, concatenation), t193 (`const char*` assignment,
argument and return), t194 (`strlen`/`strcpy`/`strcat`/`strcmp` on real
`char*` buffers), t195 (`#pragma legacy_char_string`), plus negatives for
mutable `char*` from a literal, a too-small char array, scalar `char` from a
string, and the v149 gates. Existing string tests and samples were migrated
from `char` to `string_t`.

### 7.19 Integral builtins do not need a second `floor`

The first item taken from the 01 AST/semantic-layer optimization notes is A3:

- `floor`/`ceil` always return an integer, and `abs`/`min`/`max` do when all
  their arguments are integer-typed (or `bool`).
- The generator's builtin handlers now return an `IntRet` for those shapes,
  and the declaration conversion skips `implicitFloorRaw` when the initializer
  is one of them. `sqrt`, `pow`, `rand`, `sin`, ... deliberately keep their
  `floor`.
- Example: `int r = abs(a - b);` with integer `a`, `b` emits `op abs r -4 x`
  instead of `op abs t -4 x; op floor r t null`.
- t196 asserts both the output and `EMIT-NOT: op floor/`.

The remaining 01 items are larger and are recorded here as candidates rather
than implemented in this pass: A1 array cost model, A2 formula/packed const
arrays, A4 loop budget, A5 alias-aware CSE, A6 error levels, A7 unused helper
pruning, A8 out-of-bounds policy, A9 version-gated representation selection.
They need calibration against real generated code before changing the default
layout or optimization budget.

### 7.20 Conditional evaluation order and `<stdbool.h>`

C requires `&&`/`||` to short-circuit and `?:` to evaluate only one branch. The
optimizer used to inline a call on the right of `&&`/`||` (or inside a `?:`
branch), moving its side effects out of the condition; `a && f()` therefore
called `f` even when `a` was false.

- `collectFunctionCallSites` now marks calls in a short-circuit RHS / `?:`
  branch as conditional and leaves them at the call site.
- The generator's purity test is a whitelist, and `?:` uses `select` only when
  both branches are pure; otherwise it emits a real branch.
- `emitShortCircuitLogical` reads member/subscript operands through `ExportRet`
  (it used to emit `set temp [object Object]`).
- `include/stdbool.h` is a compatibility header; `bool`/`true`/`false` remain
  compiler keywords.
- Cases: t197 (short-circuit, `?:`, runtime-true/false paths) and t198
  (`#include <stdbool.h>`).

### 7.21 `enum` and `typedef struct`

- Enum bodies are parsed for real: explicit values, auto-increment, anonymous
  enums, `typedef enum`, array sizes and switch labels. Enumerators are `int`
  constants in the surrounding scope; `enum Tag` is int-compatible. Enum
  constants survive the optimizer's per-round constant reset.
- `typedef struct { ... } Name;`, `typedef struct Tag { ... } Name;` and
  `typedef struct Tag Name;` parse the member list instead of skipping it.
  Anonymous structs get a stable generated tag; the struct is registered
  before the typedef alias. Self-referential, nested and pointer typedefs work.
- `sizeof(TypedefName)` now recognises typedef names as type starts.
- Cases: t199 (enum values/auto-increment/typedef/array size/switch), t200
  (anonymous/tagged/self-referential/nested/pointer typedef structs), plus
  negatives for a non-constant enumerator and an unknown member type.

### 7.22 `printf`, `assert`, `__FILE__` and `__LINE__`

- `printf` is a compiler builtin because user functions cannot be variadic.
  The format must be a literal. On v150+ it becomes one `print` with `{n}`
  placeholders plus one `format` per runtime argument. Below v150 it becomes a
  sequence of `print` instructions; Mindustry's `print` has no terminator, so
  the pieces still concatenate. `%d/%i/%u/%f/%s/%%` are supported; a runtime
  format or an unsupported conversion is a clean error.
- Flags, width and precision are applied at compile time for constants
  (`%2d`, `%02d`, `%+d`, `%.2f`, `%5s`, `%-5s`, ...) and at run time for
  values: simple integer width is inlined, while complex integer, float (with
  explicit precision) and v150+ string forms use the `__printf_*` helpers.
  `%f` width without precision and runtime `%s` width/precision below v150 are
  clean errors.
- `assert(expr)` evaluates once, skips the failure block when true, and on
  failure prints a source-line message and stops the processor. `NDEBUG` is
  not applied yet.
- `__FILE__` (currently `<source>`) and `__LINE__` are predefined lexer values.
- Compatibility headers `include/stdio.h` and `include/assert.h` exist for
  portable sources; `assert` itself is the builtin, not a libc function.
- Cases: t201 (printf), t202 (true assert and predefined macros), t203 (failed
  assert stops), t214 (target 148 stdio and multi-print printf), t215 (constant
  flags/width/precision), t218 (runtime integer fields), t219 (runtime float
  fields), t220 (runtime string fields), t221 (runtime integer/float at 148);
  negatives for a runtime printf format, width without precision and `%s` below
  v150.

### 7.23 Union layout: memory for multi-member unions

- All union members start at offset 0; `sizeof(union)` is the largest member
  size. Nested structs, arrays and unions inside a union use that same
  overlapping region.
- A union with more than one member is forced into memory. Register structs
  give each member its own register, which cannot represent an overlap; a
  single-member union has nothing to alias and may keep the ordinary
  representation.
- Cross-representation reads are **value aliasing**, not C byte-level
  reinterpretation: mlog cells are doubles, so `union { int a; float b; }`
  does not produce the IEEE-754 bit pattern of `a`.
- Bitfields inside a union are refused for now (`Bitfields in a union are not
  supported yet`); they will follow once union storage has a shared register
  model. Cases: t204; negatives for union bitfields.
- Union copies/assignment work through the ordinary memory struct copy path.

### 7.24 Unsigned and signed bitfields

- Consecutive bitfields are packed LSB-first into one storage cell, up to
  **52 bits** per cell. A field that does not fit starts a new cell; a
  zero-width field ends the current cell; a non-bitfield member ends the group.
- Writes mask the value and clear/OR the target bits; reads shift and mask.
  `++`, `--` and compound assignments read-modify-write the storage cell.
  `&bitfield` is refused.
- The same access path works in register structs and in memory-backed structs
  (a struct embedding an array); memory bitfield structs use the synthetic
  `__bitsN` storage members.
- Signed fields sign-extend on read using a `select`; writes still mask to the
  declared width. 52-bit signed values are supported.
- Initializer lists pack fields into their shared storage cell in both register
  and memory structs; omitted fields stay zero (§7.40).
- Cases: t205 (register, widths, split at 52), t206 (memory), t207 (signed),
  t243 (bitfields in register struct arrays); negatives for width 53,
  address-of-bitfield and bitfields in a union.

### 7.25 Function prototypes, forward declarations and block scope

- A function may be declared before its definition (`int f(int);`) and called
  from there. A prototype and its definition share one signature-keyed entry
  and one mangled name, so they are not overloads of each other. Prototypes may
  repeat; two definitions with the same parameter types, or a return-type
  mismatch, are errors.
- A prototype that is never called may stay undefined. A call to a prototype
  with no definition is reported at the end of semantic analysis
  (`Function 'f' is declared but never defined`).
- `auto` function prototypes join the pattern entry; only the definition
  creates concrete versions. A prototype-only `auto` function does not expand.
- Prototypes are removed from the AST after semantic analysis: only definitions
  reach the optimizer and code generation, so a declaration is never mistaken
  for a second function.
- `struct P;` / `union P;` and `typedef struct P P;` create an incomplete type.
  A later definition fills the **same** `TypeInfo`, so pointers, typedef
  aliases and mutually referring structs keep their identity. Pointers to an
  incomplete type are fine; a by-value variable, member or `sizeof` on one is
  an error. Template structs (with `auto` members) follow the same rule.
- Block-scope declarations are supported: function prototypes, `struct`/`union`
  definitions and forwards, typedefs and enums. A local tag or typedef shadows
  an outer one and disappears with the block. A block-scope prototype may name
  a later global definition; otherwise calling it is the usual
  "declared but never defined" error.
- Nested function definitions remain an error — C allows declarations in a
  block, not definitions. C11 anonymous members such as
  `union { union { int a; int b }; int c }` are **not** supported and are not
  planned.
- Cases: t208 (prototypes, redundant declaration, overloads, uncalled
  prototype), t209 (`auto` prototype), t210 (mutual structs and typedef
  forwards), t211 (template struct forward), t212 (block-scope prototypes,
  local structs/typedefs/enums and shadowing). Negatives: called prototype
  without definition, duplicate definition, return-type mismatch, incomplete
  value, incomplete `sizeof`, block prototype without definition, nested
  function definition.

### 7.26 Enum types in struct/union members and function parameters

- Top-level enum definitions now live in the same source-ordered type list as
  structs and typedefs. A struct member can therefore use a tag that was
  declared before it, whether the enum was written as `enum Color { ... };`
  or as `enum Color { ... } someVariable;`.
- An enum declared inline in a member list
  (`struct S { enum Color { ... } c; };`) or anonymously
  (`struct S { enum { A, B } c; };`) is processed before that member's type is
  resolved.
- Enum-typed function parameters and return values already worked; they are
  covered by the same test. Typedef enum members work as before.
- Declaration order stays strict: using a tag before its enum is declared is
  still an error (`Unknown member type 'Color'`).
- Case: t213 (tagged, anonymous, inline, variable-declaration, typedef and
  union members; parameter and return value; local struct member). Negative:
  enum member before its definition.

### 7.27 Low-version `printf`, stdio and the no-memory byname error

- Below v150 there is no `format` instruction, so `printf` is lowered to a
  sequence of `print` instructions: literal chunks and runtime values in
  source order. Mindustry's `print` has no terminator, so the pieces
  concatenate on the message board; the simulator reports each `print`
  separately, which is a harness display choice.
- `%d/%i/%u/%f/%s/%%` work on every target. Runtime integer fields are
  formatted by inlined small-width code or `__printf_int`; runtime float fields
  require an explicit precision and use `__printf_float`; runtime `%s`
  width/precision uses `__printf_string` on v150+ only. Constant arguments
  continue to be formatted at compile time.
- `include/stdio.h`, `include/assert.h` and `include/stdbool.h` are usable
  below v150. `include/string.h` provides `strlen`/`strcpy`/`strcat`/`strcmp`
  over `char*` and `concat_print`; `string_view`, `concat_to_message`,
  `printchar`, `format`, string indexing and `@size`/`@bufferSize` remain
  v150+.
- With no memory block linked, the name-pointer pass used to run for every
  program and report a `byname` error below v150 even when the program had no
  pointer at all. It now runs for no-memory programs only when a name pointer
  was actually requested; the generator still reports a real memory
  requirement if one exists.
- `check.mjs` and `nomem.mjs` accept `// VERSION: 148`; `check.mjs` also
  accepts `EXPECT-LINE:` and `CONCAT` (compare the print buffer without the
  simulator's per-print newlines).
- Cases: t214 (148 stdio, multi-print printf, constant `%02d`, no `format`
  instruction), t215 (constant flags/width/precision), t218–t220 (runtime
  integer/float/string fields), t221 (integer/float fields at 148),
  `nomem/low_version_stdio.c`; negatives for `%f` width without precision and
  `%s` fields below v150.

### 7.28 Nominal pointers, extension support and removal of volatile output casts

- `ulocate` and `ucontrol` output parameters are now written only as `&x`.
  The old `(volatile T*)x` / `(volatile T*)(&x)` output spelling is removed
  and reports `(volatile T*) output parameters were removed; use '&x' instead`.
  `(volatile T)` value casts remain unchanged.
- The `ulocate` handler no longer contains the dead `fromCast` branch. Both
  `&x` and memory-backed outputs go through `CodeGenerator.nominalPointerOperand`:
  a name is passed directly when possible, otherwise a temporary receives the
  instruction's output and `after` writes it back through the real pointer.
  A `null` output now stays `null` instead of generating a pointer write.
- JS extensions can declare `nominalPointers: number[]` in their
  `addinFunctionInfo`. The index may be beyond `parameters.length` for an
  optional output argument (use `hasVarArgs: true`). Both address-use analyses
  (`SemanticAnalyzer.collectAddressUses` and
  `Optimizer.markBuiltinOutputTargets`) consult that metadata, so `&x` reaches
  the target as a register name when possible instead of forcing memory.
- Extension handlers use `cg.nominalPointerOperand(arg)` and get
  `{operand, before, after}`. `include/nomtest.js` is the test extension used
  by t217; it emits `set <operand> <value>`.
- In-repo examples and practices were migrated from `(volatile T*)` output
  casts to `&x`; `archon.js` keeps its original return-value design.
- Cases: t216 (148 `ulocate`/`ucontrol` with `&x`), t217
  (`nominalPointers` extension), `nomem/outparam_low_version.c`,
  `nomem/nominal_pointer_extension.c` (148, no memory). Negatives: ulocate and
  ucontrol volatile output casts.

### 7.29 Runtime `printf` width and precision

- Runtime integer width with no flags or precision is inlined: sign, digit
  count, padding loop, print. The inline form is ~6–15 instructions and avoids
  the helper call overhead for the common `%Nd` case.
- Other runtime forms use registered helpers:
  - `__printf_int(value, spec)` for flags/precision;
  - `__printf_float(value, spec)` for explicit precision (and width);
  - `__printf_string(value, spec)` for v150+ string width/precision.
  The spec packs width (low 8 bits), precision+1 (next 8 bits; 0 = none) and
  flags (left/zero/plus/space).
- Helpers are `addFunction(..., scope=null, specialBuiltin=true,
  removable=true)`. A call costs `parameter count + 5` instructions and is
  emitted only when used. This is why simple integer width is inlined while
  float/string formatting shares one body.
- `%f` with width but no precision is a clean error; `%s` width/precision below
  v150 is a clean error. Constant arguments continue to be folded at compile
  time.
- `check.mjs` accepts `CONCAT` to compare the print buffer without the
  simulator's per-print newline, which is what makes padded runtime output
  testable.
- Cases: t218 (runtime integer fields), t219 (runtime float fields), t220
  (runtime string fields at v154), t221 (integer/float at 148). Negatives:
  `%f` width without precision and `%s` fields below v150.

### 7.30 C99 compatibility headers and declaration touches

- Added `stddef.h`, `stdint.h`, `limits.h`, `float.h`, `ctype.h`, `stdlib.h`,
  `inttypes.h`, `iso646.h`, `stdalign.h`, `stdnoreturn.h` and `errno.h`.
  `stdlib.h` covers atoi/atol/strtol/strtoul, div/ldiv, exit/abort and srand;
  `strtol` accepts but does not write `endptr` yet. `qsort`/`bsearch`/`malloc`
  remain out of scope.
- `string.h` gained strncpy/strncat/strncmp/strchr/strrchr/strstr/memcmp/
  memmove/memset; `memory.h` and `string.h` share a memset guard.
- `math.h` gained constants and fabs/fmin/fmax/round/trunc/fmod/log/exp/log10/
  isnan/isinf/isfinite. `assert.h` honours `NDEBUG`; `stdio.h` gains EOF and
  v150+ putchar/puts.
- `_Static_assert`/`static_assert` work at file and block scope and fold
  `sizeof`, comparison and logical operators. `__func__` resolves lazily to the
  current function name. `restrict` is accepted and ignored.
- `cloneAST` now copies an `AsmStatement`'s `code`; inlining a function that
  contains `asm` no longer loses the instruction.
- Cases: t222 (headers and helper functions), t223 (NDEBUG), t224
  (`_Static_assert`, `__func__`, `restrict`); negative for a failed static
  assertion.
- Not done in this batch: designated initializers, standard compound literals,
  `#`/`##` and variadic macros, printf `%c/%x/%o`, `goto`, qsort/bsearch/malloc.

### 7.31 Designated initializers and macro operators

- Initializer lists accept C99 `.member = value` and `[constant] = value`.
  Semantic normalization maps them onto struct/array slots, zero-fills omitted
  slots (recursively for nested structs/arrays), and leaves ordinary positional
  lists unchanged. Unknown members, out-of-range indices, duplicate slots,
  nested designators and union designators are diagnosed (the last two are
  explicit current limits).
- `#define` recognises `...` and maps extra arguments to `__VA_ARGS__`.
  `#param` stringifies the raw argument, `##` removes surrounding whitespace and
  pastes tokens, and normal parameters are macro-expanded before substitution
  (`XSTR(VERSION)` produces the expanded value). Function-like macro names
  without arguments are left as identifiers. Included headers share the
  variadic metadata.
- Cases: t225 (global/local struct and array designators), t226 (`STR`/`XSTR`,
  `CAT`/`CAT3`, `ADD` with `__VA_ARGS__`); negative for an unknown designated
  member.
- Compound literals remain the next item; their expression/storage semantics
  are not changed by this batch.

### 7.32 Standard compound literals

- `(type){...}` is parsed as a cast whose source is an initializer list, marked
  `isCompoundLiteral`; the old `(type)({...})` spelling is marked the same way.
  A bare `{...}` keeps its old `null_t` meaning.
- Scalar literals (`(int){3}`, `(float){...}`, pointer types) produce a value,
  converted exactly like an ordinary cast. `&(int){3}` first allocates a hidden
  object so the address is stable.
- Struct, union and array literals use a hidden `__compound_N` symbol in the
  current scope. Local objects get a function stack slot; file-scope objects get
  the same block/offset setup as a global declarator. The initializer is built
  with the existing initializer machinery and copied into the object when
  needed. `&(T){...}` forces a real memory object (`memoryVariantOf` for structs).
- Compound literals are postfix expressions: `(struct P){1,2}.y` and
  `(int[]){1,2,3}[1]` parse without extra parentheses. `sizeof` sees the target
  type, and an open array dimension is inferred from the initializer, including
  `[index]` designators.
- Designated initializers and compound literals share normalization:
  `(struct P){.y = 2}` and `(int[5]){[2] = 7}` zero-fill omitted slots.
- Inlining copies a cast's `typeNode`, `dataType` and compound-literal symbol, so
  an argument such as `f((struct P){1,2})` keeps the whole literal instead of
  collapsing to its first value.
- Cases: t227 (scalar/old spelling, register and memory structs, designated
  structs, arrays, direct postfix access, function arguments, address-of,
  `sizeof`, file-scope literals); negatives for multiple scalar values, an
  over-long array and an unknown designated member.
- Current limits: nested designators and union designators (also rejected for
  declarations). Multidimensional array pointers (`int (*p)[N]`) and pointers to
  handle cells (`int (*p)[]`, including `&q.data` of register structs) are
  supported since the declarator type-op rework (t405–t415).

### 7.33 Extern array representation and compound array initializers

- An array declaration initialised by a compound literal
  (`int a[3] = (int[]){...}`, `int a[] = (int[]){...}`) now treats the literal
  as its initializer list. The declared array owns its storage; it is not an
  alias of the hidden compound object. The cast is still kept for pointer
  declarations and expression contexts.
- The normalizer runs before dimension deduction, validates element type and
  dimension count/length, transfers finite dimensions and infers open ones
  (including designator extent). It fixes the embedded/no-memory path, which
  previously saw a `CastExpression` and initialized nothing.
- `typeInfoFromTypeNode` builds a cast type structurally (base -> pointer
  levels -> array dimensions), so `(struct P[2][2])` and `(int *[2][2])` keep
  their real shapes. `getTypeNameFromTypeNode` also retains array dimensions on
  struct/union/enum names.
- `collectRemoteExportedNames` now exports each extern array's actual
  representation: `_block` / `_pos` for a memory array, element names for a
  register array, content names for lookup, and nothing for a runtime handle.
  Compile-time aliases (`int w[] = s;`) resolve to the root array for exports
  and for `remote()`; runtime handles do not.
- `extern` on an unbound array handle only warns: the handle stays local and
  volatile-like for optimisation, but cannot be externally element-addressed.
  `remote()` whose target is a handle is a compile error, and handle elements
  are not exported.
- `extern static` (run-local guard) and `persistent extern` (cross-run guard)
  are supported and tested; an extern initializer still runs at its position
  on every pass, while an extern without an initializer is left alone.
- Multidimensional register/lookup arrays are supported when their elements
  are single-cell; pointer/struct elements still need a memory-backed layout.
  Memory-backed multidimensional arrays and extern block/pos exports continue
  to work. `remote()` arrays remain one-dimensional.
- Cases: t228 (compound array initializers: fixed/open/extern, struct and
  pointer 2-D, designators), t229 (extern memory/register exports and handle
  suppression), t230 (alias remote resolution), t231 (extern lifetime
  combinations); negative tests for a remote handle target, compound length and
  element-type mismatches, and a register multidimensional layout; nomem n11
  (compound array initializer without a memory block).

### 7.34 Multidimensional local arrays and flat handles

- A multidimensional array is stored as one row-major flat sequence. Nested
  initializers and brace-elided flat initializers are normalized to the same
  element list for single-cell element types; `a[i][j]` is lowered to
  `a[i * dim1 + j]`, including 3-D and deeper.
- `embedded` and `encoded` arrays now accept multidimensional numeric layouts.
  `array("embedded_divided", {{...},{...}})` and the flat spelling both work;
  encoded arrays flatten nested numeric lists. Register/lookup arrays require
  single-cell elements (`pointer`/`struct`/`union` arrays need memory).
- `arrayLengthOf` now uses the product of all dimensions, and the layout cost
  uses the innermost element size rather than the whole array size. A flat 1D
  view type is used for array views, so handles and register layouts address
  the same row-major sequence.
- A handle is deliberately a 1D span. A multidimensional array can be passed
  to `int s[]` / `int s[N]` and indexed with `i * dim1 + j`; a fixed
  `int s[2][3]` parameter keeps its shape for nested subscripts. `lenof` of a
  1D flat parameter is the total element count; a fixed multidimensional
  parameter still answers its outermost dimension.
- The handle length field grew from 12 to 16 bits by reallocating the 52-bit
  cell: get/set remain 12 bits each, length is 16 bits (max 65535). The fourth
  12-bit field was the element size, which nothing ever read (the helper bakes
  its own stride); it now carries the SLICE START OFFSET, so a view of a memory
  array can reuse the root's helper. `handleTailOf` refuses field overflow
  instead of silently corrupting neighbouring fields.
- Encoded arrays remain constant tables and do not travel as writable handles.
  Multidimensional `remote()` arrays are covered separately in §7.35.
- Cases: t232 (embedded/encoded/memory nested and flat multidim access),
  t233 (flat and shaped handles over memory/embedded multidim arrays), nomem
  n12 (register multidim arrays without a memory block); negative for a
  multidimensional register array of struct elements.

### 7.35 Multidimensional remote arrays

- A remote array may now have multiple dimensions when its elements are
  single-cell. `remote int ru[2][3] = remote(...)` keeps the shape for nested
  subscripts and `lenof` (outermost dimension); `remote int ru[]` over a local
  multidimensional target is a flat 1D span whose `lenof` is the total element
  count.
- Nested subscripts on a remote array use the same row-major flattening as
  local arrays: `ru[i][j]` becomes `ru[i * dim1 + j]`, and the remote element
  name is the flat `<target>_<index>`.
- `collectRemoteExportedNames` exports flattened element names for extern
  multidimensional register arrays (`u_0 ... u_(total-1)`); memory arrays keep
  exporting block/pos, and runtime handles remain unexported.
- `lenof` for a remote array no longer decodes a local handle: shaped remote
  declarations use the outermost dimension, while a flat remote view uses the
  local target's total length (or an explicit remote size when the target is on
  another processor).
- Remote memory arrays are intentionally not implemented: stack addresses are
  local to a call, and global memory allocation/link numbers are not a stable
  cross-processor ABI. Remote element access therefore needs embedded/lookup
  (element names); explicit traditional/volatile targets are diagnosed.
- Cases: t234 (shaped and flat self-remote views, flat owner exports), t235
  (real peer with `int[2][3]` owner); negative for a remote multidimensional
  pointer-element array.

### 7.36 Complex-element arrays are memory-backed

- A register/lookup/encoded array uses one name/register per element or
  register component. Elements that the register layout cannot express
  (ordinary block/pos pointers, unions, arrays, structs containing those) are
  forced to the traditional memory layout instead of silently reading 0.
  Flat registry structs, byname pointers, bitfields and byname members are
  covered in §7.37, §7.38 and §7.41.
- Unsupported-element arrays automatically choose traditional memory, even
  when memory is available. An explicit `array("traditional", ...)` is
  accepted; an unsupported explicit register/lookup/encoded request is
  diagnosed.
- A no-memory program with an unsupported complex-element array is rejected
  with the existing "Cannot assign memory for symbol" diagnosis rather than
  silently degrading to registers.
- Single-cell elements (numeric, content, device, `string_t`) keep working in
  embedded/lookup/encoded arrays, including multidimensional layouts.
- Cases: t236 (struct and pointer arrays in memory, automatic and explicit);
  negatives for an ordinary pointer register array, pointer lookup, dynamic
  struct subscript and non-inline struct handle travel.

### 7.37 Arrays of byname pointers

- A `byname` pointer is one register holding a target name, so register arrays
  can store arrays of them. Automatic layout keeps these arrays in
  embedded_divided; explicit embedded_divided is accepted. Ordinary pointers
  (block/pos) and aggregates still force memory.
- DividedArrayRet returns NamePointerRet for these elements, including dynamic
  indexing: reads/writes use `read/write @this`, assignment copies the name
  register. ArrayHandleSlotRet handles the same element type for open handles.
- An explicit traditional layout for a byname pointer array is refused: the
  memory layout would need a separate name-pointer-in-memory representation.
- Case: t237 (automatic/explicit arrays, dereference, dynamic index, copy,
  open handle); negative for traditional layout.

### 7.38 Flat registry-struct register arrays

- A registry struct made of single-cell/nested-registry-struct members can be
  an element of an embedded_divided array. Elements are named
  `<array>_<index>.<member>`; nested structs recurse
  (`<array>_<index>.q.x`). Coordinate-like `struct { int x; int y; }` arrays
  work, including multidimensional register arrays with constant indices.
- Initialization writes each member directly (zero-filling omitted members);
  whole-element assignment copies member by member. Ordinary pointers, unions,
  arrays and memory-requiring structs still force memory; bitfields and
  `byname` members are register-capable (see §7.41).
- Dynamic subscripts of multi-register struct elements are covered in §7.39.
  Open-handle travel is still rejected with a clear diagnostic; let the call
  inline or use memory.
- Cases: t238 (1-D struct register array: member access, assignment, nested
  struct, zero fill, lenof/sizeof), t239 (multidimensional register struct
  array with constant indices), nomem n13; negative for non-inline handle
  travel.

### 7.39 Dynamic multi-register struct subscripts

- A dynamic subscript of a registry-struct register array is lowered per leaf:
  reads select the value of every leaf register into a temporary struct;
  writes select the NAME of every leaf register and use `write @this`.
  Whole-element assignment (`a[i] = a[j]`) copies member by member through
  those selected names.
- Constant subscripts keep the direct `<array>_<index>.<member>` path, so
  they remain the cheapest form.
- Open-handle travel for these arrays is implemented through the flat-slot
  cell helper: `slot = element * width + leaf`, with lazy per-leaf access on
  the handle fallback (see the array-helper integration section).
- Case: t240 (dynamic read/write/copy and nested struct access).

### 7.40 Complex struct members in array initializers

- Enum members and nested structs containing enums are ordinary single-cell
  registry members, so they work in embedded_divided struct arrays without a
  special case. t241 covers enum, nested struct+enum and typedef'd enum
  members, constant/dynamic subscripts and whole-element assignment.
- Structs containing an array, a union or an ordinary pointer member are not
  register-compatible and automatically use memory. t242 also exercises
  `byname`/bitfield members in the memory layout. Explicit embedded_divided is
  refused with the usual "needs single-cell elements" diagnostic (negative for
  an array-member struct).
- Memory-backed struct initializers are now layout-aware for bitfields: the
  fields are packed into their shared storage cell instead of being written as
  consecutive words. Omitted members are zeroed.
- A `byname` pointer member's memory form is its target name in one cell; the
  initializer now writes that name instead of the null `_block`/`_pos` pair.
  Extra braces around a scalar member (`{{byname(&x)}}`) are unwrapped too.
- Cases: t241 (enum/nested-enum register arrays), t242 (array/union/pointer/
  byname/bitfield members in memory); negative for explicit register layout of
  an array-member struct.

### 7.41 Bitfield and byname members in register struct arrays

- The register element layout now treats a bitfield storage cell (`__bitsN`) as
  one leaf and a `byname` pointer as one leaf. A struct is accepted when every
  leaf is one register; ordinary pointers (block/pos), arrays and unions still
  force memory.
- Initialization zeroes each `__bitsN` cell, packs supplied fields with
  `BitfieldRet`, and writes a `byname` member as a target name. Omitted fields
  stay zero. Extra braces around a scalar member are unwrapped.
- Constant subscripts keep the direct `<array>_<i>.__bitsN` / `<array>_<i>.p`
  path. Dynamic subscripts select the storage cell for bitfields (reads extract
  bits, writes do read-modify-write through the selected register name) and
  select the name register for `byname` members. Whole-element assignment
  copies the storage cells and name registers.
- Nested structs containing bitfields or `byname` members recurse with the same
  path, including dynamic access.
- Open-handle travel for multi-register struct arrays is still rejected; a
  single-register element does not change that rule yet.
- Cases: t243 (bitfields: initialization, constant/dynamic read/write/copy,
  mixed and nested structs), t244 (`byname` members: constant/dynamic
  dereference/assignment, copy, nested), nomem n14 (automatic register layout
  without memory).

### 7.42 Struct assignment through memory references

- `arr[i]` on a memory struct array is delivered as a reference (an address
  pair), but its static type is the element struct. Assigning a struct value to
  it must copy the CONTENTS to that address; converting the value to a pointer
  used to recurse (`RefPointerRet.set` -> `convertTo` -> `set`).
- `RefPointerRet.set` now detects a struct/union target and delegates to
  `copyStructToPointer`. A memory source (another element or a
  memory-implemented struct) is memcpy'd; a register-valued source writes each
  storage leaf at its offset, including nested structs and bitfield storage.
- Added a guard to the pointer retry path in `RefPointerRet.set` and
  `MemPointerRet.set`: if conversion does not produce a `PointerRet`, report
  the impossible assignment instead of retrying forever.
- The reverse direction (`reg = arr[i]`) passes the source representation to
  `copyStruct`, so it reads from the address pair instead of looking for
  nonexistent member registers. `*p = value` on a struct target uses the same
  content-copy path.
- Case: t245 (register value, compound literal, bare initializer list, element
  to element, element to register, and dereferenced struct pointer).

### 7.43 Remote register struct arrays

- A remote array element is now a set of leaf names, not one register.
  `RemoteStructRet` resolves each storage leaf to `<target>_<flatIndex>.<path>`;
  scalar members are `RemoteSlotRet`, visible bitfields are `BitfieldRet` over
  their `__bitsN` cell, nested structs recurse, and `byname` members become
  `RemoteNamePointerRet`.
- Constant subscripts use a compile-time leaf name. Dynamic subscripts select
  the COMPLETE leaf name per member (a suffix cannot be appended to a runtime
  string), so every leaf gets its own `select` chain.
- Whole-element reads materialize a local temporary struct; whole-element writes
  copy every storage leaf. Bitfield storage cells are copied once, not per
  visible field.
- Remote array element validation now uses `registerElementLayoutOf`: structs
  made of register leaves are accepted; ordinary pointers, arrays, unions and
  memory-requiring structs are rejected. This also applies to multidimensional
  remote arrays.
- Owner exports recurse over `structStorageLeafPathsOf(type)`, so a struct array
  publishes `<array>_<i>.x`, `.__bitsN`, `.p`, nested paths, and so on.
- Cases: t246 (real peer: scalar + bitfield + byname members), t247
  (multidimensional shaped view, dynamic index, whole-element copy); negative
  for a memory-requiring struct element.

### 7.44 Remote byname device checks

- A `byname` member of a remote struct is owner-relative by default: reading it
  returns a device-aware name pointer, and dereferencing uses
  `read/write <ownerDevice> <name>`. No `auto` marker or struct variant is
  needed: the container provides the device.
- Storing a name pointer into a remote `byname` member now compares the source
  device with the target element's device using `strictEqual`. This catches the
  common mistake of writing a local `byname(&x)` into another processor's
  struct.
- Default mismatch behavior writes `"remote device mismatch"` to `__error` and
  stops. `#pragma checkRemote(handler)` calls `handler` and then stops;
  `#pragma checkRemote()` disables the check.
- The check is emitted only for byname stores; reads/dereferences need no
  comparison because the device comes from the container.
- Cases: t248 (self-remote, check passes), t249 (real peer mismatch with
  handler), t250 (check disabled).

### 7.45 Persistent register-struct array zeroing

- `zeroLifetimeArray` used `element.set(0)` for every element. For a register
  struct that goes through `copyStruct`, which then reads members off the
  literal `0`, producing `set x.__bits0 0.__bits0` (or `0.x`) instead of
  zeroing the element.
- Register-struct elements now use `zeroRegisterMember` on the element base:
  visible bitfields are skipped, `__bitsN` storage cells and nested struct
  leaves are set to 0 directly. The element type is resolved to the innermost
  element so multidimensional arrays take the same path.
- This path matters when a `persistent`/`static` array is forced into the
  register layout, for example by `remote(@this, _data)` or an explicit
  `array("embedded_divided")`.
- Case: t251 (extern persistent 2-D struct array with bitfields, scalar and
  nested members; asserts no `0.<leaf>` and checks the direct zero stores).

### 7.46 Packed lookup structs and lookup handles

- A struct with exactly one storage leaf is a packed one-register value.
  `packedStructLookupCompatible()` accepts scalar leaves, `__bitsN` storage
  cells and nested versions of those; `byname` leaves are excluded because they
  need owner/device semantics.
- Lookup can now address such a struct directly: constant and dynamic elements
  use the content-name register as the packed cell. `PackedStructRet` resolves
  bitfields, nested structs and scalar leaves over that cell; whole-element
  reads/writes materialize or copy the packed value.
- `selectArrayImplementation` gets `lookupCapable`/`singleCell`: lookup is
  allowed for single-cell elements and one-register packed structs; encoded
  remains single-cell-only. Multi-register structs automatically fall back to
  `embedded_divided` when memory is unavailable.
- Explicit `array("embedded_lookup")` follows the same rule: one-register packed
  structs are accepted; multi-register structs are rejected.
- Lookup handle helpers no longer select the content-name list. They emit
  `lookup <category> __arrcontent __arridx`, `sensor __arrname __arrcontent
  @name`, then `read`/`write <device> __arrname`. This is O(1) per access and
  works for local and remote lookup arrays. Helper keys include category and
  device so different devices do not share the wrong helper.
- Later flat-slot integration made lookup tables valid slice roots too: the
  lookup layout stores element `i` at content id `i`, so the slice offset is
  added to `__arridx` before the lookup. `slice_of_lookup.c` moved from
  negative to positive coverage (t396/t398).
- Cases: t252 (lookup handle uses lookup/sensor; no select chain), t253
  (packed lookup struct, dynamic bitfield access), t254 (remote lookup packed
  struct), nomem n15 (automatic packed lookup without memory), nomem n16
  (multi-register struct falls back to divided); negative for explicit lookup
  of a multi-register struct.

### 7.47 Packed 4/8/16-bit header

- `include/packed.h` provides ordinary cell arrays plus bit accessors:
  4-bit values 13/cell, 8-bit 6/cell, 16-bit 3/cell. `MC_PACK*_DECL(name, n)`
  uses an enum constant so the array dimension is a compile-time constant
  (`MC_PACK*_WORDS(n)` alone cannot appear directly in an array dimension in
  this dialect).
- `mc_pack*_get`, `mc_pack*_get_signed` and `mc_pack*_set` operate on `int w[]`;
  `mc_pack*_cell_get`/`_set` operate on one packed cell, which is useful in a
  lookup-packed struct or a small fixed-size field.
- The accessors use ordinary array indexing, so they work with register, memory,
  remote and lookup group arrays. A lookup content name addresses one group,
  not one 4/8/16-bit element.
- This is a library fallback, not a native packed array: there is no `a[i]`
  lvalue, `&a[i]`, pointer arithmetic over elements, or automatic `int8_t`
  width semantics. `sizeof`/`lenof` describe cells, not packed elements.
- Cases: t255 (4/8/16-bit values, word counts, signed extraction, single-cell
  helpers), t256 (8-bit accessors over a lookup array).

### 7.48 Remote array bindings need remote()

- `array("...")` describes a LOCAL array's storage. It cannot provide the
  device and target name a remote array needs, so a declaration such as
  `remote int a[2] = array("embedded_lookup");` is now rejected. Previously it
  compiled and left an uninitialised handle (`g:.a`), which trapped at run time.
- The recommended form names both the target and the layout:
  `remote int a[N] = remote(dev, "g:.a", "embedded_lookup_block");` or, when
  the target is local, `remote int a[N] = remote(@this, target);`. The declaration
  is only a description/binding; it creates no local element storage or element
  registers. A string target additionally needs the explicit layout because the
  two processors must agree on the content table.
- Cases: t257 (string target + layout, no local `r_0` element symbols),
  negative `remote_array_local_layout.c` (local `array()` on a remote array).
- `remote(@this, name)` requires a separate local owner declaration. Using the
  declaration being defined as its own target is now rejected instead of
  retrying forever. `finalizeRemoteLinks()` snapshots the pending list for its
  two retry passes and reports bindings that are still unresolved; it no longer
  iterates an array that the retry appends to (which exhausted the JS heap).
- Cases: t258 (same-name target on a real other processor, synthesised
  `g:.safety_data`, no local element symbols), negative `remote_self_target.c`.

### 7.49 Structured diagnostics

- Every stage now emits the same diagnostic shape through
  `mindcDiagnostics.makeDiagnostic`: `severity`, `stage`, `code`, `message`,
  `range {start,end}`, `line`/`column` (compatibility), `endLine`/`endColumn`,
  and optional `related`, `hints`, `fix`, `details`. Token `index`/`length` is
  preserved where available.
- Parser diagnostics use human token names (`Expected ';', but found 'print'`,
  `end of file` instead of `EOF ''`). `expectToken` returns a missing-token
  placeholder instead of null, so an ordinary syntax error no longer becomes
  an internal parser stack trace. `Unexpected token in expression` became
  `Expected an expression, but found ...`.
- Semantic and codegen diagnostics normalize node/location input; known
  generation failures are reported without leaking a JS stack. `getAllErrors`
  sorts by position and removes duplicate stage/code/position/message entries,
  then attaches `sourceLine` and a caret from the lexer source.
  `runsim.simulate` exposes raw `diagnostics` alongside the legacy message
  strings.
- Parser expected-punctuation errors carry a `fix` (insert the missing
  character) and a hint. Repeated parser errors at the same token (for example
  several "expected ... at end of file" messages after an unterminated string)
  are collapsed to the first one.
- Duplicate variables/functions/types, function signature mismatches and
  function argument count/type errors carry `related` locations pointing at the
  earlier declaration.
- The negative runner accepts optional `CODE:`, `STAGE:`, `LINE:`, `COLUMN:`,
  `HINT:`, `RELATED:` and `FIX:` annotations. `parser_error_structured.c`
  checks code/stage/line/fix; `duplicate_variable_related.c` and
  `fn_arity_mismatch.c` check related declaration notes.
- Parser error recovery now preserves a partial Program when a declaration
  fails, reports a missing control-statement condition/body at the end of the
  header instead of at the enclosing `}` or EOF, and synchronizes to the next
  top-level declaration. Missing conditions produce one contextual diagnostic
  (`Expected a condition after 'if('`), not a cascade; `testers/tools/parser.mjs`
  checks that typedefs, globals and later functions survive. Still follow-up:
  broader `related` coverage for calls and member errors.

### 7.50 Automatic array cost model

- `#pragma optimize(array)` now actually selects a layout instead of always
  taking `traditional` whenever memory fits. `selectArrayImplementation` prices
  setup, constant accesses, dynamic accesses and the cells the traditional
  layout occupies; an explicit `array("...")` request still wins.
- The access counts come from a whole-program AST scan. Constant subscripts are
  charged separately because a traditional access still forms an address,
  while a register layout writes or reads one element register. The scan counts
  a multi-dimensional subscript once, not once per dimension.
- Automatic selection is deliberately conservative: arrays whose address is
  taken, that decay into a pointer, that are passed as an argument, that are
  `extern`/`remote`, or that are parameters keep the layout semantic analysis
  already committed to. A register choice also skips memory allocation, which
  is what makes the cost model more than an instruction-count exercise.
- Cases: t259 (a written-and-runtime-indexed array chooses the register layout
  and leaves no `_block`/`_pos` pair; an explicit `array("traditional")` still
  keeps memory).

### 7.51 Product-level peepholes before line numbering

- `mindcMlog.js` is the first pass that looks at the generated mlog rather than
  the AST. It runs inside `Compiler.compile()` after code generation and
  BEFORE `Instruction.output()`, while jump targets are still
  `InstructionReferrer` objects. That ordering is what makes instruction
  removal safe: line numbers and switch-table digits are registered again
  afterwards.
- The pass flattens ordinary groups but keeps `noLineCount` groups opaque. It
  records each numeric group-relative referrer, applies the peepholes, then
  rewrites those numbers against the final line layout.
- It only optimises barrier-free straight-line runs. Side effects, jumps,
  unresolved `{placeholders}`, `@counter` writes/reads, and unknown opcodes
  stop a run.
- B4: an encoded access ends with `op sub t t <offset>`. When the next
  instruction is `op add/sub r t <constant>`, a comparison `op <cmp> r t C`,
  or a direct `jump`/`select` comparison and `t` has no other reader, the
  correction is folded into that constant and the `sub` disappears.
- B3 (conservative): pure writes to generated `__...` / `__tempsym...`
  temporaries that nothing in the whole program reads are removed. User
  variables, memory cells, `@` registers and referrer targets are never
  removed.
- CSE is limited to deterministic `op` / `select` / `lookup` / `getlink`
  expressions. `read` and `sensor` are deliberately excluded: another
  processor can change memory or a sensor's subject between two instructions.
- Cases: t260 asserts that the arithmetic encoded correction is folded
  (`op add ... -34`); t263 asserts the comparison form (`op lessThan ... 44`);
  t261 asserts that an inlined call's now-unused name-pointer temporary is not
  emitted. t118 keeps `use` out of line because that construction is exactly
  what the dead-temporary pass removes.

### 7.52 Arithmetic-progression constant arrays

- `const int a[] = {78,79,80,...}` is `78 + i`, not a base-57 string table.
  The optimizer marks the layout it chose automatically
  (`arrayImplementationAuto`), and the generator checks the initial values with
  `linearArrayFormula`.
- The formula is exact for integer values: `step === 1` emits one `op add`,
  `base === 0` emits one `op mul`, a constant/zero-step formula emits one
  `set`, and the general case emits `mul` + `add`.
- An explicit `array("encoded", ...)` is deliberately NOT rewritten: t30
  asserts that a named encoded array really produces a string table. This is
  the same distinction as `array("...")` winning over the cost model.
- Case: t262 uses `{78..90}` (step 1) and `{2,5,8,11,14}` (base and step) and
  asserts no `read "...` table access remains.

### 7.53 Quadratic and packed constant arrays

- `polynomialArrayFormula` extends the same idea to degree-2 integer
  sequences. With a constant second difference `2q`, values are
  `base + i * (first - q) + q * i * i`; an odd second difference is rejected
  because its closed form needs an inexact division.
- `packedArrayConstant` stores `value - min` in `ceil(log2(max-min+1))` bits.
  When `length * bits <= 53`, the whole array is one safe integer; a dynamic
  read is `mul` (index * bits), `shr`, `and` and an optional `add min`.
- `compactConstantArrayPlan` compares the estimated formula/bitmask cost with
  the table cost and only replaces a compiler-chosen `encoded` layout when it
  is cheaper. Explicit `array("encoded", ...)` still bypasses this path.
- Case: t264 uses `{0,1,4,9,16}` (one `mul`) and five 8-bit values packed into
  one integer, and checks the extracted value at index 4.

### 7.54 Integral facts and redundant `floor`

- The generator now has a small integral lattice in
  `isIntegralExpression`: integer-typed expressions, integer literals, integer
  arithmetic/bitwise operations, comparisons, conditionals, casts, and
  `floor`/`ceil`/`round`/`abs`/`min`/`max` over integral arguments.
- Ordinary division is deliberately outside the lattice because the VM's
  `div` is floating point; only division by literal ±1 is exact. This keeps
  `7 / 2` truncating to 3 instead of becoming 3.5.
- `convertCastValue` and `applyFloor` consult the lattice, so an explicit cast
  from an integral float-typed expression no longer emits `op floor`.
- B5 also runs in `mindcMlog`: a block-local dataflow tracks integral registers
  and removes `op floor/ceil/round t t null` when `t` is already integral.
- Case: t265 checks `max(int,int) * 1.0` and division by 1 need no floor;
  t10/t157 continue to protect ordinary integer division.

### 7.55 Known-building pointer reads

- A global array whose whole allocation stays inside one memory block carries
  an optional `buildingAlias` on its pointer (`RefPointerRet`). This is a
  cached fact, not a change to the pointer ABI: `_block` is still the numeric
  block id.
- Scalar reads/writes with a valid alias emit `read target bank pos` /
  `write value bank pos` directly, skipping `getlink __curb ...`.
- The alias is propagated through pointer offsets and into the resulting
  `MemoryRefRet`, so `a[i]` keeps the fast path. It is only assigned when
  `memoryLocation.position + symbol.size <= block.size`, so stepping within
  the array cannot cross into another block.
- Arrays that cross blocks, stack arrays whose block is runtime-dependent, and
  pointer variables whose target is unknown keep the old `getlink` path.
- This was stage 1 of the broader pointer work: register pointers can later hold
  a building directly, with serialization only at memory/remote boundaries.
- Stage 2 is now applied to the same safe set of arrays: `a_block` itself holds
  the building (`set a_block bank1`), and stepping inside the array is a plain
  offset add. The array is kept on the numeric ABI whenever it escapes:
  function arguments (including function-pointer calls), `veccpy`/`vecalias`,
  array assignment, alias targets and extern arrays.
- Address-taking is now allowed: `&a[i]` is a building-backed temporary, and a
  pointer declaration such as `int *p = &a[i];` serializes its block through
  `bank1_id` when the value enters the numeric pointer-variable ABI. The
  initializer scratch space is also given the building form, so it no longer
  overwrites `a_block` with a numeric id.
- Case: t266 checks a four-element global array with a runtime subscript; the
  emitted program contains `set a_block bank1`, direct `bank1` reads/writes and
  no `getlink __curb`. t267 checks `&a[1]` / `&a[0]` serialization: the array
  keeps its building, while `p_block`/`q_block` receive `bank1_id` and pointer
  dereferences still use `getlink`.

### 7.56 Shared pointers and program-level stable ids

- `shared` is an address-space qualifier on the pointee:
  `shared int *p` means the target lives in shared memory. It is orthogonal to
  `remote` (which says where the pointer itself is stored).
- Every configured memory block receives a compile-time `stableId` (declaration
  order + 1). This id is independent of the runtime `@links` order.
- Shared pointers keep a building in registers. When written to memory, the
  block half is the stable id; when read, a local select table maps the id back
  to this processor's building.
- `stableIdToBuilding`/`buildingToStableId` are select chains over the memory
  blocks, not memory tables. Small configurations emit them inline; from four
  memory blocks on (or with `#pragma optimize(shared_ids)`) the two chains are
  emitted once as `__sharedIdToBuilding` / `__sharedBuildingToId`, using fixed
  registers. `#pragma optimize(shared_ids, off|auto)` chooses a mode explicitly.
  t290 covers both directions.
- `MemPointerRet` performs the shared serialization/deserialization for
  pointer-valued memory slots. A shared pointer read resolves the id once and
  then dereferences the local building directly, without `getlink`.
- Case: t268 stores `&data[2]` in a `shared int *volatile` slot and reads it
  back; the slot contains stable id 1 (not `bank1_id`), the reader selects
  `bank1`, and no `getlink __curb` remains.
- The four block-chain cells are unchanged: slots 0/1 keep the local link ids
  used by ordinary pointers. Program-level neighbour ids are kept in
  `__mc_prevstable_N` / `__mc_nextstable_N` registers so the local chain does
  not pay for shared ABI support and the four reserved cells stay compatible.
- t269 runs two processors over the same memory block with an INTERLEAVE
  handshake: the peer publishes `&shared_data[1]` through a shared pointer
  slot and the main processor resolves stable id 1 back to its own bank1 and
  prints 42. t270 checks the stable neighbour registers.
- A `shared` pointer MEMBER is a building in registers and a stable id in
  memory. `RegistryStructRet.member` marks it building-backed so `*s.p` reads
  directly instead of running the building through `getlink`; `MemoryRefRet`
  serializes a building-backed source with `stableIdOfBlock` /
  `buildingToStableId`. t277 covers both forms locally.
- t278 runs the cross-processor case: the peer writes `q->p = &shared_data[1]`
  into a shared struct and the main processor resolves the member and prints
  `42 7`. The write emits stable id 1, not the peer's local link index.
- An aggregate array element keeps the array's fixed-storage building:
  `shared struct Big *p = &big_array[1]` is a building-backed pair, not the
  array's numeric `_block`. This also works with a run-time index. A shared
  pointer return and a shared pointer parameter carry the building itself
  (`__return_block` / parameter `_block`), so a value that passes through a
  call keeps its shareable representation. t288 (constant element), t289
  (scalar return) and t291 (dynamic aggregate return, parameter and slot)
  cover the paths.

### 7.57 Qualifier / complex-type test matrix

Tested combinations of `shared`, `remote` and `byname` with scalar, array,
struct and union types:

- `remote int *p` and `int *remote p` remain distinct; the existing t92/t104/t118
  tests still pass.
- `shared int *p = data` and `shared int *volatile slot = &data[i]` work:
  arrays decay with a known building alias, and the pointer slot uses a stable
  id.
- `shared struct Big *p = &big` and `shared union U *p = &u` now work: the
  fixed aggregate's address carries its building alias, the pointer keeps that
  building, and member access uses direct memory reads/writes. t272 covers both.
- `shared struct Big *p = &big_array[1]` works for a fixed global array, with a
  constant or run-time index. The element address carries the array's building
  and the shared pointer keeps it; a shared return/parameter preserves it as
  well. t288 and t291 cover the element, return, parameter and slot paths.
- `Big *byname p = byname(&big)` is correctly rejected: a name pointer can
  only name a single register, not a large memory aggregate.
  `negative/byname_of_memory_struct.c` covers the diagnostic.
- `int *byname p = byname(&data[2])` is correctly rejected: byname needs the
  address of a variable, not an array element.

Aggregate address formation (`&big`, `&array[i]` of a large struct) now carries
the fixed-storage building, so shared pointers to complex types reuse the same
stable-id slot path. t271 covers the array-decay case; `shared struct Big *p =
&big` and `shared union U *p = &u` are covered by t272, and aggregate array
elements by t288/t291.

A shared pointer to a LOCAL aggregate array element is still rejected: a local
array lives at a runtime stack-frame position, so there is no statically known
building to serialize. The refusal is an ordinary codegen diagnostic on the
initializer or assignment (`E_SHARED_POINTER_LOCAL_TARGET`), naming the local
array; `negative/shared_pointer_local_array_element*.c` cover both paths and
check that no internal compiler error is reported.

### 7.57.1 Memory block roles, shared storage and address spaces

- A configured memory block now has a `role`: `private` (the default) or
  `shared`. Only shared blocks receive a program-level `stableId`; private
  blocks have none. `MemoryManager` validates duplicate names, invalid sizes,
  duplicate/invalid stable ids, and a stable id on a private block.
- Allocation has two cursors. Stack frames, temporaries, private globals and
  ordinary objects use the private cursor; `shared` objects use the shared
  cursor. A private allocation never spills into a shared block, and a shared
  object never lands in a private one.
- Object-level `shared` selects the shared cursor: `shared int data[4]`,
  `shared struct S s`, and `shared int *shared slot` (the pointer object
  itself). `shared T *p` only marks the pointee; `p` stays private. Local
  shared objects and shared parameters are refused. `int *shared p` is refused
  when the pointee is ordinary: its stored value would not be portable.
- A shared pointer is still building-backed in registers and a stable id in
  memory. The new `buildingToLocalId`, `localIdToStableId` and
  `stableIdToLocalId` helpers cover the remaining address-space mappings.
- Ordinary pointers convert to shared pointers implicitly; the reverse needs
  an explicit cast. `shared` never converts to/from `byname`, `remote` or
  `near`, even with a cast. `isTypeCompatible` only applies the rule when one
  side is actually shared, so existing name/near/remote behaviour is unchanged.
- `(shared T*)memsp(bank, literal)` is folded at compile time: the landing
  block and slot are already known, so the result keeps the building directly
  and serialization later writes its stable id. A private landing block is a
  compile error; a run-time address is refused because its landing block is
  unknown; `memsp_near` is refused as a near/shared conflict.
- `copyObject`/`writeThrough`/`readThrough` handle a building-backed two-word
  slot directly. The old width-2 path always ran the slot address through the
  block chain, which called `getlink` on a building object.
- Tests: t268/t269/t271/t272/t277/t278/t288–t291 were migrated to explicit
  shared objects and shared slots; t330 covers both cast directions, t331
  covers `memsp` folding, t332 covers private/shared allocation separation.
  Negative tests cover a private landing, a dynamic `memsp`, `memsp_near`,
  shared→ordinary without a cast, shared↔name, and a shared slot with an
  ordinary target.

### 7.57.2 Shared-storage validation, visibility and `= noinit`

- `MemoryRefRet.address()` now carries the fixed building for a shared
  scalar/pointer slot too. `&sharedScalar` was previously refused as a
  run-time address because the fixed-location branch dropped the alias; t333
  covers the direct pointer and the shared slot.
- Pointer storage inside a shared object is validated recursively:
  struct/union members and array elements must point at shared memory.
  Ordinary pointers, `byname`/`byvaluename`/`near`/`remote` pointers,
  function pointers and `device` handles are rejected. t334/t335 cover the
  valid aggregate and pointer typedef; negatives cover each invalid shape.
- `shared` on a struct member or on an object typedef is rejected: a member
  has no storage of its own and a typedef has no object to place. The message
  points at the containing object.
- Shared accesses are now observable to the optimizer, like `remote`: a
  non-volatile shared write survives even when this program never reads it,
  and a dereference through a private `shared T *p` is not folded or hoisted.
  t336 pins the direct and pointer writes. Atomicity/ordering remains the
  developer's responsibility; a shared pointer slot is two cells and can tear
  without a handshake.
- `= noinit` is a special declarator initializer, not an expression:
  `int buf[64] = noinit;` skips zeroing, initializer lists and lifetime tags.
  Register arrays are included (the element writes are skipped). `const`,
  `extern`, function pointers and constant array layouts reject it. The
  optimizer treats a `noinit` object's value as unknown. t337/t338 and three
  negatives cover it.
- Invalid memory configurations are now normal diagnostics with
  `E_MEMORY_CONFIGURATION` instead of an exception escaping `new Compiler`;
  the worker and the test harness read them from the result object. Three
  negatives cover a private block with a stable id, duplicate stable ids and
  duplicate block names.
- `memsp` is now a single-block address: the literal/runtime offset is
  relative to the starting block and no longer walks into the next one.
  A literal past the block is a compile-time error; a run-time address that
  leaves the block is undefined. A pointer initialized/assigned from `memsp`
  is marked single-block, so `p[i]` only adds to the offset. t310/t311/t319
  were migrated and t339 pins the no-walk code shape.
- Private and shared blocks now have independent runtime chains (slots 0/1
  link only same-role neighbours) and independent base addresses (slot 3 is
  role-relative). A private stack frame cannot spill into shared memory any
  more; the test harness adds a second private block so recursion-heavy
  cases keep their previous stack budget. `(int)p` is role-relative and
  `valueToPointer` starts at the first block of the target type's role.
  t340 pins the two bases and a private int->pointer round-trip.
- An `auto` pointer member now also settles its address space: a shared
  instance forces the member to be a shared pointer, while a private instance
  keeps the name/memory choice. The struct-template variant key gains
  `shared`, the pattern's pointee is duplicated before the qualifier is
  added, and member expressions are re-typed after specialization so codegen
  writes a stable id rather than a local link id. t341 covers one struct used
  in both roles; the negative pins a shared instance pointed at private data.
- Shared blocks now write program-level stable ids into slots 0/1 instead of
  local link ids; both processors produce the same metadata for the same
  configuration. Private slots keep local ids. t342 pins the two-neighbour
  metadata.
- Startup zeroing now clears an aggregate's DATA cells, walking across a
  block boundary when needed, instead of writing through the extra
  `.__pointer` slot that `memoryRef()` names for an address-taken aggregate.
  The address initializer therefore survives the reset. A shared pointer to an
  object that straddles two blocks now starts at the first block's building
  (resolved with `getlink` from the live pair) and follows the shared chain;
  the former KNOWN-GAP `shared_pointer_straddling_object.c` became the
  positive t349, and `negative/shared_pointer_private_straddling_object.c`
  covers the private target that must still be refused.
- Address-taken aggregates now use their DATA cells as the object address. For
  an allocated object (global/static/compound literal) that is the live
  `X_block` / `X_pos` pair, which the startup code already writes; a local
  object still uses `X.__pointer` because the frame lays its storage out
  there. `StructRefRet.address()` also records the object so a shared-pointer
  conversion can still reject an object that straddles blocks instead of
  treating its block register as a run-time address. t346 pins a private
  straddling aggregate and a shared single-block one, poisoning both
  `.__pointer` slots before reading the data back. t343 still pins the
  zeroing shape.
- Shared pointer arithmetic across blocks is implemented (§7.67). An ordinary
  pointer to a straddling aggregate walks the private block chain; a shared
  pointer to one walks the shared stable-id chain, and a private target is
  still refused.
- A shared struct object no longer loses its `shared` qualifier when the same
  struct type was used privately first. Memory variants are keyed by the
  struct name AND its qualifiers, and pointer retargeting only matches the
  same qualified pointee. t345 covers `struct P p; shared struct P s;` with
  both objects' addresses taken.

### 7.57.3 Cross-program shared layout: manifest, fingerprint and checks

Two processors compile independently, so nothing in one compilation can prove
that the other placed the same shared objects on the same cells. The contract
is now a value instead of a convention.

- `Compiler.compile()` returns `layout`: the ABI-relevant half of the memory
  manager's allocation trace (`mindcSharedLayout.js`). It lists the shared
  blocks in declaration order (`stableId`, `size`) and every shared object in
  allocation order (`name`, `stableId`, `offset`, `size`, `initialized`).
  `hash` is a 16-hex FNV-1a pair over a canonical serialization.
- The hash is deliberately insensitive to block/object NAMES, private blocks
  and objects, `@links` order, and the target version. It is sensitive to
  shared block declaration order (bases accumulate in that order), stable ids,
  block sizes, and object order/offset/size. `testers/tools/layout.mjs` covers
  match, object order, block size, stable id, straddling objects, missing
  objects and block declaration order.
- `shared extern` marks the non-owner. It still reserves the same offset, but
  the manifest records `initialized: false`, and the pairing tool warns when
  both programs initialize the same shared object. `initialized` is excluded
  from the hash: an owner and a non-owner must have the same layout.
- `#pragma shared_layout("hash")` pins the fingerprint in the source. A stale
  hash is `E_SHARED_LAYOUT` at compile time, with the actual and expected
  hashes in the message. t356 pins a good hash; the negative suite covers a
  stale one.
- `#pragma checkShared` emits a startup check that reads slot 2 of every
  configured shared block and stops with `__error` if the linked block is
  smaller than the compiled size. This catches a device that is smaller than
  the build configuration; the build-time manifest catches two programs whose
  configurations disagree. t357 covers the positive path.
- Build-time verifier: `node testers/tools/layout.mjs --check a.c b.c` compiles
  two real programs against the first one's memory configuration, reports
  manifest problems and prints both hashes. It is the tool a build script
  should run before deploying a producer/consumer pair.
- The address-through-pointer cache `X.__pointer` stays in PRIVATE memory for
  a shared aggregate. It holds this processor's local link id, and putting it
  in the shared cursor would make the ABI depend on whether a program took the
  address of the object. t345 now pins `sdata.__pointer` in a private block.

### 7.57.4 `memcpy` across address spaces

`memcpy` used to assume both operands lived on the ordinary link chain: the
helper began with `getlink` and, at a block boundary, followed slot 1 with
another `getlink`. A shared operand stores a program-level stable id there, so
the copy either landed in the wrong building or resolved to `null`.

- The helper family is now parameterized by how each side reaches its next
  block: `ordinary` (`getlink` on slot 1), `shared` (map the stable id back to
  a building, trap with `"shared pointer out of range"` when it is absent), or
  `near` (no chain at all). Names are `__memcpy`, `__memcpyNearFar`,
  `__memcpySharedShared`, ...; the pre-existing ordinary/near names are
  unchanged.
- Shared operands pass STABLE ids. A building-backed shared pointer is
  serialized at the call site: a statically known building becomes a constant
  id, a run-time building uses `buildingToStableId`; a shared pointer already
  stored in memory already holds the id. A shared OBJECT (`shared struct`,
  `shared int[]`) stores a local link id in `_block`, so it is converted with
  `localIdToStableId` first.
- Mixed copies work in both directions. `s1 = src` where `s1` is shared and
  `src` private-private uses `__memcpyFarShared`; `p2 = s1` uses
  `__memcpySharedFar`; the shared half and the private half may cross their
  own block boundaries independently.
- Struct assignment reaches the same helpers when both sides are
  memory-implemented; the t352 pointer-member path still steps each member
  through the shared walker instead (a register source has no contiguous
  image).
- The boundary test exposed a one-cell gap in the old walker condition: after
  the copy loop incremented `pos`, it wrapped when `pos == capacity - 1`, so
  the last cell of every block was skipped. A copy that touches shared memory
  now uses `<=` (the last valid position still fits; only `pos == capacity`
  wraps). Ordinary/ordinary copies keep the old `lessThan` form byte for byte;
  t358/t360 pin the fixed edge on the new paths.
- t358 checks a shared/shared copy that uses bank2 15 and continues at bank3 4;
  t359 checks a straddling struct through both mixed and shared helpers; t360
  checks a shared source and a private destination crossing two chains at once.

### 7.57.5 Array handles over shared arrays

An array with no address of its own travels as a HANDLE: one packed register
holding the get/set helper entry points, a length and a slice offset. The
helper body is built once for the array, so it has to walk the right chain.

- Same-program handles over a shared array now use `__sharedPointerForward`
  instead of `__pointerForward`. A fixed shared array's `_block` is a local
  link id, so the helper resolves it to a building with `getlink` first; the
  walker then follows the stable-id chain for the next block.
- Previously the ordinary walker read slot 1 (a stable id) and resolved it with
  `getlink` against the local link order. That happened to work in the natural
  order and failed under `LINK-ORDER: reverse`, where stable id 2 is the first
  linked block. t361 slices across bank2 15 into bank3 with reversed links.
- A handle stored in shared memory is refused:
  `shared int h[];` has width 1, and its helper entry points are line numbers
  local to one program. Another processor would jump to unrelated
  instructions. Fixed shared arrays (`shared int a[16]`) are unaffected; only
  the open/handle form is rejected. `shared_array_handle_storage.c` covers it.

### 7.57.6 Shared `auto` members, recursively

`auto` makes a struct a pattern: an instance decides each member's
representation. A shared instance always means "shared pointer" for every
`auto` member, but the first pass only found a symbol whose OWN type was the
template.

- `sharedSpecializeType` walks the object type: arrays recurse into their
  element, structs/unions into their members. A nested template struct is
  replaced by its shared variant, and the containing struct keeps the new
  member type. Pointers are left alone: their target address space belongs to
  the pointer type, not to the containing object.
- `shared struct Node arr[2]` and a non-template `Outer { Inner inner; }`
  (where `Inner` is the template) now resolve instead of failing with
  "an 'auto' pointer member ... has no decided address space yet". t362 and
  t363 cover the array and nested cases.
- Function-pointer signatures that name a template struct are still refused
  (`shared_auto_function_pointer.c`): a pointer carries only a line number.
  An `auto` parameter is still refused under `#pragma overload(none)`
  (`auto_parameter_without_overload.c`); the overload path itself is
  unchanged.

### 7.57.7 Two-cell slots and `noinit` coverage

- A shared pointer slot is TWO cells (block half + position half). They can
  straddle a block boundary and are written one after the other, so a reader
  that looks without synchronisation can see a torn pair. The language does
  not make the pair atomic; the program has to use a handshake. t364 publishes
  a pointer through a slot at bank2 15 + bank3 4, raises a volatile flag after
  both cells are written, and the consumer waits for it. The consumer's links
  are reversed, so the stable id is also resolved against the other order.
  There is deliberately no test that tears on purpose: tearing is a program
  error, not a behaviour to pin.
- `= noinit` already excludes an array from constant folding
  (`Optimizer.isFoldableArray`) and an encoded array is only a candidate for a
  `const` initializer. t365 runs `#pragma optimize(array)` over a noinit array
  and pins that the layout is not `encoded`; no new rule was needed.

### 7.58 `byname` is the user-facing name packet

- `byname` stays one language concept. The representation is chosen from the
  pointee:
  - single register -> one-name `NamePointerRet`;
  - register struct (recursively, including nested register structs) -> one name
    per scalar leaf, `NameStructPointerRet`;
  - non-flat/memory aggregate -> rejected.
- The optimizer's name-pointer analysis now classifies a nameable aggregate
  address as `aggregate`, allows it only for an explicit `byname` request, and
  does not disqualify `p->member` for that case.
- The generator's `structNamePointerAllowed` takes an `explicit` flag: an
  explicit `byname` bypasses the `#pragma optimize(struct_pointer)` requirement
  but still requires the nameable shape. The pragma path is unchanged.
- Case: t273 uses `struct S { device d; string_t s; int n; }` through
  `S *byname p = byname(&x)` and writes/reads all three leaf kinds.
- Case: t275 uses `struct Outer { Inner in; int z; }` and expands the packet to
  `p.in.x`, `p.in.d`, `p.z`; nested leaves recurse in initialization and copy.
- Ordinary pointer members are two named registers (`member_block` /
  `member_pos`), so `NamePointerPairRet` reconstructs a normal pointer from the
  packet. t274 covers `struct S { int *p; int x; }` with `q->p = &v` and
  `*q->p`.
- Still limited: memory aggregates and fixed arrays inside the struct do not
  form a name packet; they are rejected and should use an ordinary/shared
  pointer instead.
- A `*byname` pointer member stores the target NAME in its single packet slot.
  Reading the slot reconstructs a name pointer, and writing it emits the
  literal name (`write "g:.v" @this q.p`) or copies a name held in a register.
  t276 covers `q->p = byname(&v)`, `*q->p` reads and `*q->p = 8`.
- `byname(&s)` marks its struct target as `addressedByName` BEFORE the argument
  is visited, so `markVariableAsAddressed` keeps it in registers. Without that
  the struct was degraded to memory while the packet still named synthetic
  `.__pointer` fields -- it worked only through the packet and `s.m` stayed
  unchanged. t273-t276 now assert both the packet read and the direct struct
  read; `negative/byname_of_memory_struct.c` rejects a target that genuinely
  needs memory.

### 7.59 C99 variable length arrays

- A non-constant array bound is a VLA. `TypeInfo.isVLA` plus per-level
  `vlaDimension`/`vlaDimensions` carry the runtime expression; the hidden
  length cells are ordinary local symbols (`isVlaLength`) so recursion saves
  and restores them.
- `hasOpenDimension`, `widthOfType` and `arrayParamRep` distinguish a VLA from
  an open handle: a VLA is always a memory pointer pair, never a packed handle.
- Parameter VLA: `void foo(int sz, int64_t arr[sz][sz + 1])` is adjusted to a
  pointer, keeps `symbol.size = 2`, and evaluates `sz`/`sz + 1` once on entry.
  Subscripts use the hidden inner length as the row stride; `sizeof(arr)` is
  the pointer width, `sizeof(arr[0])` and `lenof(arr[0])` are runtime values.
  t279 covers the two-dimensional case; t280 covers recursive parameter VLAs.
- Local VLA: a function-scope declaration (`int a[n]`) allocates at its
  declaration point. `__stackframe_forward` already accepts a runtime `__step`,
  so the array gets `_block`/`_pos` from the current frame top and reserves
  `length * elementCells`. `sizeof(a)`/`lenof(a)` use the runtime shape.
  t281 covers two VLAs in one function; t282 covers a two-dimensional local
  VLA.
- Recursive local VLAs: every local VLA is part of `stackSymbols` with a
  two-cell save slot, `needsSaveSlot` returns true for it, and every stack
  symbol records its compile-time `stackOffset` from the frame start. A
  recursive return inside a dynamic-stack function does NOT replay the static
  prologue: it saves the real top, reads the runtime total at top - 1, walks
  back to the frame start, rebuilds each `X.__pointer` from
  `frame start + stackOffset`, restores the registers (including VLA base
  pointers and hidden lengths), and puts `__stackframe` back at the real top.
  The VLA bytes stay where they are. t283 covers two VLAs across recursion,
  the early-return path, and a VLA used after the recursive call.
- Frame rollback: each dynamic allocation leaves a marker cell at the new top.
  The marker holds the runtime frame total including itself; the next VLA reads
  the previous marker, adds its cells and the new marker, and writes a new one.
  The epilogue reads the last marker at `__stackframe - 1` and rolls back by
  it, so no fixed hidden register or compile-time total is involved.
- `[*]` prototype parameter: the parser keeps a `VlaStar` node, the parameter
  type is a traditional pointer with a runtime outer dimension, and the
  definition supplies the real bound. Only the outermost dimension may use
  `[*]`; an inner one would decide a row stride the prototype cannot supply.
  `sizeof(a)` is the pointer width, `sizeof(a[0])`/`lenof(a[0])` use the
  static inner shape, and the definition may not spell `[*]`. t284 covers
  `int a[*][4]` against the definition `int a[n][4]`; negative/vla_star_inner
  and negative/vla_star_definition cover the rejected spellings.
- Function-scope VLA typedef: `typedef int Row[n];` evaluates the bound once
  at the typedef declaration and stores it in a hidden length cell. Every
  object declared through `Row` gets its own dynamic array but shares that
  length. `sizeof(Row)`, `sizeof(a)` and `lenof(a)` are runtime values;
  recursive functions preserve both the hidden length and each object's base
  pointer through the dynamic return path. t285 covers two objects from one
  alias; t286 covers the alias in a recursive function; t287 covers
  `sizeof(Row)` when no object is declared, so the typedef itself is not
  inlined away.
- Struct/union members: a variably modified member is rejected explicitly
  (C99 requires the member size to be constant), including a member typed by
  a VLA typedef. negative/vla_struct_member covers it.
- Limits: a VLA is only accepted in the function's top-level block. A VLA in
  a loop/nested block needs block lifetime and stack marks (negative/n06).
  A VLA cannot have an initializer (negative/local_vla_initializer.c). VLA
  typedefs share the same function-scope restriction (negative/
  vla_typedef_global.c). Inner `[*]`, VLA typedefs in nested blocks, pointer-to-
  VLA arithmetic and call-site bound evaluation remain out of scope.

### 7.60 Slice views: `g[i]`, `&a[i]`, `slice()`

- A slice is a VIEW of an element sequence, not an address. The handle packs
  the root's get/set helper entry points, the length and the flat start
  offset (the fourth 12-bit field; see §7.34). Every access adds the offset
  to the index in `ArrayHandleSlotRet.indexOperand`, so ordinary handles pay
  nothing and slice handles pay `shr`/`and`/`add`.
- Three spellings, three meanings:
  - `g[i]` drops one dimension and flattens the rest (`int[2][3]` → `int[3]`).
  - `&a[i]` / `a + i` are ADDRESS forms, and only a memory array has one.
  - `slice(x, start[, end])` is the explicit `[start, end)` range; `end` is
    exclusive and may be omitted ("to the end").
- `slice()` is a parser builtin lowered by the generator, not a library call:
  building a handle needs the helper entry points and the 52-bit packing, so
  a header could not implement it. It accepts a named array or a handle, and
  the result is an array value: it can be bound (`int b[] = ...`), assigned to
  a handle cell, passed to an array parameter, chosen by a conditional, used
  as a `vecalias` source, tested with `lenof`/`sizeof`, and indexed directly
  (`slice(a, 1, 4)[i]`).
- `embedded` arrays can be sliced: their helper is already an
  index-to-element description (`select`, or `lookup` + `sensor`), so a range
  is an index bias. The address forms stay refused there (`&e[i]`, `e + i`),
  with a message pointing at `slice`.
- A handle source is re-sliced in place: `offset' = offset + start`,
  `length' = (end ?? length) - start`, with the low 24 bits (the helpers)
  copied through. `slice(h, i)` therefore composes with an offset `h` already
  carries. A runtime start is packed at bind time; the result is clamped to a
  non-negative length.
- Static bounds fold to one packed literal; a runtime bound costs a `sub`
  and/or a `shl`/`or`. `lenof` folds when the length is static and emits a
  length-field read otherwise; `sizeof` of a run-time-length view is the
  handle's own width (`1`), so bind it first when the cell count is wanted.
- Read-only (const) sources produce read-only handles, so writes, `veccpy`
  targets, `vecalias` targets and writable parameters are refused as usual.
  A constant table (`encoded`) IS a slice root -- see §7.66 -- but its views
  are always read-only. `lookup` tables (their subscript is a content id, not
  a position) and remote arrays are not slice roots.
- A concrete array has storage of its own, so `int b[3] = slice(...)` and
  `b = slice(...)` are refused: the spelling is a binding, not a copy. Use
  `veccpy(b, slice(...))`, which now packs a slice SOURCE before reading its
  length.
- The optimizer learns that a sliced root is reachable by a handle
  (`markArrayReachableByHandle`, following `arrayAliasOf` to the storage
  owner), so an alias root is not folded into a constant table behind a
  write. A PARAMETER that the body slices is marked `slicedByBody`, and
  `canInlineArrayArguments` keeps the real call: inlining would hand the body
  a block/offset alias while it reads a packed handle. Slice bounds are read
  from `node.arguments` at codegen, never cached, because constant
  propagation may replace an argument node.
- Limits: the start offset is 12 bits (4095 elements); a constant beyond it
  is refused, a run-time one is not checked. Struct member arrays
  (`int b[] = s.m;`) and `lookup` roots remain out of scope. The first
  argument of `slice` must be a name or handle, not a pointer.
- Cases: t298 (ranges, runtime bounds, handle reslicing, conditional,
  `vecalias`, direct subscript, alias-root write), t299 (`embedded` rows and
  ranges, writes through the view, a row at a runtime index, argument and
  conditional), nomem n17 (embedded views without a memory block), and §7.66
  for `encoded` tables. Negatives: `slice_of_remote`,
  `slice_pointer_source`, `slice_bad_bounds`, `slice_into_pointer_param`,
  `slice_into_concrete_array`, `embedded_address_refused`,
  `embedded_pointer_arith_refused`.

### 7.61 Uncalled functions are not part of the program

- The name-pointer analysis and the builtin-output pass walk the scope tree,
  which holds every function body, not only the ones the program can reach.
  An unused `inline` helper in a header therefore reported requirements the
  program never had: with no memory block linked, merely including `stdio.h`
  failed on `puts`'s `char*` parameter.
- `optimizationPass` now fixes a live set per round
  (`liveFunctionNames`: `main`, addressed functions, pragma handlers and their
  transitive callees). Both walks skip a whole function scope subtree when its
  owner is not in that set. Skipping only the `FunctionDeclaration` node is not
  enough: the body and its nested blocks are scopes of their own, and
  `walkScope` reaches them directly.
- `removeUnusedFunctions` uses the same set. The old "empty call graph means
  the bodies were not analyzed yet" guard is gone -- when `main` calls nothing,
  an empty graph is the correct answer -- and `inline` is no longer a reason to
  keep an uncalled function. A removed function also loses its scope, so later
  rounds do not collect it again.
- `protectedHandlerNames` now includes `checkRemote`, and pragma handlers are
  analyzed as roots so the functions they call stay live. Without that,
  removing the empty-graph guard deleted `t249`'s `fail()` handler.
- Effect: including `stdio.h`, `string.h`, `stdlib.h`, `inttypes.h` or
  `memory.h` no longer changes a program that does not call them (41 lines
  with memory, the same as no include; no memory requirement without one).
  Pointers in reachable functions still report as before.
- Cases: t300 (an uncalled `inline` is not emitted), t301 (an uncalled ordinary
  function is removed when the call graph is empty), nomem n18 (the standard
  headers compile with no memory). Full runners: check 314, negative 125,
  nomem 18, runall 267/275 (same eight known gaps).

### 7.62 Logical folding and compile-time loop conditions

Two classes of optimizer bugs shared one cause: the constant evaluator was
treated as if evaluating an expression had no effect, and as if `&&` / `||`
returned an operand.

- **Value.** `evaluateBinaryOperation` returned `left && right` (the operand),
  so `1 && 5` folded to 5 and `0 || 5` to 5. C yields 0 or 1; the constant
  result is now normalised, matching the runtime `notEqual` that
  `emitShortCircuitLogical` already emitted.
- **Short circuit.** `evaluateConstantExpression` evaluated both sides before
  applying the operator. It now dispatches `&&` / `||` to
  `evaluateLogicalExpression`: the left side decides when it can, and the
  right side is only read when C would read it.
- **Side effects.** `hasSideEffects` asks whether a loop body is worth keeping
  and deliberately ignores writes to loop-local variables, so it cannot guard
  a fold. `hasFoldSideEffects` (assignment, call, `++`/`--`, asm, dereference,
  volatile read) and `isSafeConstantReplacement` (understands the lazy
  operators) now gate every
  fold: `replaceConstantsAt` (whole expression, sub-expressions,
  declarator/assignment right sides, `if`/`while` tests),
  `simplifyBinaryExpression`'s identities, and the `if` / `for` / `while`
  constant-condition pruning. `0 && (x = 5)` still folds (the right side never
  runs); `(x = 5) && 0` does not (the store would be lost).
- **`?:`.** A constant test now replaces the conditional with the SELECTED
  BRANCH EXPRESSION, not its value, so the branch's side effects survive.
  The v152+ `select` fast path also requires a cheap, pure test: a
  short-circuit test produces an instruction group, not a comparison, and
  feeding it to `select` crashed inside `raw_replace_all`.
- **Loops.** The simulator already evaluated the whole test each round; only
  the shape recogniser (`identifier op constant`) reached it. A fallback
  (`tryOptimizeComplexWhileCondition`, reused by `tryOptimizeDoWhile`) accepts
  any pure condition whose entry value is known and lets the simulation stop
  itself, so `i < 5 && sum < 100`, `!(i >= 5)` and `k < 3 || u == 99` are
  computed in full without unrolling. The pre-loop values of every written
  variable are snapshotted before the body is analysed
  (`loopInitConstants`), so `sum = sum + i` folds like `sum += i`; the
  pessimistic write-recording branch no longer erases a value that just
  folded.
- A leftover inlining temporary whose scope was removed with its loop is a
  dead store: when the name is compiler-generated and unreachable, the
  assignment is dropped (only if evaluating its right side does nothing).
- Cases: t302 (logical value), t303 (short-circuit effects), t304
  (`0 && @tick` / `1 || @tick`), t305 (ternary with a logical test), t306
  (loop short-circuit conditions), t307 (`sum = sum + i`), t308 (a
  loop → logical → ternary → loop pipeline). Full runners: check 321,
  negative 125, nomem 18, runall 267/275 (same eight known gaps),
  loadorder 14 + 2 exempt.

### 7.63 `memsp` is far, `memsp_near` is near

- `memsp(bank, addr)` now means the compiler's **flat memory space**: `addr = 0`
  is the first usable slot (slot 4) of the configured block `bank`, and later
  addresses continue into the following configured blocks. It is an ordinary
  far pointer, and only a configured memory block is accepted.
- `memsp_near(cell, pos)` is the old raw-slot form: a pointer into ONE linked
  building at slot `pos`. It returns a NEAR pointer, so `p[i]` / `p--` only add
  to the offset. The old `memsp` did not set that flag, and stepping went
  through `__pointerForward`, which read the user cell's slots 1/2 as chain
  metadata: a subscript silently ended the program or jumped into another
  building.
- Nearness travels from an initializer (`int *p = (int*)memsp_near(...)`) and
  through casts; assigning a near value to a declared-far pointer (or vice
  versa) is refused, because one flag cannot describe both stepping rules.
- `memcpy` picks a far/far, near/far, far/near or near/near helper from its
  argument types. A near side never reads capacity/next; a far side keeps the
  chain walk. Building-backed pointers (`&arr[i]`) are serialized to their
  `_id` before the helper starts.
- Function-local `auto device` names no longer take the start-up `__linkid`
  fast path (only global declarations are scanned); they fall back to the
  run-time link search.
- `(void *)(n)` / `(int)p` already express the same flat address space from the
  first configured block, and are unchanged.
- Cases: t309 (near subscripting), t310 (constant flat address crossing a
  block), t311 (run-time flat address), t312 (function-local device), t313
  (near `memcpy`), t314 (mixed near/far `memcpy`); negatives for a user cell,
  an out-of-range constant, a near/far assignment mismatch and a near pointer
  converted to an integer. Full runners: check 332, negative 129, nomem 18,
  runall 267/275 (same eight known gaps), loadorder 14 + 2 exempt.

### 7.64 Recursive pointer values: delivery and serialization

- Recursive functions keep pointer variables in save slots (`X.__pointer`)
  and read them through `MemPointerRet`; the caller delivers arguments into
  `X_block` / `X_pos`. The callee prologue now copies incoming pointer
  PARAMETERS into their new save slots on the new-call path, so `rec(n, p)`
  reads the argument instead of the previous frame's contents (usually 0).
- Parameter delivery for a memory-resident pointer now serializes a
  building-backed value (`&g[0]` -> `g_id`) before handing it over;
  `MemPointerRet.set` does the same for ordinary memory stores. This also
  fixes `volatile int *p; p = &g[0];`.
- A near pointer's save slot is no longer given `__nearFit`: `near` describes
  the pointee, not the two-word slot. The fit can add runtime-dependent
  padding that the static frame rollback cannot account for.
- Reading or writing a pointer SLOT (`MemPointerRet`) always steps the slot
  address with the block chain. The near flag on the value describes the
  POINTEE; using it for the slot made a recursive/volatile near pointer read
  the second word through a plain `op add`, which is wrong when the slot
  straddles a block boundary.
- Cases: t315 (recursive pointer parameter), t316 (recursive local pointer),
  t317 (volatile building-backed pointer), t318 (near pointer parameter),
  t319 (far `memsp` parameter), t320 (recursive near local), t321 (volatile
  near pointer).
- Removable helper liveness was decided by `calls` at render time, but the
  recursive preservation routine is emitted AFTER the helpers' own chunks.
  A pointer-valued stack symbol that the body never touches (an unused
  `int *p;`, or a parameter never read) was therefore the only user of
  `__pointerForward`, and the helper was dropped -- `set @counter
  ___pointerForward` landed on an undefined register (0), restarting the
  program. `markStackHelpersUsed()` now marks it from the stack layout:
  recursive function + `needsSaveSlot(symbol)` + `implementAsPointer`.
  Only FORWARD is marked: pointer slots are walked forward, and the VLA
  rollback's backward call is emitted while the body is generated, i.e.
  already before this point.
- The `anyNear` pre-mark is narrowed to non-pointer near symbols: a near
  POINTER slot skips `__nearFit` (above), so marking it produced an uncalled
  helper in every recursive function with a near pointer.
- Cases: t324 (unused pointer local), t325 (unused pointer parameter),
  t326 (scalar recursion emits no pointer helpers, `EMIT-NOT`).
  Full runners: check 339, negative 130, nomem 18, runall 267/275 (same eight
  known gaps), loadorder 14 + 2 exempt.

### 7.65 `near` on function return types and nested pointer levels

- `near int *f()` is now a function declaration, not a variable declaration
  that then fails at the body. `lookaheadForFunction()` skipped qualifiers
  from a hand-written list that did not include `near` (nor `byname`,
  `restrict`, `remote`); it now shares the token list with
  `parseTypeQualifiers()` and accepts `inline` in any order.
- A function's return type is stored as text. `getTypeNameFromTypeNode()`
  printed `near int *` as `near int*`, which `getTypeInfo()` reads as a FAR
  pointer to a near int. `functionReturnTypeName()` resolves a near-qualified
  pointer return type to a `TypeInfo` and prints that instead, so call sites
  see a near pointer without the `(near T*)` cast.
- `typeInfoFromTypeNode()` now applies the same rule as variable declarations:
  `near` written in the declaration specifiers belongs on the outermost
  pointer. This also fixes `near int *p` parameters and `(near int*)` casts,
  which previously kept the qualifier on the pointee only.
- Nested pointer qualifiers round-trip. `TypeInfo.toString()` and
  `getTypeNameFromTypeNode()` used to print an inner qualifier as `near*`,
  which reads back as a qualifier on the NEXT (outer) level. They now separate
  a qualifier from the following `*` (`int* near *`), so `int *near *p` keeps
  its inner level. This applies to `const`/`volatile`/`remote`/`byname` too.
- Both near↔far conversions stay explicit: assignment already refuses a
  near/far mismatch and initialisation infers the flavour. Function-boundary
  delivery (an argument or return value losing `near`) is unchanged by this
  fix; tightening it is a separate policy change.
- Cases: t322 (near function return), t323 (near outer pointer of a double
  pointer), negative `near_nested_pointer_type` (canonical nested type text).

### 7.66 Encoded tables are read-only views

§7.60 refused `encoded` as a slice root because it has no writable storage.
That conflated two capabilities: a slice needs a readable index -> element
description and a length, and an ENCODED TABLE HAS BOTH. Its element `i` is
the i-th value (unlike `lookup`, whose subscript is a content id), and the
handle helper is already a `select` chain over the literals. So the root rule
is now "readable + known length", and writeability is a separate question.

- `slice(table, start[, end])` and a row of a multi-dimensional encoded table
  (`g[i]`) are views over the flattened values. They reuse the table's helper;
  the start rides in the handle's 12-bit offset field, so no per-view helper is
  built and access cost is unchanged.
- The view is READ-ONLY: an encoded table is a `const` table by construction.
  `const int v[] = slice(...)` is accepted; `int v[] = ...` is refused like any
  other slice of a read-only array, and a write through the view, `veccpy` or
  `vecalias` into the table, and a writable parameter are refused.
- `&table[i]` / `table + i` stay refused: a constant table has no address, and
  the diagnostic points at `slice`.
- The layout now requires v150. A dynamic subscript reads the base-57 table
  with `read "<table>" index`, which is a v150 string instruction; v148/v149
  used to emit it anyway. The explicit request is refused, and every automatic
  selector skips `encoded` below v150: the `#pragma optimize(array)` cost
  model, the out-of-memory fallback, and the optimizer's
  `finalizeConstantArrays` (which turns a fully known LOCAL array into a
  constant table). The array falls back to `embedded_divided` /
  `traditional`.
- Writes to an explicit encoded table that was not spelled `const` are refused
  at semantic time. Before this, a constant-index write reached the generator
  as an immediate and crashed with `Invalid cast: cannot store int into int`,
  and a dynamic one threw an infrastructure error; `veccpy` into it did the
  same.
- `markArrayReachableByHandle` still marks the table: the flag is what stops
  the optimizer from folding `g[1]` (a ROW) into the row's values, which would
  leave the handle binding with nothing to pack.
- Cases: t327 (static and run-time ranges, slice of a slice, read-only
  parameter), t328 (constant and run-time rows, flattened range), t329
  (`VERSION: 149`; the cost model and the optimizer's local-array path both
  stop emitting a string read). Negatives:
  `encoded_needs_v150`, `encoded_element_write`, `encoded_element_write_dynamic`,
  `encoded_address_refused`, `encoded_slice_write`, `encoded_veccpy_target`.
  `negative/slice_of_encoded.c` is gone: its fact is now a positive.
- Full runners after this change: check 342, negative 136, nomem 18.

### 7.67 Shared pointer arithmetic across blocks

- Shared blocks keep program-level stable ids in chain slots 0/1, while
  ordinary pointers keep local link ids there. A shared pointer that is read
  back from a slot (or points into a fixed array that straddles blocks) has no
  static building alias, so `__pointerForward` would `getlink` a stable id and
  walk into this processor's private chain. Two dedicated walkers now handle
  that case: `__sharedPointerForward` and `__sharedPointerBackward`.
- Each walker reads capacity from slot 2, the next/previous stable id from
  slots 1/0, maps the id back to a building with an inline `select` chain, and
  lands at `reservedSize`. Running off either end writes
  `"shared pointer out of range"` to `__error` and stops.
- A numeric `_block` (a fixed shared array, or an integer cast) is normalised
  with `getlink` at the walker entry; a building is copied directly. The
  result is building-backed. `PointerRet.offset`, pointer +/- integer and
  `++`/`--` route shared targets through the walkers.
- Static single-block objects keep their fast path: a shared object with a
  `buildingAlias` (or a `memsp` value, or a `near` pointer) only adjusts its
  offset and never touches the chain. Shared step results are deliberately not
  marked `isNearPointer`, so a later step cannot mistake the shared chain for
  a single-block promise.
- Two-word values at a block boundary: `readThrough` / `writeThrough`,
  `referenceRead` / `referenceWrite`, `MemoryRefRet` and `MemPointerRet` now
  know whether the SLOT lives in shared storage. A shared slot peeks its
  second cell through the shared walker; a statically known single-block slot
  keeps the direct two-read/two-write form. The same address-space knowledge
  is propagated through `resolveMemberExpression`, direct dereference and
  `copyStructMembersToPointer`.
- A shared aggregate that straddles blocks is now a valid pointer target: its
  live pair's numeric block id is resolved to the first building with
  `getlink`, and member access follows the shared chain. A private straddling
  target is still refused (`E_SHARED_POINTER_DYNAMIC_TARGET`), so another
  processor cannot reach private storage.
- Cases: t347 (forward/backward stepping and serialization after crossing),
  t348 (two-word member across bank2 15 / bank3 4), t349 (straddling shared
  aggregate; former negative), t350 (`p++` / `p--` across the boundary),
  t351 (shared pointer parameter, stepping and slot serialization), t352
  (member-wise struct copy across the boundary), t353 (two processors with
  different `@links` orders), t354 (one processor with reversed links) and
  t355 (`(int)sharedPtr` / int -> shared pointer across a boundary).
  Negative: `shared_pointer_private_straddling_object.c`.
- The simulator can now give each processor its own block order:
  `// LINK-ORDER: reverse` (main only) or `// LINK-ORDER: processorA=reverse`
  (a named peer). t353 runs the peer with bank3 before bank2 while the main
  keeps declaration order, so the peer's `bank3_id` differs from the stable
  id; the main must still resolve the shared slot to bank3. t354 runs one
  processor with the same reversed block order, pinning the single-program
  path. Before this, `runProcessors` gave every program the same links, so a
  stable-id/local-id mix-up could pass a peer test.
- Integer addresses now follow the same two rules. `pointerToValue` reads
  slot 3 directly when the block half is a building (`(int)sharedPtr`), and
  `valueToPointer` starts an int -> shared pointer at the first shared block
  and uses the shared walker. Previously both used the private chain: the
  address was computed as 0 and the cast landed in bank2. t355 covers a
  crossing `(int)p` / int -> shared pointer round trip.
- Shared `memcpy` and array handles over shared storage are implemented (see
  §7.57.4 and §7.57.5); the struct dereference copy path is covered in §7.68.
- Full runners after this change: check 381, negative 178, nomem 18,
  loadorder 15 + 2 exempt, layout 8, runall 267/275 (same eight known gaps).

### 7.68 Struct dereference, pointer members and const correctness

This batch closes three related holes that all showed up as a struct read
from the wrong address.

- `*p` / `(*p).m` on a struct or union pointer now denotes the aggregate AT
  that address. The value layer returns the block/offset pair directly
  (`RefPointerRet`), instead of falling through the width-2 test and reading
  the struct's leading members as if they were a pointer. This is what makes
  `*q = *p`, `s = *p`, `(*p).a` and `return *p` copy/read the struct contents.
  A `return *p` from a register-valued struct now walks the pointer into the
  `__return.<member>` slots. t366 covers direct copy, member access, a
  by-pointer return and a union.
- A normal pointer MEMBER of a struct is two cells (`_block` / `_pos`) in both
  register and memory structs. Aggregate initialization and member assignment
  now copy the pair; previously a register struct stored one word and left
  both halves unset. A `byname` member still travels as one name register.
  t368 covers register/memory init, assignment and a `byname` member.
- `byname(&x)` asks for a register name while `&x` stored into a pointer
  member needs a real block/position. When both happen to the same variable
  the program now reports `is named by 'byname' but also has its real address
  stored in a pointer member` instead of generating an unset block.
  `negative/byname_and_pointer_member_address.c` covers it.
- Const correctness:
  - `isConstConversionSafe` compares the pointee chain: adding `const` at the
    first pointee level is allowed; dropping it, or changing a deeper level,
    is refused. This applies to initialization, assignment, arguments and
    return values. Negatives cover all four directions, including deeper
    levels and a const `memcpy` destination.
  - Every member reached through a `const struct/union` object is const too
    (scalar, pointer, array element and nested members), without altering the
    writable definition for other instances.
  - A `const T*` may initialize a `const void*` source operand of `memcpy`;
    the checker only rejects a const DESTINATION. The builtin's two operands
    are checked directionally, so `memcpy(dst, csrc, n)` works while
    `memcpy(csrc, dst, n)` is refused.
  - `?:` now keeps the side that accepts the other, so
    `cond ? mutablePtr : constPtr` yields a const pointer in either order.
  - Declaration qualifiers before a return type stay on the type
    (`const char *literal()`), and `inline` may be interleaved with them.
    The `example7b*` programs now spell `const near item_t *it`.
- Tests: t366 (struct deref copy), t367 (const qualifiers), t368 (pointer
  member initialization); negatives `const_*` and
  `byname_and_pointer_member_address.c`.

### 7.69 Content handle conversions and linter-only `mindc.h`

**Fixed.** The two representations of a content were not kept apart.

- Content names are normalised from the source spelling to mlog's:
  `@thorium_reactor` and `@thorium-reactor` are the same key. Semantic
  analysis used to see the underscored form as an unknown ("opaque") content,
  so `block_t b = @thorium_reactor;` was refused even though
  `(int)@thorium_reactor` already knew the id.
- `item_t` / `liquid_t` / `unit_t` / `block_t` store NUMERIC ids;
  `content_t` stores the HANDLE. `convertTo` now covers both
  `content_t -> specific` (emit the id, or `sensor @id` at run time) and
  `specific -> content_t` (lookup only when the operand really is a number;
  an already symbolic `@name` passes through).
- Function calls convert an immediate content argument to a specific content
  parameter. Inlining used the ARGUMENT's type for the parameter alias, so
  `block_t b` became a `content_t`; it now uses the parameter's type.
- Inlining a parameter used under a cast (`(int)b`) replaced nothing,
  because `replaceNode` / `findAndReplaceNode` did not know that a
  `CastExpression` keeps its operand in `expression`. The alias declaration
  was then dead and the body read an unwritten register.
- The optimizer records a content constant according to the destination type:
  a numeric id for the specific types, the handle for `content_t`, and no
  constant at all when a numeric id would have to become a `content_t`.
  Replacing an operand with a folded literal now keeps the operand's type, so
  a later conversion still sees the right source type. Comparing a content
  constant with a numeric id is left to the generator.
- `content_t` arrays cannot live in memory or in an `encoded` table: both
  only hold numbers. They default to `embedded_divided`; explicit
  `traditional` / `encoded` and memory-forcing `volatile` / `shared`
  declarations are refused. Embedded initializer lists keep the handle
  instead of folding it to an id. Numeric content types still work in memory
  and encoded arrays.
- `#ifndef ... #else ... #endif` recorded the wrong "executed" state, so a
  defined macro skipped both branches (and an undefined one could run both).
- `include/mindc.h` is now explicitly linter-only: the compiler defines
  `__MINDUSTRY__` and skips the whole header. Its editor-facing branch adds
  placeholder macros for `lenof`, `widthof`, `slice`, `array`,
  `remote`, `byname`, `byvaluename`, `shared` and `noinit`.

Tests: `check/t369_content_type_conversions.c`,
`check/t370_content_type_conversions_noinline.c`,
`check/t371_content_arrays.c`, `check/t372_ifndef_else.c`,
`check/t373_mindc_header_noop.c`; negatives
`content_array_encoded_refused.c`, `content_array_memory_refused.c`,
`content_array_volatile_refused.c`, `content_array_vla_refused.c` and
`content_array_recursive_refused.c`.

### 7.70 Content categories in assignment and `switch`

**Done.** A known `@name` now carries the category the content table gives it
(item / liquid / unit / block), and `switch` treats the specific content types
as the numbers they already are.

The representation did NOT change: a known `@name` is still typed
`content_t` (a handle), so `item_t i = @copper;` still goes through the normal
`content_t -> item_t` conversion and emits the id. The category is an
annotation on that `content_t` TYPE, used only by compatibility checks. This
is deliberate: naming `@copper` directly `item_t` would make the initializer
look like "already the target type" and the generator would store the handle
in a numeric slot.

- `visitIdentifier()` annotates `@copper` with `contentCategory: item`,
  `@router` with `block`, and so on. A name unknown to every table keeps the
  existing `opaqueContent` marker; a name `#pragma id` put in more than one
  category is treated as ambiguous rather than guessed.
- `isTypeCompatible()` now compares categories when both sides have one:
  `item_t` and `block_t` are different number spaces, so they do not convert
  implicitly. `content_t` without a category stays the dynamic handle and
  remains convertible to any specific type (that is what `lookup()` and
  `sensor()` produce). Explicit casts remain the escape hatch.
- The same rule therefore covers initialisation, assignment, function
  arguments, return values, `==` / `!=`, conditional expressions and array
  copies. Initializer LISTS bypass `isTypeCompatible`, so
  `visitInitializerList()` checks the category explicitly for array elements
  and struct members.
- Diagnostics name the concrete category (`item_t`) instead of only saying
  `content_t`; `diagnosticTypeName()` is message-only and `isSameType()` still
  sees the real `content_t`.
- `switch` accepts `block_t` / `item_t` / `liquid_t` / `unit_t` as a
  discriminant. A case label that is a content constant is converted to its id
  in that same numeric context (`case @thorium_reactor:` is `case 81:`), casts
  such as `(int)@conveyor` are looked through, and `#pragma id` overrides are
  honoured. A category mismatch is refused:
  `block_t b; case @copper:` would use the item id space. `content_t` itself is
  still rejected as a discriminant with a message pointing at `(int)` or a
  specific type, because ids are per-category and a handle can hold any kind.

Tests: `check/t374_content_switch.c` (block/item/liquid/unit discriminants,
underscored names, cast case, runtime numeric id) and
`check/t375_content_switch_pragma.c` (`#pragma id` override); negatives
`content_assign_category_refused.c`, `content_argument_category_refused.c`,
`content_return_category_refused.c`,
`content_initializer_category_refused.c`,
`content_compare_category_refused.c`,
`switch_content_handle_refused.c`, `switch_case_category_refused.c` and
`switch_case_unknown_content_refused.c`.

### 7.69 Flat-slot array helpers and struct/lookup slices

- `mindcArrayHelperCodegen.js` generates width-1 cell helper bodies from a
  register-name list: `__arridx` is the flat slot `element * width + leaf`,
  `__arrret` is the get result and `__arrval` the set value. Variants are
  `flat-select`, `leaf-chains` and `element-chains` (linear/binary/computed
  dispatch), `slot-tree`, and `computed-handlers`; dynamic names (a register
  holding the target name) are supported. Helpers are self-returning and carry
  `mlogProtected`, which `mindcMlog` keeps intact across optimization.
- `FunctionRegisterer.addFunction` accepts a self-returning body, so complete
  helper bodies are not given a second return instruction. `ensureArrayHandle`
  chooses a `get` and `set` plan per array through `chooseCellHelperPlan`
  (length/width/dynamic/objective/budget) and caches the helper by its existing
  key; `ensureArrayAccessHelper` uses the same builder.
- A register-layout flat struct element occupies `width = components` slots:
  divided arrays name them `<array>_<i>.<leaf>`, memory arrays use the same
  cell offsets, and lookup uses consecutive content ids. The handle helper
  stays a cell primitive; `ArrayHandleStructRef` resolves member accesses
  lazily to one leaf slot, while whole-struct operations copy leaf by leaf.
  Nested structs, bitfield storage cells and `byname` leaves share the leaf
  order from `flatStructLeafLayoutOf`.
- Slice views now accept lookup tables, divided flat structs and memory flat
  structs (and packed single-register lookup structs); handle offset remains
  an element offset and is converted to a slot at the access point. Direct
  divided access keeps constant-index folding and the existing inline select
  path for small arrays, while `useFlatStructHelper` (from the generator cost
  model) switches large arrays with many dynamic accesses to the shared flat
  helper. `ArrayHandleStructRef` is returned directly by the generator for a
  handle element, avoiding materializing a temporary before `.member`.
- Lookup multidimensional rows are viewable too: `sliceOfArrayExpression` now
  accepts `embedded_lookup*`, so `int row[] = grid[1]` and
  `slice(grid[0], 1, 3)` work with the content-id slot offset.
- Any array element sequence now reaches the same handle path: a fixed-size
  member array (`s.a`, nested `o.inner[1].row`, `o.grid[1]`, `p->a`) binds as a
  runtime handle whose helper anchors on a snapshot of the member address; a
  handle member (`q.data`) binds/slices/veccpy-sources/vecalias-sources by
  reusing its packed cell. `const` owning objects keep the view read-only.
  `p->a` snapshots the pointer value at bind time rather than capturing the
  pointer variable, so rebinding `p` cannot retarget an old view.
- Non-flat memory aggregate slices (union arrays, structs with inner array
  members, pointer arrays) use the memory handle's `__arrid` / `__arrpos`
  address path. Constant subscripts on runtime handles no longer fold into
  `h_block` / `h_pos` (those registers do not exist for a packed handle),
  fixing `h[1].member` for non-flat aggregates. `calculateTypeSize` multiplies
  every dimension of a member array instead of coercing `arraySize` to a
  string, so multidimensional struct members no longer produce a NaN frame
  size that silently dropped `___stackframe_forward`.
- VLA handling is explicit: `slice(vla, i, j)` works over the contiguous
  innermost element sequence, while binding a handle to a VLA row
  (`int row[] = a[i];`) is refused with a diagnostic about the runtime stride.
- Tests: `testers/tools/arrayHelperCodegen.mjs` (43 codegen/simulator/plan/
  protection tests), `check/t393`–`t404` (embedded/memory/byname/lookup slices,
  large direct-helper selection, member-array views, lookup row slices, handle
  member slices, const member view, VLA flat slice, non-flat aggregate slices),
  and negatives `member_array_readonly_refused.c` and
  `vla_row_binding_refused.c`.
