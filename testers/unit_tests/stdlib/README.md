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
  `FLAG`, `TILE`, `SIZE-MAX`, `LIVE-EXPECT-ERROR`.
- A test should assert one fact once. Use `EMIT` only for shape/layout facts
  that behavior tests cannot observe, and add `NO-MEMORY`/`nomem/` coverage
  where the module promises zero memory.
- Long-running programs in `accurate` mode must carry `// TICKS: N` (or stop
  explicitly); live tests use `// LIVE: ticks=N ...`.
- Run from `testers/unit_tests`:

```powershell
node ..\tools\stdlib.mjs
node ..\tools\stdlib.mjs --json
node ..\tools\stdlib.mjs --strict-live
```
