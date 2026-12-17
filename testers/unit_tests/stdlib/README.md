# Standard-library tests

Tests here use `testers/tools/stdlib.mjs`.

Choose a backend in the file comment:

```c
// BACKEND: accurate    // fast JS accurate simulator
// BACKEND: live        // real Mindustry (LIVE-* scenario annotations)
```

- `accurate` is the default when there is no `LIVE-*` annotation.
- Any `LIVE-*` annotation selects `live` automatically.
- Both backends normalize to the same JSON snapshot and use the same
  assertion annotations: `EXPECT`, `EXPECT-BUFFER`, `EXPECT-APPROX`,
  `MESSAGE`, `DEVICE`, `MEM`, `SHARED`, `UNIT-*`, `DISPLAY`, `RULE`, `STATE`,
  `FLAG`, `TILE`, `SIZE-MAX`, `EMIT`, `EMIT-NOT`, `LIVE-EXPECT-ERROR`.
- A test should assert one fact once. `EMIT`/`EMIT-NOT` are executed by both
  backends (regex per generated mcode line), and `NO-MEMORY` compiles with no
  memory block linked (it is an error to combine it with `MEMORY:` or a preset
  that supplies memory blocks).
- Long-running programs in `accurate` mode must carry `// TICKS: N` (or stop
  explicitly); live tests use `// LIVE: ticks=N ...`.

## Accurate scenario and timing annotations

| Annotation | Meaning |
|---|---|
| `// MEMORY: name=size[:role[:stableId]], ...` | Compiler memory blocks. On accurate they become simulator links and device snapshots (`MEM`/`SHARED`/`DEVICE`); on live they configure the compiler and must match declared memory devices/links. |
| `// WORLD: name` | Load `stdlib/worlds/name.mjs` (or `.js`/`.json`) declaring reusable `devices`, `units`, `rules`, `tiles`, `flags`, `memoryBlocks`, `links`, `ticks`, `graphics`, and optional `processor`. Test annotations override the preset. |
| `// TICKS: N` / `// MAX-STEPS: N` | Bounded accurate execution budgets. |
| `// SEED: N` | Deterministic accurate RNG seed. |
| `// IPT: N` / `// PROCESSOR: micro|logic|hyper|world` | Accurate processor instruction budget/type. |
| `// NO-MEMORY` | Compile/run with no compiler memory blocks (zero-memory promise). |
| `// EMIT: regex` / `// EMIT-NOT: regex` | Generated-code shape assertions (one regex per compiled instruction line). |
| `// ACTION: regex` / `// ACTION-COUNT: N` | `ACTION` lines match an ordered subsequence of the accurate action log (`control`/`draw`/`drawflush`/`ucontrol`/`radar`/`ulocate`/effects); `ACTION-COUNT` checks the total. Live tests observe engine state through `DISPLAY`/`DEVICE`/program output instead. |
| `// VERSION: N` | Target compiler version (both backends). |

The accurate scenario builds named devices/messages/switch/memory blocks with
real `sensor` properties, applies `control enabled/config/color/shoot`, advances
`@tick`/`@time` at 60 Hz, and records actions. Engine-coupled tests (world
processor, display rendering, real unit AI) still belong on `live`.
The live runner also accepts `LIVE-DEVICE: ... items=copper:100,lead:20
liquids=water:5 health=30` and generic `UNIT: <selector> <field> <value>`,
`UNIT-APPROX: <selector> <field> <tolerance> <value>`, and `UNIT-COUNT: N`.

- Run from `testers/unit_tests`:

```powershell
node ..\tools\stdlib.mjs
node ..\tools\stdlib.mjs --json
node ..\tools\stdlib.mjs --strict-live
```

- Regenerate the size table in `docs/STANDARD_LIBRARY.md`:

```powershell
node ..\tools\docsize.mjs --write ..\..\docs\STANDARD_LIBRARY.md
```
