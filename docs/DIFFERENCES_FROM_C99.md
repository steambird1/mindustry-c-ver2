# Mindustry-C 与 C99 的差异

本文只记录**语言、类型系统、内存模型、预处理器和编译器扩展**。标准库函数、`include/*.h` 里的函数以及 Mindustry 指令包装见另一篇：

- [STANDARD_LIBRARY.md](STANDARD_LIBRARY.md)

Mindustry-C 的目标是“写起来像 C，编译到 Mindustry 逻辑指令”。它不是宿主机上的 C 编译器：没有操作系统、文件、进程、标准输入输出和动态内存分配，程序运行在逻辑处理器里，值放在寄存器或链接的内存块中。

---

## 1. 程序模型

- 入口是 `void main()`。`main` 的返回类型会被忽略，通常写 `void`。
- 程序编译成一条 Mindustry 逻辑指令流，处理器会反复执行；`stop()` 停机，`end()` 结束当前这一轮。需要保持状态时通常写成 `while (true) { ... }`。
- 没有 `argc` / `argv`，没有进程退出码，没有文件、网络或线程。
- `print()` 只是写入处理器的输出缓冲；真正发送到消息板/显示器通常还要 `printflush(device)`。
- 目标版本由编译器配置决定，默认是 `154.3`。名称指针、encoded 数组等特性需要 v150 或更高；见 §7、§8。

一个最小程序：

```c
auto device message1;

void main() {
    print("hello");
    printflush(message1);
    stop();
}
```

`auto device message1;` 不是 C 的 `auto`，见 §6.1。

---

## 2. 不支持或语义不同的 C99 特性

| C99 特性 | 当前状态 |
|---|---|
| `goto` / 标签 | **不支持**。词法分析能识别 `goto`，但语法分析会拒绝。需要提前退出时用 `break`、`continue`、`return` 或重构控制流。 |
| 变长数组（VLA） | **不支持**。数组维度必须是编译期常量；`int a[n];` 会报 “Variable length arrays are not supported”。 |
| C 字符串 / `char *` | 字符串字面量是 `string_t`（Mindustry 原生字符串值），不是 `char *`。`const char* p = "hi";` 可以指向只读字符数组；`char* p = "hi";` 会被拒绝；需要可写副本时写 `char a[] = "hi";`。 |
| 用户自定义可变参数函数 | **不支持**。`print`、`draw` 等内置函数和扩展可以变参；普通函数参数表必须固定。 |
| `printf` / `scanf` / `FILE` / `malloc` / `free` / `str*` 等 | `printf` 是编译器内建（格式串必须是字面量；支持 `%d/%i/%u/%f/%s/%%`；v150+ 用 `format`，低版本逐段用 `print`；常量参数编译期格式化，运行时整数宽度/显式精度浮点/v150+ 字符串宽度精度可用）；`assert` 也是内建；`scanf`、`FILE`、动态分配不提供；`strlen`/`strcpy`/`strcat`/`strcmp` 由 `include/string.h` 按 `char*` 提供。见 [STANDARD_LIBRARY.md](STANDARD_LIBRARY.md)。 |
| `setjmp` / `longjmp`、信号、线程、文件 | 不提供。 |
| 联合体（`union`） | **布局已支持**：所有成员 offset 0、大小为最大成员；多成员 union 目前强制放内存。跨不同类型读取是**数值别名**，不是 C 的字节级 bitcast。union 内位域暂不支持。 |
| 位域（bit-field） | 按声明顺序 LSB-first 打包，每 cell 最多 52 bit；写入按宽度掩码。**只有声明里显式写了 `signed` 的字段读取时做符号扩展**（`signed`、`signed int`、`signed char`、`signed long` 都算）；裸 `int`/`char`/`short`/`long` 和 `unsigned` 一律按无符号读——这是本方言的约定，宿主 GCC 则把裸 `int` 位域当有符号。`bool` 位域合法，但宽度只能是 1（`_Bool` 只有 1 个值位）。`&bitfield` 会被拒绝；寄存器和内存结构体的初始化列表都支持位域打包。 |
| `char` 作为小整数 | **已支持**：`char c = 'A';` 和 `char c = 65;` 都得到 65，`char` 通常参与数值运算。没有 8 位宽度、回绕或有符号性；所有标量都是 1 个 cell。 |
| `bool` 参与位运算 | **支持 `&`、`\|`、`^`**：接受 `bool` 操作数，结果类型仍为 `bool`（C 会把 `bool` 整型提升为 `int`，结果也是 `int`）。这三个运算符**两边都会求值**，可以作为 `&&` / `\|\|` 的非短路写法。移位 `<<` / `>>` 和一元 `~` 仍只接受整型。 |
| `auto` 类型推断 | 不支持 `auto x = ...;`。`auto` 是限定符/存储类，只用于 `auto device`、`auto` 参数/结构体成员等，见 §6。 |
| 函数原型 | **支持**：`int f(int);` 让调用可以出现在定义之前；原型和定义按参数类型合并为同一条目，重复原型允许，返回类型不一致或重复定义报错。从未调用的原型可以没有定义；调用了却没有定义会报 “declared but never defined”。`auto` 函数的原型并入模板条目，只有定义展开具体版本。 |
| 结构体/联合体前向声明 | **支持**：`struct P;`、`union P;`、`typedef struct P P;` 创建不完整类型，后续定义原地补全同一个 `TypeInfo`，因此指针、typedef 别名和互指结构体保持身份。不完整类型只能通过指针使用；按值声明变量、成员或对它做 `sizeof` 会报错。模板结构体（含 `auto` 成员）同样适用。 |
| 块作用域声明 | **支持**：块内可以写函数原型、`struct`/`union` 定义或前向声明、typedef 和 enum；局部 tag/typedef 会遮蔽外层同名类型，离开块后消失。块内原型可以指向后面的全局定义。**嵌套函数定义**仍被拒绝（C 只允许块内声明，不允许定义）。 |
| C11 匿名成员 | **不支持**，也不计划支持：`union { union { int a; int b }; int c }` 这类形式会被拒绝。 |
| C 的独立编译/链接 | 没有。整个程序是一个翻译单元；`extern` 不是 C 的外部链接，见 §5。 |
| 空初始化列表等边界形式 | 行为以当前编译器为准；数组初始化建议显式写出长度或初值。 |

`int a[] = {1, 2, 3};` 现在可以从初始化列表推导最后一维；不带初始化列表的 `int a[];` 不是数组，而是“以后绑定到某个数组”的一字句柄，见 §7.3。

`enum`（含匿名/typedef，可作为 struct/union 成员和函数参数/返回值）和 `typedef struct { ... } Name;` 现在受支持；`union` 是多成员内存重叠布局，位域是 52-bit 打包布局，具体限制见上表。

`bool` 的每个写入点都会把非 bool 值规范化为 0/1：声明初始化（`bool b = 2;` 得到 1）、赋值、函数实参和返回值、初始化列表，以及 1-bit `bool` 位域。`||` 对整数操作数也返回 0/1（`1 || 2` 得到 1，而不是按位或的 3）；`&&`/`||` 仍然短路。浮点操作数的 `||` 不能使用位或（`0.5 | 0.5` 会先截断成 0），因此走短路分支。

---

## 3. 内建类型

### 3.1 基本类型

`int`、`char`、`float`、`double`、`long`、`short`、`signed`、`unsigned`、`bool`、`void` 都可以作为类型名。所有**基本标量**在 Mindustry 里都占 1 个单元/寄存器；不要按宿主机的 32/64 位去理解它们。`char` 是普通的 1-cell 数值/字符类型；原生 Mindustry 字符串是独立的 `string_t`。

基本类型也支持 C 的多词写法，词的**顺序随意**：`unsigned int`、`unsigned long`、`unsigned long long`、`long long int`、`signed char`、`short int`、`long double`、`int unsigned` …… 组合之后仍然只是一种 1-cell 基本类型，词的多少不改变宽度、回绕或运算。内部会把这些词折叠成一个类型名（类型系统只认这一个名字）：`char` 和 `double` 保留（`signed char`/`unsigned char` → `char`，`long double` → `double`）；出现 `signed`/`unsigned` 时取它（`unsigned long` → `unsigned`、`signed short` → `signed`）；否则取 `long`/`short`/`int`（`long long` → `long`）。非法组合——`long float`、`long char`、`signed unsigned`、三个 `long`、`unsigned bool` 等——报 `Invalid type specifier '...'`。

```c
int a = 1;
char c = 'A';       // 65
string_t s = "hi";  // 1-cell Mindustry string
float b = 2.5;
double d = 3.5;
bool ok = true;
unsigned int flags = 0;
unsigned long long addr = 0;
signed char delta = -1;
long double ratio = 1.5;
```

### 3.2 Mindustry 专用类型

| 类型 | 宽度/存储 | 说明 |
|---|---|---|
| `device` | 1 个寄存器 | 建筑/单位句柄。通常用 `auto device` 在启动时按链接名绑定。 |
| `content_t` | 1 个寄存器 | 内容（物品、液体、单位、方块）的句柄。 |
| `item_t`、`liquid_t`、`unit_t`、`block_t` | 1 个寄存器 | 更具体的内容类型；可转换到 `content_t`。 |
| `null_t` | 1 个寄存器 | 可容纳任意值，`null` 的类型；`sensor()` 返回它。 |
| `string_t` | 1 个寄存器 | 原生 Mindustry 字符串值；字符串字面量是 `string_t`。支持 `@size`、`s[i]`、`print`（索引/长度需要 v150+）。 |
| `char` | 1 个寄存器 | 普通字符/数值；`'A'` 是 65。`char[]` 是 C 数值数组，`char*` 是普通指针。 |
| 指针 | 2 个寄存器 | 普通内存指针：`block` + `position`。`char*` 与 `int*` 表示相同。 |
| `*byname` 指针 | 1 个寄存器 | 名字指针，指向寄存器/变量名，见 §8。 |
| 数组句柄 | 1 个寄存器 | 无地址数组、remote 数组、embedded 数组等的打包句柄，见 §7。 |
| 数组（内存布局） | 2 个寄存器 | 块号 + 偏移；元素本身在内存里。 |

`device` 和 `content_t` 是句柄类型。当前版本不建议把它们放进数组或结构体成员；某些位置会被静默转成布尔值。`item_t` 等更具体的内容类型限制稍少，但也建议先看测试/类型检查结果。

### 3.3 `sizeof`、`widthof`、`lenof`

这三个概念回答不同的问题：

| 表达式 | 回答 |
|---|---|
| `sizeof(x)` | 这个**值自身**占多少内存单元。普通标量 1；具体内存数组是元素数 × 每元素单元数；运行时句柄是 1（它本身就是一个打包值）；编译期别名（`int s[] = mem;`）仍然是那个数组，按数组算。 |
| `widthof(x)` | 值占多少**寄存器**。普通标量 1；普通指针 2；`*byname` 1；句柄 1；内存数组 2；开放句柄 1。 |
| `lenof(array)` | 数组元素数。多维数组先给行数，`lenof(grid[0])` 给一行的长度；对指针使用 `lenof` 会报错。 |

```c
int mem[4];
int open[];
print(sizeof(mem));   // 4 个内存单元
print(widthof(mem));  // 2（block + position）
print(widthof(open)); // 1（句柄）
print(lenof(mem));    // 4
```

`sizeof`/`widthof` 是编译期量；`lenof` 对开放句柄可能在运行时从打包句柄里取长度。

`sizeof("hi")` 是 3（C 字符数组，含 NUL），`sizeof(char)` 是 1，`sizeof(string_t)` 是 1（原生字符串值）。`char*`/`const char*` 的 `widthof` 是 2。

---

## 4. 存储类与限定符

除了 C 的 `const`、`volatile`、`static`、`extern`、`register`，Mindustry-C 还使用：

| 限定符 | 作用 |
|---|---|
| `const` | 常量/只读；要求初始化（`auto device` 例外）。const 数组可能被编码成寄存器表/字符串表。 |
| `volatile` | 强制变量放在内存中，不参与常量传播。`(volatile T)(expr)` 是“原样传递”的**值**转换；输出参数不再用 `(volatile T*)`，统一写 `&x`。 |
| `static` | **本次运行内持久**：跨函数调用共享，但每次程序从头执行时重置；不提供 C 的独立编译/链接模型。 |
| `persistent` | **跨运行持久**（Mindustry-C 扩展）：处理器/程序加载后只初始化一次，跨多次运行保留。 |
| `extern` | 文件作用域的处理器变量，其他处理器可以用 `remote` 按名字访问；不是 C 的外部符号链接。 |
| `register` | 请求放在寄存器中；结构体/数组也可以 `register`（会使用 embedded 布局）。 |
| `near` | 存储位置限定符：要求分配在“近”内存/同一内存块附近，避免跨块。它不改变值的宽度。可用于函数返回类型（`near int *f()`）；声明说明符里的 `near` 作用于最外层指针，内层指针要写 `*near`。 |
| `remote` | 变量/数组/指针位于**另一个处理器**，见 §9。位置很重要：`remote int *p` 与 `int *remote p` 含义不同。 |
| `byname` | 指针用“名字”表示，1 个寄存器，见 §8。 |
| `shared` | 地址空间限定符。`shared T *p` 表示目标在共享内存；`shared T data[4]` 表示对象放在共享块；`shared T *shared p` 表示指针对象本身也放在共享块。见 §5.2。 |
| `auto` | 不是类型推断；用于 `auto device`、`auto` 参数/结构体成员，见 §6。 |

`inline` 是 C99 关键字；它可以让函数内联。`#pragma noinline` 可以阻止自动内联，`inline` 关键字的优先级更高。

`= noinit` 不是限定符，而是声明符上的特殊初始化写法：

```c
int buf[64] = noinit;
shared int shared_buf[64] = noinit;
persistent int state[8] = noinit;
```

- 它告诉编译器**不要生成任何启动初始化**：不清零、不执行初值、不写 `static` / `persistent` 的 lifetime tag；
- 值和内存/寄存器里原有的内容一致；读之前不写是未指定的；
- 寄存器和内存对象都可以用；寄存器数组只是跳过逐元素写入；
- 不能和初值列表、`const`、`extern` 同时使用；
- 需要指定数组布局时，把 `noinit` 写成 `array("...", noinit)` 的第二个参数（见 §7.2）：
  `int reg[4] = array("embedded_divided", noinit);`；
- `encoded` 表本身就是常量内容，没有启动写入可跳过，`array("encoded", noinit)` 会报错；
  显式 `embedded_lookup*` 则允许 `noinit`，它跳过元素寄存器的写入；
- 数组维度仍然必须给出或能从初值列表推导，`noinit` 不能提供长度；
- 优化器不能假设 `noinit` 对象的初值为 0。

`noinit` 不提供生命周期保证：寄存器在程序重启时可能保留值，但处理器重建后会重置；要跨重建保留，使用内存 + `persistent`。

---

## 5. `extern`、`static`、`persistent` 和内存

- `extern int c = 10;` / `extern int c;` 在文件作用域声明一个“处理器变量”。同一程序里的其他代码可以按名字访问它，其他处理器可以通过 `remote(processor, c)` 访问它。
- 如果 `extern` 声明带有显式初始化器，初始化仍然在本侧执行，并且在每次程序运行到该位置时重新赋值；不带初始化器的 `extern` 由它的所有者维护，不在本侧重置。
- 存储期可以与 `extern` 组合：`extern static` 是“本次运行内只初始化一次 + 可外部访问”，`persistent extern` 是“跨运行只初始化一次 + 可外部访问”。`extern` 本身不强制变量放在内存或寄存器，布局仍由类型、`volatile`、取地址和数组布局决定。
- `extern` 变量会被保留下来，不因为“本程序没读”而被删除；它对跨处理器通信很重要。
- `extern` 数组按**实际表示**对外导出：memory 布局导出 `<name>_block` / `<name>_pos`，寄存器布局导出 `<name>_i`；register struct 数组导出每个存储叶子 `<name>_<i>.<leaf>`（lookup 布局导出内容名）。编译期别名 `int w[] = s;` 在导出和 `remote()` 中解析到根数组 `s`；运行期句柄没有稳定的外部元素名。
- 对 `extern` 数组句柄只发出警告：它仍然可以作为本地句柄使用、仍然受“类似 volatile”的优化限制，但不会导出元素名，`remote()` 也不能以它为绑定目标。
- 多维寄存器/lookup 数组支持单 cell 元素和单寄存器叶子的 register struct；普通指针/数组/union/需要 memory 的 struct 元素使用 memory 布局。多维数组按行优先展平，`a[i][j]` 会编译成 `a[i * dim1 + j]`；`lenof(a)` 仍返回最外层维度。`remote()` 数组也支持 shaped/扁平多维视图和 register struct 元素。
- `static` 是**本次运行内持久**：同一运行里的多次函数调用共享一个对象；程序从头开始下一次运行时，初始化 tag 重置，带初始化器的 static 会重新初始化，未初始化的 static 会被显式置零（指针除外）。
- `persistent` 是**跨运行持久**：处理器/程序加载后初始化一次，后续运行继续使用同一个对象；它和 `static` 一样不能被内联复制。
- 文件作用域的**普通变量默认按运行重置**：有初始化器时每次运行执行初始化，没有初始化器时显式置零（指针除外）。需要跨运行状态时写 `persistent`，不要依赖未初始化全局变量的“碰巧保留”。
- **指针不置零**：未初始化的 `static`/`persistent` 变量会被置零，但指针（以及含指针的成员/数组）是例外。Mindustry 没有“运行时崩溃”这回事，也较难定义无歧义、零成本的绝对 0 地址；把 0 写进指针（尤其是 `block`/`pos` 两个字）并不是有意义的初始化。因此 `static`/`persistent` 指针必须在读取前显式赋值，不要依赖默认值。
- 结构体的置零/初始化会递归到嵌套结构体：非指针成员（含数组里的非指针元素）正常置零或按初始化列表赋值，只有指针成员被跳过。
- 含 `static`/`persistent` 局部变量的函数不会被内联；否则每个调用点会得到自己的副本，破坏“同一个 static 对象”的语义。`inline` 关键字也不能覆盖这个硬性限制。
- 普通局部变量优先放在寄存器；以下情况会落到内存：
  - `volatile`；
  - 取地址后需要真实地址的普通指针；
  - 递归函数里的符号；
  - 嵌入数组/结构体的结构体；
  - 显式请求 `array("traditional", ...)` 的数组；
  - `near` 要求同块分配的对象。
- `static`/`persistent` 本身只决定生命周期；它们是否在寄存器或内存仍由类型、`volatile`、取地址、数组布局等决定。
- 内存来自链接到处理器的 memory cell/bank。没有链接内存块时，某些程序会直接报错（尤其是递归、显式内存数组、`volatile` 等）。

### 5.1 存储期速查

| 位置 | 生命周期 | 初始化 |
|---|---|---|
| 普通局部变量 | 一次函数调用 | 每次调用 |
| `static` 局部/全局 | 本次运行 | 第一次使用/运行开始；未初始化时置零（指针除外） |
| `persistent` 局部/全局 | 处理器/程序生命周期 | 加载后第一次使用；未初始化时置零（指针除外） |
| 文件作用域普通变量 | 本次运行 | 每次运行重新初始化或置零 |
| `extern` / `remote` | 由所有者/另一端决定 | 不在本程序重置 |

### 5.2 共享内存与 `shared`

内存块配置现在有“用途”和“稳定 ID”：

- `private`（默认）：承载栈、私有全局变量和临时量；
- `shared`：承载 `shared` 对象和共享指针槽；只有共享块有稳定的 `stableId`。

```c
shared int data[4];            // 对象放在 shared 块
shared int *p = &data[1];      // 目标在 shared 块；p 本身是私有指针
shared int *shared volatile slot;  // 指针对象也放在 shared 块
```

- `shared T *p` 只描述**目标**；`p` 的存储仍是私有的，除非再写 `*shared`。
- `shared T x` / `shared T *shared p` 只允许文件作用域对象；局部 `shared` 对象没有固定块，会被拒绝。
- `int *shared p` 把普通指针放进共享块，但指向私有数据时值不可移植，编译器会要求写成 `shared T *shared p`。
- **存放在共享存储里的指针必须指向共享内存**，这条规则递归到 struct/union 成员和数组元素。`shared struct S { int *p; }` 会被拒绝；成员应写成 `shared int *p`。
- 共享存储里的指针不能是 `byname` / `byvaluename` / `near` / `remote` 表示，也不能是函数指针或 `device` 句柄；这些都不是另一端可解析的内存地址。
- `shared` 不能修饰结构体成员或 typedef：成员没有自己的存储，typedef 没有对象可放置。`typedef shared int *p` 合法（`shared` 在 pointee 上），`typedef shared int sint` 会被拒绝。
- 共享对象和共享指针槽的读/写在优化器里视为可观察（类似 `remote`）：写不会被删除，读不会被提升。但**原子性、顺序和互斥仍由开发者负责**：共享指针槽是 2 个 cell，读写可能撕裂，需要握手/flag 或单 cell 编码。
- 两个处理器都声明同一个 `shared` 对象时，默认都会执行它的初始化。非 owner 侧应写 `shared extern`（不带初值），或者双方都用 `= noinit`，避免后启动的一方重置先启动的状态。

地址空间转换规则：

- 普通指针 → `shared` 指针：允许隐式（类似 `T*` → `const T*`），因为增加了“可在另一侧解析”的承诺；
- `shared` 指针 → 普通指针：必须显式 cast，因为会丢掉可移植的 building/stable-id 表示；
- `shared` 与 `byname` / `byvaluename` / `remote` / `near` 之间不转换：它们不是同一类地址，显式 cast 也会被拒绝。

`memsp` 的静态地址也可以直接变成共享指针：

```c
auto device bank2;
shared int *p = (shared int*)memsp(bank2, 8);
```

- `memsp` 是**单块地址**：地址 0 是起始块的第一个可用 slot，地址不会进入下一块。字面量越界会在编译期报错；运行期越界属于未定义行为；
- 从 `memsp` 初始化的指针按单块指针处理（`p[1]` 只加偏移，不走块链），即使声明类型是普通 `T*`；
- 起始块和字面地址在编译期已知时，landing 块必须是 `shared`，否则报错；
- 运行期地址无法证明 landing 块，暂不支持转 `shared`；
- `memsp_near` 是 near 指针，和 `shared` 语义冲突，拒绝转换。

两个处理器必须使用相同的共享块配置和相同的 `shared` 对象声明顺序；`stableId` 可以显式配置，留空时按共享块声明顺序分配。私有栈不会再落入共享块，避免共享指针误指栈帧。

private 和 shared 使用**各自独立的块链和基址**：

- 私有指针只在私有块之间走链，shared 指针只在共享块之间走；
- 私有分配不会因为栈/全局变大而溢出到 shared 块，反之亦然；
- `(int)p` 是各自地址空间内的相对地址：private 基址只累加 private 块，shared 基址只累加 shared 块。两边的整数可能数值相同；从整数转回指针时由**目标类型**选择地址空间（`(int*)i` 走 private，`(shared T*)i` 走 shared）；
- 共享指针暂不跨块；共享块的 slot 0/1 写的是程序级 **stable id**（不是本地 link id），所以两个处理器共享同一物理块时写出的元数据一致。私有块的 slot 0/1 仍是本处理器的 link id。

---

## 6. `auto`：设备、参数模板和结构体模板

### 6.1 `auto device`

```c
auto device message1;
auto device cell2;
```

这是**按链接名绑定设备**的声明，通常放在文件作用域。编译器会在启动时扫描链接的建筑（`getlink`/链接扫描），把名字解析成 `device` 句柄。`auto device` 不是 C 的 `auto` 存储类，也不是类型推断。

也可以用 `getlink(index)` 在运行时取设备。

### 6.2 `auto` 参数：按表示生成版本

`auto` 参数表示“这个参数可能有不同的底层表示”，编译器会为每种实际调用生成一个版本：

```c
#pragma overload(auto)
void fill(auto int s[4]) { s[0] = 1; }

int mem[4];                       // 内存数组：传 block/position
int reg[4] = array("embedded_divided", {0,0,0,0}); // 寄存器数组：传句柄
```

- 数组可以以内存指针、寄存器数组句柄、remote 数组句柄等形式传递；
- 指针可以以普通地址或 `byname` 名字指针传递；
- 结构体可以以内存地址或成员名字包传递；
- 普通标量没有“多种表示”，`auto int x` 等价于 `int x`，但仍然可以参与重载。

`auto` 版本只在需要时生成。`#pragma noinline` 常用于观察生成的多个版本；不加时函数可能被内联，版本就看不到了。

### 6.3 `auto` 结构体成员：结构体模板

```c
struct tmpl {
    auto int *p;   // 每个实例决定：名字指针还是普通地址
    int n;
};
```

`auto` 成员让结构体成为一个“模式”。每个实例根据实际赋值/使用，决定该成员存名字还是存内存地址；不同实例可以成为不同表示的类型。只有平坦结构体（没有嵌入数组/结构体）适合这种用法。

`auto` 成员也决定**地址空间**：

- `shared struct tmpl t;` 的 `auto` 指针成员自动成为 shared 指针（指向 shared 内存）；
- 私有实例按赋值在名字指针/普通地址之间选择；
- 同一个 struct 定义可以同时用于 shared 和 private 存储，不需要写两个版本；
- shared 实例的指针成员不能指向私有对象；这种赋值会被拒绝。

### 6.4 函数重载

同一名字可以声明多个函数，按参数个数和类型选择；这是 `#pragma overload(default)` 的默认行为。`#pragma overload(auto)` 额外启用 `auto` 参数/模板结构体的按表示特化；`#pragma overload(none)` 禁止重载和 `auto` 参数。

函数指针指向 `auto` 函数时，指针类型必须是具体版本；间接调用选中那个版本。

---

## 7. 数组

### 7.1 定长数组

```c
int a[4];
int b[2][3];
int c[4] = {1, 2, 3, 4};
int d[] = {1, 2, 3};       // 从初始化列表推导最后一维
```

- 维度必须是编译期常量；VLA 不支持。
- 多维数组是“数组的数组”；`lenof(c)` 给第一维，`lenof(c[0])` 给第二维。
- 内存数组的元素在链接的内存块里；如果编译器选择寄存器布局，元素会变成寄存器/选择链/编码表。

### 7.2 数组布局请求

```c
int mem[4] = array("traditional", {1, 2, 3, 4});
int reg[4] = array("embedded_divided", {1, 2, 3, 4});
int enc[4] = array("encoded", {1, 2, 3, 4});
```

`embedded_lookup_item`、`embedded_lookup_liquid`、`embedded_lookup_unit`、`embedded_lookup_block` 以及不带类别的 `embedded_lookup` 使用内容名/内容表；初始化内容应是内容句柄（如 `@copper`）而不是任意整数。

当前支持的布局名：

| 名称 | 说明 |
|---|---|
| `traditional` | 元素放在内存单元里（需要链接内存）。 |
| `embedded` | 寄存器布局；具体用 divided 还是 lookup 由编译器选。 |
| `embedded_divided` | 每个元素一个寄存器，读取用选择链；适合小数组。 |
| `embedded_lookup` | 用 `lookup` + `sensor` 的表；需要 v150 和内容表。单 cell 元素或单寄存器 packed struct 可用。 |
| `embedded_lookup_item` / `_liquid` / `_unit` / `_block` | 显式指定 lookup 表类别，跨处理器时尤其有用。 |
| `encoded` | 整个常量数组编码成 base-57 字符串表；v150+；只读，可作为只读 handle 和 slice 的来源，写入/`veccpy` 目标会被拒绝。 |

`array("...")` 必须给字符串字面量；`encoded` 必须同时给内容列表。第二个参数可以是初值列表，也可以是 `noinit`，两者只能选一个：

```c
int reg[4] = array("embedded_divided", noinit);
int table[4] = array("embedded_lookup_item", noinit);
```

- `array("...", noinit)` 保留布局请求并跳过全部启动写入（包括 lookup 元素寄存器的写入），语义与 `= noinit` 相同；
- `array("encoded", noinit)` 会被拒绝：编码表本身就是常量内容，没有启动写入可跳过；
- `noinit` 只在 `array(...)` 的第二个参数位置是合法表达式；`noinit + 1` 等写法仍是语法错误；
- `noinit` 不提供数组长度：`int a[] = array("embedded_divided", noinit)` 无法推导维度，会报错；
- `noinit` 仍然不能与 `const`、`extern` 或初值列表一起使用。

具体布局也可能因为“内存不够/指令预算”回退或换用别的实现；`#pragma optimize(array)` 打开自动布局选择，显式 `array()` 请求优先。
- `embedded_divided` 支持单 cell 元素、`byname` 指针元素和由单寄存器叶子（单 cell、`byname` 指针、位域 storage cell、嵌套 registry struct）组成的 flat struct 元素。struct 元素按 `<array>_<i>.<leaf>` 命名；位域字段共享 `<array>_<i>.__bitsN`，`byname` 成员是 `<array>_<i>.p`。
- `embedded_lookup` 支持单 cell 元素和**单寄存器 packed struct**（`registerElementLayoutOf(...).components === 1`，例如 9 个 5-bit 位域共 45 bit）。元素本身就是 content 名字寄存器，成员位域直接在它上面 extract。`encoded` 仍只支持单 cell。普通指针（block/pos）、union、含数组或需要 memory 的 struct 元素使用 memory 布局；多寄存器 struct 使用 `embedded_divided`，显式 lookup 会拒绝。多寄存器 flat struct 元素支持常量/动态下标、slice、非内联 open handle 传递和逐 cell 的槽位 helper（`slot = element * width + leaf`）。
- lookup 数组的 handle helper 使用 `lookup` + `sensor` + `read/write`，不会展开 select 名字链；本地和 remote lookup 都适用。
- memory 布局的 struct 数组初始化按成员布局写入：位域成员打包进共享存储 cell，`byname` 指针成员只写目标名字，省略成员补零；标量成员外多余的 `{}` 会被展开。
- `content_t` 元素是**句柄**，不是数字：memory 单元和 encoded 表都只能保存数值影子，因此不能放 `content_t`。没有显式 `array(...)` 时，`content_t` 数组自动使用 `embedded_divided`；显式 `traditional`/`encoded`、以及 `volatile`/`shared` 强制 memory 的声明会被拒绝。初始化列表在 embedded 数组中保留句柄本身。
- `item_t` / `liquid_t` / `unit_t` / `block_t` 元素是数字 id，可以正常放进 memory 和 encoded 数组；它们与 `content_t` 的赋值、cast、参数、返回值、比较和数组元素访问都会自动转换。
- 具体的 id 类型带类别：`item_t` 只能接 item 内容，`block_t` 只能接 block 内容。已知的 `@name` 在检查阶段携带自己的类别（`@copper` 是 item，`@router` 是 block），所以 `block_t b = @copper;`、`block_t f() { return @copper; }`、`block_t a[1] = {@copper};` 都会被拒绝。`content_t` 是没有固定类别的动态句柄（`lookup`、`sensor` 的返回值就是它），仍可转换成任意具体类型；显式 cast（如 `(block_t)@copper`）仍是程序员负责的逃生口。

### 7.3 开放数组与句柄

```c
int mem[4] = {1, 2, 3, 4};
int a[];          // 一个“句柄单元”，不是数组
a = mem;          // 绑定；之后 a[2] 访问 mem[2]
```

- 不带长度的 `int a[];` 是一个 1 寄存器单元，保存数组句柄（get/set 入口、长度、切片起点）。
- 句柄是一个**一维 span**：长度字段 16 bit（最多 65535 个元素），get/set 行号和切片起点各 12 bit。多维数组展平后才能作为句柄传递；超过长度上限时应改用 memory 指针。
- 切片是**元素序列的视图**，不是地址：`g[i]` 去掉一维并把剩余维度展平；`slice(x, 起点[, 终点])` 取显式的 `[起点, 终点)` 区间（终点省略即到结尾）；`&a[i]` / `a + i` 是 memory 数组的地址写法，等价于从该元素到数组末尾的视图。handle 复用根数组的 helper，起点偏移打包在句柄里，所以复制和重新绑定都保持原来的起点，`slice(h, i)` 还能在已有偏移上继续叠加。
- `embedded` 数组也有切片：`e[i]`（多维克）和 `slice(e, s, e)` 都可用，因为 helper 本来就是“下标 → 元素”的描述。但 `&e[i]` / `e + i` 是地址运算，embedded 没有地址，会被拒绝并提示改用 `slice`。
- 切片根必须“可读且有长度”：remote 数组不行（helper 行号是本处理器的）。`lookup` 表可以切片（本地 lookup 布局把第 i 个元素放在 content id i，偏移直接加到 content id 上）；`encoded` 常量表可以切片（元素 `i` 就是第 `i` 个值，helper 本来就是 `select` 链），但视图只读；`&table[i]` / `table + i` 仍被拒绝（常量表没有地址）。flat 结构体数组（`embedded_divided`、memory 或单寄存器 packed lookup）也可以切片：每个元素占 `width` 个 cell 槽位，helper 始终是宽度 1 的原语，按 `slot = element * width + leaf` 访问；直接访问仍保留常量下标折叠和 inline select 路径，slice/handle 路径使用统一 flat-slot helper。起点上限 4095 个元素（常量在编译期检查，运行时检查）。
- 视图可以直接用：`lenof(slice(...))`、`sizeof(slice(...))`、`slice(a,1,4)[i]`。绑定到 `int b[]` 保留长度；绑定到**具体长度**的数组（`int b[3] = ...`）会被拒绝——它有自己的存储，复制元素请用 `veccpy(b, slice(...))`。
- 使用前必须绑定；未绑定使用是编译错误。
- 可以重新绑定；`a = b;` 把句柄复制过去（当两边都是句柄时），不是复制元素。
- **数组到数组的赋值**（两边都是真实数组存储）是逐元素复制，等价于 `veccpy`；不是 C 的“数组退化为指针”。
- `vecalias(&a, b)` 是 `a = b;` 的绑定形式；`veccpy(a, b)` 是显式逐元素复制。
- 句柄不能跨处理器直接传递（它打包的 helper 行号是本处理器的），`a = @this;` 会被拒绝。
- 结构体也可以有句柄成员：`struct Q { int data[]; int n; };` 的 `data` 是 1 个 cell 的句柄，内存结构和寄存器结构都支持。成员必须在对象存在后绑定（`q.data = mem;`），之后 `q.data[i]`、`lenof(q.data)`、传给开放维度参数（`int s[]`）和条件绑定都可用；句柄成员本身也可以作为数组值/切片源：`int b[] = q.data;`、`slice(q.data, 1, 3)`、作为 `veccpy` 源和 `vecalias` 源都直接复用其打包单元。寄存器结构体的句柄成员可取地址：`int (*p)[] = &q.data;`（v150+；`q` 保持寄存器布局，之后对 `q` 取地址或把 `q` 推进内存会报冲突/拒绝），通过 `(*p)[i]`、`*p = src`（重绑定）和 `lenof(*p)` 使用；若 `q` 已在内存中，`&q.data` 被拒绝并提示先 `int h[] = q.data;` 再 `&h`。以 `q.data` 作为 `veccpy` 目标、初始化列表以及 union/remote/shared/const 句柄成员仍不支持。
- **指向句柄的指针** `int (*p)[]`（以及 `typedef int h[]; h *p`）指向**装句柄的那一个寄存器**，是 1 字 `byname` 名字指针（v150+，不需要内存块）。`*p` 读出打包句柄（`ArrayHandleRet`）：`(*p)[i]` 通过 helper 取元素，`lenof(*p)` 运行时取长度，`(*p)[i] = v` 写入，`*p = src` **重绑定**该句柄单元（`bind(int (*dst)[], int src[]) { *dst = src; }` 的出参写法），`h = *p` 把句柄值拷给另一个句柄。指向定长数组的 `int (*p)[N]` 仍是 2 字内存指针：`(*p)[i]` 直接访问内存，`*p = b` 按方言既有数组赋值规则做**元素拷贝**（与 `int a[N]; a = b;` 一致；C 标准本身不允许数组赋值）。`int (*p)[]` 只能指向句柄单元（`&h`、`&q.data`）：`&定长数组` 会提示改用 `int (*p)[N]`；`int *p = &h` 类型不兼容并被拒绝（普通指针不能指向句柄单元，否则 `*p = 3` 会绕过句柄表示）。`&形参`（句柄形参或结构体形参的成员）允许但警告：形参是按值传入的副本，重绑定不会影响调用方。切片偏移和只读承诺会随 `&h` / 实参传给指针，`(*p)[i]` 自动加偏移，通过指向只读句柄的指针写入会被拒绝。
- 结构体的**定长成员数组**是连续存储，同样可以作为数组元素序列：`int b[] = s.a;`、`slice(s.a, 1, 3)`、嵌套成员 `o.inner[1].row`、多维成员行 `o.grid[1]` 都以 runtime handle 表示，绑定时快照成员地址；写回、传参、重新绑定、`veccpy`/`vecalias` 都可用。`p->a` 也在绑定时快照指针所指地址，之后修改 `p` 不会改变已有视图。`const struct` 的成员数组只能绑定为 `const` 句柄或只读切片，写操作被拒绝。VLA 的整行视图（`int a[n][3]; int row[] = a[i];`）因运行期 stride 无法打包而明确拒绝；对 VLA 最内层连续元素做 `slice(a, ...)` 仍可用。

### 7.4 数组参数

```c
void f(int s[5]);   // 定长；可以按内存指针/句柄传递
void g(int s[]);    // 开放长度；参数是句柄，lenof(s) 可用
void h(auto int s[4]); // 每个表示一个版本
```

- 定长数组参数如果调用方是寄存器数组，会传句柄；如果是内存数组，会传指针。
- 如果实参是切片（`g[i]`、`slice(x,s,e)`），参数一定按**句柄**接收——即使它是定长参数，因为偏移和长度都打包在句柄里；写成指针会把 packed 值当 block/offset 读。
- 开放长度参数一定是句柄，因为它需要在运行时携带长度。
- 一维参数 `int s[]` / `int s[N]` 是扁平 span，可以接收多维数组；`lenof(s)` 是总元素数。固定多维参数（如 `int s[2][3]`）保留形状，`lenof(s)` 仍问最外层维度。
- `widthof(&s)` 对开放参数是 1（句柄单元的地址是名字指针），不是 2。

---

### 7.5 `string_t`、`char` 和字符串拼接

Mindustry 的字符串是**值**，不是 C 的字符数组；本实现把两者分开：

```c
string_t s = "hello";   // 1 个 cell 的原生字符串
char c = 'A';           // 65，普通字符/数值
char a[] = "hello";     // 6 个 cell：5 个字符 + NUL，可写
char* p = a;            // 和 int* 相同的普通指针
const char* q = "hi";   // 只读字符数组；字面量被物化一次
```

- `char` 是 1-cell 数值类型；`'A'` 是 65，`char c = 65` 可用。没有 8 位宽度/回绕/有符号性。
- `char[]` 是 C 数值数组；`char a[] = "hi"` 展开为 `{'h','i',0}`，所以长度为 3。
- `char*` 是真正的块+偏移指针，支持取地址、指针算术、`p[i]`、`*p` 和写入。
- 字符串字面量默认是 `string_t`；在 `const char*` 上下文中会物化为只读 `const char[]`，因此 `const char* p = "hi"`、函数参数和 `return "hi"` 都可用。
- `char* p = "hi"` 被拒绝：字面量只读；需要可写副本时写 `char a[] = "hi"`。`string_t` 和 `char*` 不隐式互转；从字符串值取字符用 `s[i]`，从字符串值复制到 char 缓冲区用 `string_view`/`to_chars`（见 `include/string.h`）。
- `sizeof("hi")` 是 3（字符数组），`sizeof(string_t)` 是 1；`widthof` 对应表示宽度。
- 字符串拼接没有 `+` 之外的隐式构造：`string_t + string_t` 只允许两个字面量在编译期合并。运行时拼接必须显式指定目的地：`char` 缓冲区（`strcpy`/`strcat`，全版本）或 message 建筑（`concat_to_message`）。
- `concat_to_message(msg, a, b)` 把字符逐字写入 message 建筑并 flush，返回 `string_view`。message 的长度来自 `sensor msg @bufferSize`，**不是** `@size`；message 文本没有 NUL，视图是只读、带长度的，而且再次覆盖 message 后旧视图内容会改变。需要稳定副本时复制到 char 缓冲区。
- 字符串索引 `s[i]`、`@size`、`@bufferSize`、从字符串/message `read`、`printchar`、`format` 和 `string_view` 的字符级操作都要求 **v150+**；低版本会编译期拒绝，或只提供 `concat_print` 这种纯输出拼接。
- 过渡期可用 `#pragma legacy_char_string`：词法层把 `char` 读作 `string_t`，旧代码不必立刻改成 `string_t`。这是模式切换，不是让 `char` 同时有两种含义。

---

## 8. 指针、地址和 `byname`

### 8.1 两种指针表示

| 形式 | 宽度 | 说明 |
|---|---|---|
| `int *p` | 2 | 普通内存指针：块 + 偏移。 |
| `int *byname p` | 1 | 名字指针：保存变量/成员的名字，访问时用 `write ... @this <name>`。 |
| `int (*p)[4]`（数组指针） | 2 | 指向内存数组的块/偏移。 |
| `int (*p)[]`（句柄指针） | 1 | 名字指针（v150+）：指向装句柄的那一个寄存器，见 §7.3。 |
| `int *remote p` | 特殊 | 指针本身存储在另一个处理器，见 §9。 |

`byname` 可以写在声明、参数、结构体成员上：

```c
int w = 3;
int *byname p = &w;
(*p) = 5;          // 写回 w，不需要把 w 放进内存
```

`byname(&x)` 是显式请求名字表示；`#pragma optimize(pointer)` 让普通的 `&x` 在满足条件时自动选择名字指针（v150+）。名字指针**不做指针算术**，它指向一个变量/成员，而不是一块可加减的地址。

### 8.2 `&` 的几种结果

| 表达式 | 结果 |
|---|---|
| `&scalar`，普通情况 | 2 字内存指针（把标量放进内存） |
| `&scalar`，开启 `byname`/`#pragma optimize(pointer)` 且变量可命名 | 1 字名字指针 |
| `&array`，内存数组 | 2 字块/偏移 |
| `&handle`，开放句柄/remote 数组/embedded 数组 | 1 字名字指针（指向句柄单元） |
| `&q.data`，寄存器结构体的句柄成员 | 1 字名字指针（指向该成员寄存器；结构体不被推进内存） |
| `&remoteVar` | 1 字名字指针（处理器 + 变量名） |

`widthof(&x)` 和 `widthof(x)` 都可用于观察这些差异。

### 8.3 `#pragma optimize(pointer)` 与 `struct_pointer`

- `#pragma optimize(pointer)`：允许编译器把可命名的 `&x` 变成 1 字名字指针；需要 v150+；对受影响的指针不要做算术。
- `#pragma optimize(struct_pointer)`：允许指向“寄存器结构体”的指针携带成员名字；可带一个大小阈值，例如 `#pragma optimize(struct_pointer, 4)`；需要 v150+，只适合平坦结构体（成员不能是嵌入数组/结构体）。
- `byname` 是显式请求，不依赖上面的 pragma。

---

## 9. `remote`：访问另一个处理器

### 9.1 远程变量

```c
auto device processor1;
auto device message1;
extern int c;                                // 对端处理器上的变量
remote int rc = remote(processor1, c);       // 本程序里的代理
```

- `remote(processor, name)` 是**绑定形式**，不是普通值；它把一个本地名字绑定到另一个处理器上的变量/数组/指针。
- 读 `rc` 会从对端取当前值；写 `rc` 会写回对端。
- `remote(@this, c)` 表示“当前处理器上的 c”，可用于自测/自引用。
- 对端变量应当是 `extern`/稳定的，避免被优化删除。

### 9.2 远程数组和指针

```c
extern int u[4] = array("embedded_divided");
remote int ru[] = remote(@this, u);          // 长度从对端数组推导
print(ru[2]);

extern int grid[2][3] = array("embedded_divided", {1,2,3,4,5,6});
remote int rg[2][3] = remote(@this, grid);
print(rg[1][2]);                             // 底层是 g:.grid_5

remote int *p = remote(processor1, qq);      // 指针本身在对端
(*p) = 33;
```

- `remote int ru[]` 是一个 1 字句柄，元素访问走 `read`/`write`。
- `remote int ru[2][3]` 或 `remote int rf[]` 支持多维/扁平视图：底层仍是扁平元素名 `<target>_<flatIndex>`，`ru[i][j]` 编译成 `ru[i * dim1 + j]`。`lenof(ru[2][3])` 返回外层维度，扁平 `ru[]` 返回总元素数。
- remote 数组的元素也可以是 register-layout struct：每个存储叶子一个名字（`<target>_<i>.x`、`.__bits0`、`.p`、嵌套路径）。位域按 storage cell 读写，`byname` 成员按 owner-relative 名字指针解释；动态下标为每个叶子单独选择完整名字。整体读写逐叶子复制。
- `byname` 成员写入远程元素时会做运行时 device 检查：默认不匹配写 `__error` 并停止；`#pragma checkRemote(handler)` 调用 handler 后停止；`#pragma checkRemote()` 关闭检查。
- `struct S local = remoteArr[i]` 会把 `byname` 成员按原始名字复制到本地；这种值只应在同一处理器上解释，跨处理器复制后解引用属于未定义语义。
- `remote int *p` 声明“指针本身存储在别的处理器”；`remote int *p` 与 `int *remote p` 的含义不同：前者指针本地、指向远程 int；后者指针本身在远程。
- `&remoteVar` 得到 1 字名字指针（处理器 + 名字），不是普通 block/offset。
- 远程数组必须用 `remote(device, name[, layout])` 绑定；`array(...)` 只描述本地存储，不能提供远端 device/name。`remote int a[2] = array("embedded_lookup");` 现在会被拒绝。需要“只描述远端、不定义本地数组”时写：`remote int a[2] = remote(dev, "g:.a", "embedded_lookup_item");`。字符串目标必须显式给 layout，且两边要使用同一内容表。`remote(@this, name)` 必须指向一个另有的本地变量，不能把正在声明的绑定自身当作目标。
- 远程数组的布局要与对端一致；跨处理器时用显式 layout 名最稳。
- `remote()` 的元素访问需要元素名，也就是 embedded/lookup 表示；memory 数组可以导出 `_block` / `_pos` 供共享内存协议使用，但不能直接套用 `remote int r[]` 的元素名模型。远程 memory 数组未实现（栈地址随调用变化，全局内存编号也不是稳定的跨处理器 ABI）。
- 多维 remote 数组的元素必须能落在 register 布局：单 cell 元素，或由单寄存器叶子组成的 struct（含位域 storage、`byname` 成员、嵌套 register struct）。普通指针、数组、union 和需要 memory 的 struct 不能作为 remote 元素，仍需要单独的远程 memory ABI。

### 9.3 限制

- 本地数组句柄不能直接送到另一个处理器（打包的 helper 行号是本地的），`a = @this;` 会被拒绝。
- 远程变量/数组/指针需要真实存在的对端变量和处理器；不是所有内存布局都能跨处理器。
- 远程访问比本地寄存器慢，适合共享状态/握手，不适合热循环里的每个元素。

---

## 10. 结构体、递归和栈

- 结构体默认可以放在寄存器里；`register struct` 强制寄存器。结构体一旦嵌入数组或需要取地址，通常会落到内存。
- `near struct`/`near array` 要求分配在同一/近内存块，避免跨块；`near` 不改变宽度。
- 递归函数会被特殊处理：函数内所有符号（含临时量）放进内存，栈在 memory block 里走；栈溢出默认会写错误并停止，可用 `#pragma stackcheck(fn)` 接管。
- 函数调用、数组句柄、结构体返回值都可能生成 helper；`auto` 参数/结构体模板就是为了让这些表示在编译期确定。
- 没有动态分配；数组/结构体的存储是编译期确定的。
- `union`：所有成员从 offset 0 开始，大小取最大成员；多成员 union 目前强制放内存。跨类型读取是数值别名，不是 C 的字节级 bitcast。
- 位域：连续位域按声明顺序 LSB-first 打包，每个 storage cell 最多 52 bit；寄存器结构体和内存结构体都支持。写入按位宽掩码，signed 读取做符号扩展；`&bitfield` 被拒绝。初始化列表在两种布局下都会把位域打包进共享 storage cell；省略字段补零。
- 复合字面量支持标准 C99 写法 `(type){ ... }`：标量得到值，结构体/联合体/数组得到带作用域生命周期的隐藏对象；`&(T){ ... }` 可取地址，`(struct P){ ... }.field` 和 `(int[]){ ... }[i]` 可直接后缀访问。旧的 `(type)({ ... })` 仍可用；裸 `{ ... }` 仍保持原来的 `null_t` 语义。未写长度的数组维度由初始化器（含 `[index]` designator）推断。
- 当复合字面量直接作为**数组声明的初始化器**时（`int a[3] = (int[]){...}`、`int a[] = (int[]){...}`），它初始化 `a` 自己的存储，不是 `a` 到隐藏对象的别名；元素类型、维度和长度会被校验。指针/表达式上下文仍保留隐藏对象。
- cast 的抽象数组类型按“基类型 → 指针层级 → 数组维度”构造，因此 `(struct P[2][2])` 和 `(int *[2][2])` 保留真实形状。多维寄存器数组支持单 cell 元素和单寄存器叶子的 flat struct（含位域 storage、`byname` 成员）；普通指针/union/含数组的 struct 元素使用 memory 布局。
- `handle` 是**一维 span**：多维数组可以传给 `int s[]`/`int s[N]` 并用行优先扁平下标访问；固定 `int s[2][3]` 参数保留形状，嵌套下标由编译器展平。handle 的 length 字段是 16 bit（最多 65535 个元素），set/get 行号和切片起点各 12 bit。memory 数组、`embedded` 数组和 `encoded` 常量表都可以切片（`g[i]`、`slice(x, s[, e])`），起点随句柄传递；`&a[i]` / `a + i` 是 memory 地址写法，embedded/encoded 上会被拒绝。`const` 句柄是只读值，常量表（encoded/packed）天生只读：它们能以只读句柄参与条件选择，也能被切片为只读视图，但写入、`veccpy`/`vecalias` 目标或传给可写参数都会被拒绝。
- 嵌套 designator 和 union designator 暂不支持。（数组指针 `int (*p)[3]` 与句柄指针 `int (*p)[]` 已支持，见 §7.3。）
- 前向声明：`struct P;`、`union P;`、`typedef struct P P;` 声明一个不完整类型；后续定义补全同一个类型对象。完成前只能通过指针使用它；按值声明变量/成员或 `sizeof` 会被拒绝。互指结构体和模板结构体（含 `auto` 成员）都可以这样写。
- 函数原型：`int f(int);` 可以出现在定义之前，调用方不必先看到函数体。原型与定义按参数类型合并，重复原型合法；两个定义、返回类型不一致会报错。未调用的原型可以没有定义，调用了就会报 “declared but never defined”。`auto` 原型只加入模板条目，不自行展开版本。
- 块作用域：块内允许函数原型、`struct`/`union` 定义或前向声明、typedef 和 enum。局部 tag/typedef 遮蔽外层同名类型，离开块后恢复；块内原型可以指向之后出现的全局定义。**不允许嵌套函数定义**。
- enum 成员：enum 类型可以作为 struct/union 成员，也可以作为函数参数和返回值；顶层 enum 与 struct/typedef 按源码顺序处理，成员列表里内联或匿名的 enum 会先注册。enum tag 仍须先声明后使用。
- `_Static_assert` / `static_assert` 支持常量和 `sizeof` 条件；`__func__` 是当前函数名；`restrict` 被接受并忽略。
- 指定初始化器支持结构体/数组的 `.field =`、`[index] =` 和未指定槽位补零；嵌套 designator 和 union designator 暂不支持。宏支持 `#`、`##`、`...`/`__VA_ARGS__`。
- C99 兼容头已覆盖 `stddef.h`、`stdint.h`、`limits.h`、`float.h`、`ctype.h`、`stdlib.h` 子集、`string.h` 扩展、`inttypes.h`、`iso646.h`、`stdalign.h`、`stdnoreturn.h` 和 `errno.h`。
- C11 匿名成员（如 `union { union { int a; int b }; int c }`）不支持。
- 低于 v150 时 `printf` 逐段生成 `print`；常量参数在编译期格式化，运行时整数宽度、显式精度浮点和 v150+ 的字符串宽度/精度可用。`%f` 只有宽度没有精度、v150 以下的运行时 `%s` 宽度/精度会报错。无内存块不等于必须用 `byname`：普通 stdio 程序在低版本也能编译，只有真正需要名字指针或内存时才会报错。
- 输出参数（`ulocate`、`ucontrol`，以及声明了 `nominalPointers` 的 JS 扩展函数）统一写成 `&x`；旧的 `(volatile T*)` 输出写法已移除。扩展 handler 可用 `cg.nominalPointerOperand(arg)` 取得寄存器名或带回写指令。

---

## 11. 预处理器和 include

支持常见的 C 预处理器子集：

- `#define` / `#undef`，对象宏和函数宏；`#` 字符串化、`##` token 粘贴、`...`/`__VA_ARGS__`；
- `#if` / `#elif` / `#else` / `#endif` / `#ifdef` / `#ifndef`；
- `#include "..."` / `#include <...>`；
- `#pragma`（见 §12）。

`__MINDUSTRY__` 在编译器模式下预定义为 `1`，`mindc_min.h` 用它区分“真正的 Mindustry-C 编译”和“给 linter 看的普通 C 声明”。`__LINE__` 是当前行号，`__FILE__` 当前展开为 `<source>`。

兼容头：`include/stdbool.h`（`bool`/`true`/`false` 本身是关键字）、`include/stdio.h`（`printf` 是内建，v150+ 还有 `puts`/`putchar`）、`include/assert.h`（`assert` 是内建，支持 `NDEBUG` 和 `static_assert`）、`include/stddef.h`、`stdint.h`、`limits.h`、`float.h`、`ctype.h`、`stdlib.h`、`string.h`、`inttypes.h`、`iso646.h`、`stdalign.h`、`stdnoreturn.h`、`errno.h`。

### 11.1 `#include "*.js"` 是编译器扩展

```c
#include "archon.js"     // 注册 archon 的内建函数
#include "sharelist.js"  // 注册 sdlist_t / sdcreate / sdread / sdwrite
```

`.js` include 不是 C 头文件，而是加载一个 `CompilerExtensionBase`，向编译器注册新类型、函数和代码生成器。`archon.h` 只是 `#include "archon.js"` 的包装；标准库文档会列出这些扩展函数。

---

## 12. 编译器 pragma

| Pragma | 作用 |
|---|---|
| `#pragma comment(name, json)` | 设置一个解析器/编译器属性；例如 `#pragma comment(maxInstructions, 2000)`。不是 C 标准 pragma。 |
| `#pragma legacy_char_string` | 过渡入口：让词法层把 `char` 读作 `string_t`，兼容旧代码；不是长期双语义。 |
| `#pragma optimize(array)` | 打开数组自动布局选择；`array("...")` 仍然优先。 |
| `#pragma optimize(array, ...)` | 给自动布局传可选的 JSON 配置；一般优先用显式 `array("...")`。 |
| `#pragma optimize(pointer)` | 允许可命名的 `&x` 使用名字指针（v150+）；不要对受影响指针做算术。 |
| `#pragma optimize(struct_pointer[, n])` | 允许寄存器结构体的指针携带成员名字；可选大小阈值；v150+。 |
| `#pragma optimize(switch_table[, off/auto/on/N])` | 控制 switch 的 encoded 跳转表：`off` 禁用，`auto` 用启发式（默认），`on` 强制，`N` 强制并限制 case 值范围（当前上限 4096）。 |
| `#pragma overload(auto/default/none)` | `default` 允许函数重载；`auto` 显式请求 `auto` 参数/结构体特化；`none` 禁止。 |
| `#pragma noinline` / `#pragma noinline(fn1, fn2)` | 禁止自动内联（全部或指定函数）；`inline` 关键字优先。 |
| `#pragma stackcheck(fn)` | 栈帧无法增长时调用 `fn`。 |
| `#pragma stackcheck()` | 关闭栈容量检查（危险，可能覆盖内存）。 |
| `#pragma stackunderflow(fn)` | 栈回溯越过第一个 block 时调用 `fn`。 |
| `#pragma stackunderflow()` | 关闭栈下溢检查。 |
| `#pragma id(category, @name[:id])` | 覆盖内容 id；`category` 如 `item`/`liquid`/`unit`/`block`；`:null` 表示无 id。 |
| `#pragma var(type, @name)` | 声明一个处理器变量 `@name`，类型为 `type`，可像 `@this` 一样使用。 |

`#pragma id` 的任何覆盖都会让 `lookup` 表不再保证和目标内容一致，因此编译器会关闭基于 lookup 的数组选择；跨处理器时尤其要注意。

`#pragma optimize(switch_table)` 的默认启发式：至少 8 个 case、v150+、`range <= 256` 且 `range <= 2*cases+8`；更多细节见 `docs/OPEN_WORK.md` §7.13/§7.14。

`switch` 的判别值可以是一般的整数类型，也可以是 `item_t` / `liquid_t` / `unit_t` / `block_t`（它们就是内容 id）。case 里的内容常量会按数字上下文转成 id：

```c
block_t b = @thorium_reactor;
switch (b) {
    case @thorium_reactor: ...   // 81
    case @router: ...            // 50
    case (int)@conveyor: ...     // 41
}
```

判别值类别已知时，case 也必须属于同一类别；`block_t` 的 switch 里写 `case @copper` 会被拒绝，因为 item 和 block 的 id 分母不同。`content_t` 本身是句柄，不能直接作为判别值：写 `switch ((int)c)`，或改用具体内容类型。

---

## 13. `asm`

```c
asm("print ${x}");
```

`asm()` 是逃逸到原始 Mindustry 指令的入口：

- 用 `${expr}` 把 C 表达式替换成寄存器/字面量；
- `asm.md` 还定义了几个伪指令：`:varStorage`、`:varRead`、`:label`、`:copyObject`；
- `asm` 的结果/类型由调用方负责，编译器不会像普通表达式那样检查；
- 适合编译器还没覆盖的 mlog 指令，不适合日常逻辑。

详见 [asm.md](asm.md)。

---

## 14. Mindustry 标识符、内容常量和 `@` 名字

- `@copper`、`@water`、`@duo`、`@dagger` 等是 Mindustry 的内容句柄，类型是 `content_t`/`item_t`/`liquid_t`/`block_t`/`unit_t`。
- `@this`、`@unit`、`@counter`、`@time` 等是运行时内置名；`sensor(device, @property)` 用它们查询属性。
- `mindc.h` 是给普通 C 语法高亮/提示用的：里面有不带 `@` 的数值别名（`copper`、`water`、……），以及 `lenof` / `widthof` / `slice` / `array` 等占位宏。编译器定义了 `__MINDUSTRY__`，会跳过这个头的整个内容；真正的程序仍要用 `@copper` 这样的名字。
- `#pragma id` 可以改写某个内容的 id；`#pragma var` 可以新增 `@name` 处理器变量。
- 内置名不是普通 C 标识符；不要用 `#define`/变量去覆盖它们。

---

## 15. 兼容性检查清单

写移植自 C99 的程序时，先检查：

- 有没有 `goto`、VLA、`scanf`/`malloc`/文件等宿主机功能？（`printf`/`assert` 已提供，但格式串需为字面量。）
- 字符串是否仍按 `char*` 处理？`string_t` 是原生字符串值；`char*` 只用于真正的字符数组/缓冲区，`const char*` 可以指向字面量。
- 数组长度是否编译期常量？数组是否需要在寄存器/内存/远程之间传递？
- 指针是否需要做算术？如果需要，不能用 `byname`/名字指针。
- 是否跨处理器访问？需要 `remote`、对端变量和一致的数组布局。
- 是否有递归/大数组/大结构体？确认链接了足够的 memory cell/bank。
- 是否需要 `auto` 参数/结构体模板？启用 `#pragma overload(auto)` 并考虑 `#pragma noinline` 检查版本。
- 是否用了 `union`/位域？`union` 多成员走内存；位域每 cell 最多 52 bit，`&bitfield` 不可用，union 内位域暂不支持。
- 是否需要 `#pragma` 控制数组布局、指针表示、栈检查或 switch 跳转表？

标准库函数和头文件见 [STANDARD_LIBRARY.md](STANDARD_LIBRARY.md)。
