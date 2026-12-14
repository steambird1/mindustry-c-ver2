# mindustry-c: A JavaScript program compiling C code to Mindustry Assembly

[中文 README](https://github.com/steambird1/mindustry-c/blob/main/docs/LiyueSprache/README.md)

## What is Mindustry-C?

Mindustry-C compiles a C-like dialect to Mindustry logic instructions. It is
not a hosted C implementation: there is no operating system, file I/O, or
dynamic allocation; values live in processor registers or linked memory
blocks. The language and library references below describe the exact
differences.

## Documentation

- [Language differences from C99](docs/DIFFERENCES_FROM_C99.md)
- [Standard library and built-in reference](docs/STANDARD_LIBRARY.md)
- [Types and functions (short, older)](docs/TYPES_AND_FUNCTIONS.md)
- [ASM statement](docs/asm.md)
- [Pseudo list](docs/PSEUDO_LIST.md)
- Current work and known gaps: [OPEN_WORK.md](docs/OPEN_WORK.md)

## Current status

Complex types are supported: structs, fixed arrays and array handles,
memory/register/encoded/remote array layouts, ordinary address pointers and
one-word `byname` pointers, function pointers, and `remote` variables. Some
C99 forms are intentionally unsupported or limited; the language reference is
authoritative.

----

Please notice that: Mindustry-C has a number AI-generated code. The AI tool used in this project is DeepSeek (for individuals), Hunyuan 4 Preview and OpenCode's Big Pickle.

> I have no time to code completely, though. I've written only prompts and some parts of code -- However, the percentage of AI code is surging because agents ARE reliable at least so far.
> (AI is just no so realiable as I've expected)
> * This piece of text is clarified on 19 Mar.

Mindustry-C aims to compile C code (more precisely, a C dialect I've defined) to Mindustry Assembly, a brain-racking language for most of us.

There have been many similar softwares aiming at using languages like C/C++ (alike grammar) or Python to code in Mindustry, but they aren't so effective. So here we are.

## Installation

Installation is not needed. Just download `main.html` and all javascript files and ensure that you have Internet connection (UI requires Bootstrap from CDN; or the display might be a little bit weird).

Then, **start a server and browse `main.html` from it (or you will be blocked by CORS policy of browsers)**.

(If you use Windows, then `start.bat` can do these for you.)

Execute the following command in the root directory of the download files if you have python 3:

```
python -m http.server
```

Or [if you want to make it 100% steambird-made](https://github.com/steambird1/MinServer-Old).

For grammar introduction (about the features unique to Mindustry-C) and examples, see the documentation links above and the `testers` directory.

## Command-line compiler

`mindc-cli.mjs` compiles a program from a terminal. It needs Node.js 22.7 or
newer (the repository's `.js` modules are ES modules and there is no
`package.json` to declare that); no installation step is required.

```
node mindc-cli.mjs -m cell1=64 program.c -o program.mlog
node mindc-cli.mjs program.c                 # generated code to stdout
node mindc-cli.mjs --json program.c          # machine-readable report
node mindc-cli.mjs --help
```

There is no default memory block: a program that needs memory must be given
`-m name=size[:private|shared[:stableId]]`. The browser IDE defaults to
`cell1` with 64 cells, but the CLI does not decide that for a program. `-I`
adds header and extension search directories; `#include "*.js"` extensions are
loaded from disk automatically.

One input is one processor program. Several inputs are compiled independently
and are never linked into one program:

```
node mindc-cli.mjs a.c b.c --out-dir build --check-layout
```

Each program gets its own `.mlog`. `--check-layout` compares the shared-memory
manifest of every program against the first input and exits with code `4` when
they disagree; this is the only cross-program fact the compiler can check
statically (`remote` targets are runtime names). `--memory-for <input>=<blocks>`
replaces the memory blocks of one program.

Exit codes: `0` success, `1` compile error, `2` usage/IO, `3` internal
compiler error, `4` shared layout mismatch.

## Features about Mindustry-C

- C-like core: functions, structs, pointers, arrays, `typedef`,
  `for`/`while`/`do-while`/`switch`, `break`/`continue`/`return`.
- C99 conveniences: `//` comments, `bool`/`true`/`false`, `inline`,
  declarations in `for` initializers, designated initializers (`.field =`,
  `[index] =`), standard compound literals `(type){...}`, and function-like
  macros with `#`, `##` and `__VA_ARGS__`.
- C surface: real `enum` (including `typedef enum`, and enum-typed struct/union
  members and function parameters/returns), `typedef struct { ... }
  Name;` (anonymous, tagged, self-referential), short-circuit `&&`/`||` and
  single-branch `?:`, `printf` (literal format; `%d/%i/%u/%f/%s/%%`;
  v150+ uses `format`, older targets use several `print`s; constants are folded,
  and runtime integer width, explicit-precision floats and v150+ strings are
  formatted by inline code or the `__printf_*` helpers), `assert`, and
  `<stdbool.h>`/`<stdio.h>`/`<assert.h>` compatibility headers.
- Multidimensional arrays are row-major and can be held in memory, registers
  or encoded tables. Nested subscripts flatten to `i * dim1 + j`; a handle is
  a flat 1D span, so `int s[]` can receive a multidimensional array and
  `lenof(s)` is its total element count. Register arrays also accept `byname`
  pointer elements and flat registry-struct elements (coordinates, bitfield
  storage cells and `byname` members included); ordinary pointers/aggregates
  use memory. Lookup arrays accept single-cell elements and one-register packed
  structs; multi-register structs fall back to the register layout. `remote`
  arrays may keep their shape or use a flat view; register
  struct elements are addressed leaf by leaf, and `byname` members are
  owner-relative (`#pragma checkRemote` controls the runtime device check).
  A remote array must be bound with `remote(device, name[, layout])`;
  `array(...)` alone describes local storage and is rejected.
- C99 compatibility headers: `stddef.h`, `stdint.h`, `limits.h`, `float.h`,
  `ctype.h`, `stdlib.h` (atoi/strtol/div/exit subset), `string.h` extensions,
  `inttypes.h`, `iso646.h`, `stdalign.h`, `stdnoreturn.h` and `errno.h`.
  `assert` honours `NDEBUG`; `_Static_assert`/`static_assert`, `__func__` and
  `restrict` are supported. `packed.h` provides 4/8/16-bit packed arrays over
  ordinary cells.
- Declarations: function prototypes (including `auto` patterns), struct/union
  forward declarations (`struct P;`, `typedef struct P P;`), and block-scope
  typedefs, struct definitions, enums and prototypes with shadowing. Nested
  function definitions and C11 anonymous members are not supported.
- Data layout: multi-member `union` overlays members in memory; unsigned and
  signed bitfields pack LSB-first into 52-bit cells in both register and memory
  structs. Cross-type union reads are value aliases, not byte-level casts.
- C characters and native strings are separate: `char` is a one-cell
  character/number with real `char*` pointers and NUL-terminated arrays;
  `string_t` is the one-cell Mindustry string value. `#include <string.h>`
  provides a length-bounded read-only `string_view` and message-board
  concatenation (v150+ for character-level operations).
- Storage durations: automatic locals per call; `static` within one run;
  `persistent` across processor restarts; ordinary file-scope variables reset
  each run.
- Preprocessor: `#define` (object-like and function-like), `#undef`,
  `#if`/`#elif`/`#else`/`#endif`, `#ifdef`/`#ifndef`, `#include`, `#pragma`.
  `goto` and VLAs are rejected.
- Mindustry types: `device`, `content_t`, `null_t`, `item_t`, `liquid_t`,
  `unit_t`, `block_t`, plus `remote` bindings.
- `auto device` startup binding, plus `getlink` for runtime link access.
- Arrays: fixed-size arrays, deduced last dimension, open array handles,
  and `traditional` / `embedded` / `encoded` / lookup layouts.
- Pointers: ordinary two-word address pointers and one-word `byname` name
  pointers; `#pragma optimize(pointer)` and `struct_pointer`.
- `auto` parameters, `auto` struct members, and function overloading.
- `remote` access to another processor's variables, arrays, and pointers.
- `shared` memory: configure a block as `shared`, place objects with
  `shared T data[...]`, and store portable pointers with `shared T *p` or
  `shared T *shared slot`. Ordinary pointers convert to shared implicitly;
  the reverse needs an explicit cast. Pointers nested in a shared struct,
  union or array must point at shared memory too. `memsp` with a literal
  address folds into a shared pointer when its landing block is shared.
  Shared accesses are observable (not deleted by the optimizer), but atomicity
  and ordering are the program's responsibility, as with `remote`. Private and
  shared blocks have independent chains and role-relative `(int)p` bases.
- `= noinit` on a declarator skips all startup initialization:
  `int buf[64] = noinit;`, `shared int buf[64] = noinit;`. An explicit array
  layout can be requested at the same time with
  `array("<layout>", noinit)`, for example
  `int reg[64] = array("embedded_divided", noinit);`. `encoded` has no startup
  write to skip and rejects the combination.
- Memory blocks, function stack, recursion (memory-heavy), `asm`, and raw
  Mindustry instructions.
- Optimizer: constant folding, loop simulation, constant switch folding,
  encoded switch dispatch, dead-code removal, inlining. Loop unrolling is
  deliberately not done.

## Notice

1. Memory is required for:

- `volatile` variables;
- recursive functions (all their symbols go to memory);
- `array("traditional", ...)` arrays;
- ordinary `&x` pointers that cannot use a name;
- objects too large or otherwise unsuitable for registers.

Arrays can also live in registers, encoded strings, or a one-word handle, so
“array” no longer implies a memory block.

2. A non-recursive function can keep its locals in registers, but arrays,
`volatile` variables, and address-taken locals may still require memory.

3. A normal pointer is two words (block + position). A `byname` name pointer
or an array handle is one word; use `widthof` to see the difference.

4. `union` and bit-fields are a documented, deliberately non-C99-compatible
move: multi-member unions live in memory and cross-type reads are value
aliases; bitfields are capped at 52 bits per cell. Treat them as Mindustry-C
types, not as a byte-exact C layout. Forward declarations and function
prototypes follow C's declaration rules, with the limitations listed in the
language reference.

Recursion is supported but expensive and less predictable; prefer globals and
iterative code. Avoid declaring memory-demanding variables in non-main
functions when a global would do. Memory layouts may also reserve block
metadata; small arrays can often use register or encoded layouts instead.

## An Overview of Special Grammar

### Specialized for Mindustry

- `device` describes building/unit handles; `content_t` describes content
  handles. `item_t`, `liquid_t`, `unit_t`, and `block_t` are narrower content
  types; `null_t` can hold any value.
- Use `auto device conveyor1;` to bind a linked device at startup (`auto` is
  required).
- Use file-scope `extern` to keep a processor variable visible to other
  processors by name; `remote(processor, name)` binds such a variable/array/
  pointer on the other side. This is not C external linkage.
- `remote int *p` and `int *remote p` mean different things: which side stores
  the pointer depends on where `remote` is written.
- `int *byname p` / `byname(&x)` stores a variable name in one register; such a
  pointer cannot be used for pointer arithmetic.
- Builtin output parameters (`ulocate`, `ucontrol`, and JS extension functions
  that declare `nominalPointers`) are written as `&x`. The old
  `(volatile T*)` output-cast spelling has been removed.
- Function pointers need a concrete `typedef`; an `auto` function needs a
  concrete version to take its address.
- `array("...", {...})` requests an array layout; see the language reference
  for the available layouts.

### Different from C/C++

- Empty initializer lists are not a reliable form. `int a[] = {1, 2, 3};` is
  supported: the last dimension is deduced from the initializer.
- String literals are native `string_t` values. `char` is an ordinary
  one-cell character/number; `char*` is a real pointer to a `char` array, and
  `const char*` may point at a literal. `#include <string.h>` provides
  length-bounded `strlen`/`strcpy`/`strcat`/`strcmp` and a read-only
  `string_view`.
- The complete list is in [DIFFERENCES_FROM_C99.md](docs/DIFFERENCES_FROM_C99.md).
