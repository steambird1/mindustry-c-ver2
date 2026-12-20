# Mindustry-C 标准库与内建函数

本文列出：

- 编译器直接提供、无需 `#include` 的 Mindustry 指令包装和数学内建；
- `include/` 下的头文件与 `.js` 编译器扩展；
- 数组/内存/伪列表等运行时辅助函数；
- 与 C 标准库的对应关系。

语言层的类型、限定符、`auto`、`remote`、`byname`、数组句柄、`#pragma` 等见：

- [DIFFERENCES_FROM_C99.md](DIFFERENCES_FROM_C99.md)

本文中的“内建”指编译器直接降成一条或几条 mlog 指令，通常不生成普通函数调用；“头文件函数”则是用 C/内建写成的普通函数或宏。

---

## 1. 调用约定

Mindustry 的指令风格是“输出参数在左边”。本编译器采用：

- 如果原指令把返回值放在第一个参数，函数就用**返回值**表示它；
- 其余输出参数用**名义指针**传入，统一写成 `&x`（`ulocate`、`ucontrol`，以及声明了 `nominalPointers` 的 JS 扩展函数）；旧的 `(volatile type*)` 输出写法已移除；
- `...` 表示变参：按 Mindustry 指令文本中“必要参数”的顺序传入。

字符串型参数（`draw` 的 action、`control`/`ucontrol` 的 action、`radar` 的条件/排序、`lookup`/`ulocate` 的类别等）通常**必须是字符串字面量**，因为它们在编译期要拼进指令。

`print` 不是 C 的 `printf`：它按参数依次输出，不解析格式串；需要发送到消息板时调用 `printflush(device)`。

---

## 2. 核心 Mindustry 内建

这些函数由编译器直接处理，不需要 include。

| 签名 | 说明 |
|---|---|
| `void print(...)` | 依次输出参数；字符串、数值、内容、设备等都可输出。 |
| `void printchar(...)` | Mindustry 的 `printchar` 指令封装。 |
| `void format(...)` | Mindustry 的 `format` 指令封装；具体格式以目标版本为准。 |
| `void printflush(device target)` | 把输出缓冲发送到消息板/显示器。 |
| `void draw(string_t action, ...)` | `action` 必须是字符串字面量；如 `"clear"`、`"rect"`、`"line"` 等。 |
| `void drawflush(device target)` | 刷新绘图缓冲。 |
| `device getlink(int id)` | 取第 `id` 个链接建筑。 |
| `void control(string_t action, device target, ...)` | `action` 必须是字符串字面量；控制建筑。 |
| `device radar(string_t c1, string_t c2, string_t c3, string_t sort, device from, int order)` | 四个筛选/排序字符串必须是字面量。 |
| `null_t sensor(device source, content_t property)` | 读取属性；返回值可能是任意类型，按需转换。 |
| `content_t lookup(string_t category, int id)` | `category` 必须是字面量，如 `"item"`、`"liquid"`、`"unit"`、`"block"`。 |
| `void wait(float time)` | Mindustry 的等待。 |
| `void stop()` | 停止处理器。 |
| `void end()` | 结束当前执行轮。 |
| `void ubind(content_t unit)` | 绑定单位。 |
| `void ucontrol(string_t action, ...)` | `action` 必须是字符串字面量；输出参数按指针/原样转换传入。 |
| `device uradar(string_t c1, string_t c2, string_t c3, string_t sort, int reserved, int order)` | `reserved` 通常为 0。 |
| `int ulocate(string_t action, ...)` | `action` 必须是字面量；输出参数见 §2.1。 |

### 2.1 `ulocate` 的输出参数

`ulocate` 的 `x`、`y`、`found`、`building` 四个输出不能用普通返回值表示，统一用 `&x` 传入：

```c
int x, y;
bool found;
device building;
ulocate("building", "core", false, &x, &y, &found, &building);
```

`&` 形式在目标寄存器可以命名的版本/情形下直接传寄存器名；变量必须进内存时则通过地址回写。旧的 `(volatile type*)` 输出形式已移除，编译器会报错并提示改用 `&x`。

具体参数顺序随 action 不同；以 Mindustry 的 `ulocate` 指令和 `include/merui.h` 的示例为准。

### 2.2 原始/低层内建

这些函数直接对应 mlog，类型检查较弱，通常只在实现底层功能时使用。

| 签名 | 说明 |
|---|---|
| `void set(...)` | 原始 `set` 指令。 |
| `void op(...)` | 原始 `op` 指令。 |
| `void jump(...)` | 原始 `jump` 指令。 |
| `bool stricteq(...)` | 严格相等比较。 |
| `null_t read(device source, null_t reference)` | 原始 `read`；优先使用数组/`memsp_near`。 |
| `void write(null_t value, device source, null_t reference)` | 原始 `write`。 |
| `null_t asm(string_t code)` / `asm("...")` | 原始指令字符串，支持 `${expr}` 替换；见 [asm.md](asm.md)。 |

---

## 3. 数学

这些数学函数由编译器降成 `op` 指令，不需要 include：

| 签名 | 说明 |
|---|---|
| `float sin(float x)` | 正弦。 |
| `float cos(float x)` | 余弦。 |
| `float tan(float x)` | 正切。 |
| `float asin(float x)` | 反正弦。 |
| `float acos(float x)` | 反余弦。 |
| `float atan(float x)` | 反正切。 |
| `float adiff(float a, float b)` | 角度差。 |
| `float min(float a, float b)` | 最小值。 |
| `float max(float a, float b)` | 最大值。 |
| `float ceil(long x)` | 向上取整。 |
| `float floor(long x)` | 向下取整。 |
| `float sqrt(float x)` | 平方根。 |
| `float pow(float a, float b)` | 幂。 |
| `float abs(float x)` | 绝对值。 |
| `float rand(float x)` | 随机数（Mindustry `rand`）。 |

`include/math.h` 还提供一个普通函数：

| 签名 | 说明 |
|---|---|
| `double distance(double x1, double y1, double x2, double y2)` | 两点距离，内部用 `sqrt(pow(...))`。 |

Mindustry 的 `float`/`double` 都是单个逻辑值；没有完整的 `libm`，也没有 `printf` 浮点格式化。

---

## 4. 内存、数组和伪列表

### 4.1 数组相关内建

这些是编译器特殊形式/内建，不是普通库函数；详细语义见语言文档。

| 形式 | 说明 |
|---|---|
| `int lenof(array)` | 元素数；对指针使用会报错。 |
| `int widthof(type_or_expr)` | 占用的寄存器数。 |
| `sizeof(type_or_expr)` | 占用的内存单元数（运算符）。 |
| `void vecalias(int *dst, int src[])` | 把句柄单元绑定到数组；`dst` 要写成 `&a`。 |
| `void veccpy(int dst[N], int src[M])` | 逐元素复制，复制 `min(N,M)` 个元素。 |
| `array("layout", {...} \| noinit)` | 数组初始化时的布局请求；第二个参数可以是初值列表或 `noinit`，见语言文档 §7.2。 |
| `byname(&x)` | 请求名字指针，见语言文档 §8。 |
| `remote(processor, name)` | 绑定另一个处理器上的变量/数组/指针，见语言文档 §9。 |

### 4.2 `memcpy`、`memsp` 与 `memsp_near`

| 签名 | 说明 |
|---|---|
| `void memcpy(void *dst, const void *src, unsigned size)` | 复制 `size` 个内存单元（内建）。near/far 指针会自动选择对应的循环。 |
| `void *memsp(device bank, int address)` | 进入编译器配置的**扁平内存空间**：`address = 0` 是 `bank` 的第一个可用槽（slot 4），越过块尾后继续到后面的配置块。只接受配置过的 memory block。 |
| `void *memsp_near(device cell, int pos)` | 指向**单个已链接建筑**的原始槽位 `pos`。它返回 near 指针：`p[i]`/`p++` 只做 `pos + i`，不会跨块。 |

- 全局扁平地址也可以写成 `(void *)(n)`；`(int)p` 会算回这个扁平地址（从第一个配置内存块的可用区算起）。
- `memsp` 的第一个参数要是一个 `auto device` 声明，并且名字与内存配置里的块名一致（例如 `auto device bank1;` + 配置块 `bank1`）；运行期拿到的 `device`（`getlink`、参数）也可以，编译器会检查它确实是配置块之一。
- `memsp` 访问的是编译器自己使用的同一片内存：全局变量、栈帧都在这片空间里，写入前确认地址没有覆盖它们。每块开头的 0–3 是链元数据。
- `memsp_near` 适合直接操作链接的 cell/bank；普通数组优先使用数组语法。
- 对 near 指针用 `memset_near`（`memset` 的参数是普通指针，会按 far 步进）。`memcpy` 会自动按实参类型选择 near/far 循环。
- `auto device` 的名字在 `memsp_near` 中会被优化成启动时记录的 link id。
- near 会从初始化式推断：`int *p = (int*)memsp_near(cell, 0)` 中的 `p` 就是 near。若先声明后赋值，请写 `near int *p;`；把 near 值赋给已声明的 far 指针（或反过来）会被拒绝。
- near 指针传给普通指针参数时会在函数边界丢掉 near；参数需要写 `near T *p`。函数可以直接声明为 `near T *f()`，返回值按 near 指针步进，调用方不需要再写 `(near T*)`。声明说明符里的 `near` 修饰最外层指针；多层指针的内层需要显式写 `*near`，例如 `int *near *p` 的内层指针是 near、外层是 far。
- `memsp_near` 可以访问配置内存块的原始槽位，包括 0–3 的链元数据；不要覆盖它们，除非确实要手工维护内存链。
- `(shared T*)memsp(bank, 字面地址)` 会把 landing 块和槽位在编译期折叠成共享指针；landing 块必须配置为 `shared`。运行期地址和 `memsp_near` 不能直接转 shared。

### 4.3 `pdlist_t`：本地伪列表

`include/mindc_min.h` 声明，运行时用寄存器实现，不占 memory block，访问复杂度 O(log n)。适合“没有内存但需要动态设备/内容访问”的场景。

| 签名 | 说明 |
|---|---|
| `pdlist_t pdcreate(int size)` | 创建伪列表；`size` 必须是整数常量（当前实现）。 |
| `null_t pdread(pdlist_t list, int pos)` | 读取。 |
| `void pdwrite(pdlist_t list, int pos, null_t data)` | 写入。 |

示例见 [PSEUDO_LIST.md](PSEUDO_LIST.md)。

### 4.4 `sdlist_t`：跨处理器共享伪列表

需要：

```c
#include "sharelist.js"
```

| 签名 | 说明 |
|---|---|
| `sdlist_t sdcreate(int id, int size)` | 创建共享列表；`id`、`size` 必须是整数常量。 |
| `null_t sdread(device at, sdlist_t list, int pos)` | 从 `at` 处理器读取。 |
| `void sdwrite(device at, sdlist_t list, int pos, null_t data)` | 写入 `at` 处理器。 |

`sdlist` 把读/写 helper 的入口、长度等信息打包进一个句柄；`at` 决定实际访问哪台处理器。示例见 `testers/unit_tests/exttests/ex3.c`、`ex4.c`。

---

## 5. 头文件

### 5.1 `mindc.h`

```c
#include "mindc.h"
```

提供：

- 常用内容常量：`copper`、`lead`、`water`、`duo`、`dagger` 等；
- 在编译器模式下映射到 `@copper`、`@water` 等；
- 在“给 linter 看”的模式下使用普通 C 的 `typedef` 和数字 id；
- 包含 `time.h` 和 `mindc_min.h`。

完整内容列表以 `include/mindc.h` 为准；这里不重复几百个 id。`#pragma id` 可以覆盖内容 id。

### 5.2 `mindc_min.h`

只提供类型、内建函数原型和 `pdlist_t`/`sdlist_t` 等声明，适合只想拿声明、不想要内容常量的场景。它在非 `__MINDUSTRY__` 模式下会包含 `<stdbool.h>`，并定义 `auto` 为空宏，方便 linter。

### 5.3 `math.h`

```c
#include "math.h"
```

| 签名 | 说明 |
|---|---|
| `double distance(double x1, double y1, double x2, double y2)` | 两点距离。 |

### 5.4 `memory.h`

```c
#include "memory.h"
```

| 签名 | 说明 |
|---|---|
| `void memset(void *target, null_t data, unsigned size)` | 把 `size` 个单元写成 `data`。 |
| `void memset_near(near void *target, null_t data, unsigned size)` | 同上，但目标按 `near` 指针处理。 |

`memcpy` 是编译器内建；`memory.h` 不重复声明它。`memory.h` 在 linter 模式下会包含 `<string.h>`，但真正的 Mindustry-C 编译不提供 C 字符串库。

### 5.5 `remote.h`

```c
#include "remote.h"
```

这是 Peterson/Filter 互斥算法的库，不是 `remote` 类型本身（`remote` 是语言特性）。

宏：

| 宏 | 说明 |
|---|---|
| `begin_atomic` | 空宏，标记临界区开始。 |
| `end_atomic` | `wait(0);`，让出本轮执行。 |

函数：

| 签名 | 说明 |
|---|---|
| `void rpeinit(int me, remote bool flag[2], remote int *turn)` | 两进程 Peterson 初始化。 |
| `void rpelock(int me, remote bool flag[2], remote int *turn)` | 两进程加锁。 |
| `void rpeunlock(int me, remote bool flag[2])` | 两进程解锁。 |
| `void rpeminit(int me, int total, remote int level[], remote int turn[])` | N 进程 Filter 初始化。 |
| `void rpemlock(int me, int total, remote int level[], remote int turn[])` | N 进程加锁。 |
| `void rpemunlock(int me, int total, remote int level[])` | N 进程解锁。 |

这些函数要求对端处理器声明对应的 `extern` 变量，并用 `remote` 绑定；`me` 是当前进程编号，`total` 是进程数。

### 5.6 `time.h`

```c
#include "time.h"
```

| 签名 | 说明 |
|---|---|
| `long time()` | `floor(@time / 1000)`，即 Mindustry 时间（毫秒）的秒数。 |
| `void printTime(long second)` | 把秒数打印成 `MM:SS` 形式；要求非负。 |

这是自定义的简化版，不是完整的 C `time.h`。

### 5.7 `mcolor.h`

```c
#include "mcolor.h"
```

| 类型/签名 | 说明 |
|---|---|
| `struct colorinfo_t { float r, g, b, alpha; }` | RGBA 分量。 |
| `typedef double color_t` | 打包颜色。 |
| `colorinfo_t rgba(float r, float g, float b, float a)` | 构造 `colorinfo_t`。 |
| `color_t packcolorw(float r, float g, float b, float a)` | 用 `asm("packcolor ...")` 打包。 |
| `color_t packcolor(colorinfo_t c)` | 打包结构体。 |
| `colorinfo_t unpackcolor(color_t c)` | 用 `asm("unpackcolor ...")` 解包。 |

`unpackcolor` 依赖目标 Mindustry 版本的 `unpackcolor` 指令。

### 5.8 `button.h`

```c
#include "button.h"
```

| 类型/签名 | 说明 |
|---|---|
| `struct button { device buttonDevice; bool buttonReset; }` | 按钮设备 + 是否自动复位。 |
| `typedef struct button button_t` | 别名。 |
| `button_t createButton(const device d, const bool reset)` | 构造。 |
| `bool hasPressedDev(device d, const bool reset)` | 读取 `@enabled`；`reset` 为真时用 `control("enabled", d, false)` 复位。 |
| `bool hasPressed(button b)` | 读取 `b.buttonDevice` 的按下状态；`b.buttonReset` 为真时自动复位。 |

### 5.9 `merui.h` 与 `merui_simp.h`

```c
#include "merui.h"
#include "merui_simp.h"   // 可选：sync/async 别名
```

`merui.h` 把常用的“绑定单位、移动、采矿、取放物品”组合成返回 `mOpRet_t` 的函数：

| 类型/签名 | 说明 |
|---|---|
| `struct mOpRet_t { bool success; int operation_id; int err_code; }` | 操作结果。 |
| `device get_core(bool combat)` | 循环寻找核心/敌方核心；直到找到才返回。 |
| `device get_player()` | 用 `radar` 找玩家。 |
| `mOpRet_t unit_bind(content_t type, bool rebind)` | 绑定单位；`rebind` 为假时先检查当前绑定。 |
| `mOpRet_t go_to(float x, float y, float radius)` | 移动到目标；`within` 成功返回，否则 `pathfind`。 |
| `mOpRet_t take_item(device source, content_t object, int amount)` | 走到来源并取物品。 |
| `mOpRet_t drop_item(device target, content_t object, int amount)` | 走到目标并放物品。 |
| `mOpRet_t mining(content_t category)` | 找矿并开采。 |

常量：

```c
OP_BIND OP_GOTO OP_TAKE OP_DROP OP_MINE
ERR_IN_PROGRESS ERR_OK ERR_MINE_NOT_FOUND
```

宏：

| 宏 | 说明 |
|---|---|
| `wait_for_succ(op)` | 反复执行 `op`，直到 `success`。 |
| `exit_or_succ_with(op, code)` | 失败时 `return code;`。 |
| `exit_or_succ_as(op)` | 失败时返回 `mOpRet_t`。 |
| `exit_or_succ(op)` | 失败时 `return;`。 |
| `sync(x)` | `wait_for_succ(x)` 的别名（`merui_simp.h`）。 |
| `async(x)` | `exit_or_succ_with(x)` 的别名（`merui_simp.h`）。 |

`get_core` 是死循环直到找到目标；不要在无法找到核心的地图里直接调用。

### 5.10 `error.h`

```c
#include "error.h"
```

| 名称 | 说明 |
|---|---|
| `extern int _errId` | 错误号，默认 0。 |
| `extern string_t _errInfo` | 错误信息字符串。 |
| `void perror()` | 当 `_errId` 非 0 时打印 `<ERROR>: (id): info`。 |
| `errno` | `_errId` 的宏别名。 |

它不是线程安全的，也不是完整的 C `errno`。

### 5.11 `archon.h` / `archon.js`

世界/规则/天气/状态/特效等扩展，需要：

```c
#include "archon.h"     // 等价于 #include "archon.js"
```

| 签名 | 说明 |
|---|---|
| `content_t argetblock(string_t layer, int x, int y)` | 取方块；`layer` 是字符串字面量。 |
| `void arsetblock(string_t layer, content_t block, int x, int y, content_t team, float rotation)` | 放方块。 |
| `device arspawn(content_t unit, int x, int y, float rotation, content_t team)` | 生成单位。 |
| `void arstatus(string_t type, ...)` | `type` 为 `"apply"` 或 `"clear"`，后接状态参数。 |
| `bool arweathersense(content_t weather)` | 读取天气。 |
| `void arweatherset(content_t weather, bool active)` | 设置天气。 |
| `void arspawnwave(int x, int y, bool natural)` | 生成波次。 |
| `void arsetrule(string_t name, ...)` | 设置规则；`name` 为字面量。 |
| `void armessage(string_t type, ...)` | `type` 如 `"notify"`、`"mission"`。 |
| `void arcutscene(string_t type, ...)` | 过场/镜头。 |
| `void areffect(string_t effect, ...)` | 特效；参数以 `archon.js` 为准。 |
| `void arexplosion(content_t team, int x, int y, float radius, float damage, bool air, bool ground, bool pierce, bool effect)` | 爆炸。 |
| `null_t arfetch(string_t type, content_t team, null_t id, content_t category)` | 取实体/数据。 |
| `void arsetprop(content_t prop, device target, null_t value)` | 设置属性。 |
| `bool argetflag(string_t name)` | 读全局 flag。 |
| `void arsetflag(string_t name, bool value)` | 写全局 flag。 |
| `void arplaysound(string_t type, ...)` | `"global"` 或 `"positional"`。 |
| `void armakemarker(string_t type, int id, int x, int y, bool replace)` | 创建 marker。 |
| `void arsetmarker(string_t type, ...)` | 修改 marker。 |

这些函数的字符串参数、变参个数和顺序由 `include/archon.js` 的处理器决定；本文只列稳定签名。目标 Mindustry 版本必须支持对应指令。

JS 扩展函数可以在 `addinFunctionInfo` 中用 `nominalPointers: [i]` 声明第 `i` 个参数接受名义指针（`&x`）；handler 通过 `cg.nominalPointerOperand(arg)` 取得寄存器名或带回写指令。`archon.js` 仍保持返回值设计，不改为输出参数。

### 5.12 `sharelist.js`

```c
#include "sharelist.js"
```

提供 `sdlist_t` / `sdcreate` / `sdread` / `sdwrite`，详见 §4.4。

### 5.13 `test.h`

```c
#include "test.h"
```

只有一个测试辅助函数：

| 签名 | 说明 |
|---|---|
| `int add(int x, int y)` | 返回 `x + y`；用于编译/调用测试，不是正式标准库。 |

### 5.14 `string.h`

```c
#include <string.h>
```

| 签名 | 说明 |
|---|---|
| `struct string_view { null_t source; int base; int length; }` | 只读、带长度的字符视图。 |
| `string_view sv_of_string(string_t s)` | 视图覆盖一个原生字符串；长度来自 `sensor s @size`。 |
| `string_view sv_of_message(device m)` | 视图覆盖 message 建筑；长度来自 `sensor m @bufferSize`（不是 `@size`）。 |
| `char sv_at(string_view v, int i)` | 读取第 `i` 个字符。 |
| `int sv_len(string_view v)` | 视图长度。 |
| `void sv_print(string_view v)` | 逐字符输出；需要 v150+。 |
| `int strlen(const char* s)` | C 字符串长度（数到 NUL）。 |
| `void strcpy(char* dst, const char* src)` | 复制到 `char` 缓冲区。 |
| `void strcat(char* dst, const char* src)` | 追加到 `char` 缓冲区；调用者负责容量。 |
| `int strcmp(const char* a, const char* b)` | 逐字符比较。 |
| `string_view concat_to_message(device msg, string_t a, string_t b)` | 把 `a`、`b` 写入 message 并 flush，返回 message 的活视图；需要 v150+。 |
| `void concat_print(device msg, string_t a, string_t b)` | v150 以下的纯输出拼接；不返回视图。 |

`string_view` 是只读视图：没有指针算术、不能写入；message 被覆盖后旧视图内容会改变。需要稳定副本时复制到 `char[]` 缓冲区。`string_t` 与 `char*` 不隐式互转；`char*` 只指向真正的字符数组。

### 5.15 `stdio.h`

```c
#include <stdio.h>
```

兼容头；`printf` 是**编译器内建**：

- 格式串必须是字面量；
- 支持 `%d` / `%i` / `%u` / `%f` / `%s` / `%%`；
- v150+ 编译成一条 `print`（带 `{n}` 占位符）加若干 `format`；
- v150 以下编译成若干条 `print`；Mindustry 的 `print` 不自带结束符，所以片段仍然连续输出；
- 常量参数的 flags/宽度/精度在编译期生效；运行时整数宽度由内联/`__printf_int` 处理，运行时浮点需要显式精度并使用 `__printf_float`，运行时 `%s` 宽度/精度需要 v150+ 并使用 `__printf_string`；
- `%f` 只有宽度没有精度、以及 v150 以下的运行时 `%s` 宽度/精度，会明确报错；
- `scanf`、`FILE` 等不提供。

### 5.16 `assert.h`

```c
#include <assert.h>
```

兼容头；`assert(expr)` 是内建：条件为假时打印 `assertion failed at line N` 并 `stop()`。`NDEBUG` 目前不会移除断言。

### 5.17 `stdbool.h`

```c
#include <stdbool.h>
```

兼容头；`bool` / `true` / `false` 本身是编译器关键字。

### 5.18 C99 兼容头

以下头文件用于移植普通 C 源码。注意所有标量仍是一个 Mindustry cell；`stdint.h`/`limits.h`/`float.h` 里的宽度和范围是 C 名称的兼容值，不是真实硬件宽度。

| 头文件 | 提供 |
|---|---|
| `stddef.h` | `size_t`、`ptrdiff_t`、`NULL` |
| `stdint.h` | `int8_t`…`uint64_t`、`intptr_t`、`intmax_t` 及对应 `*_MAX`/`*_C` |
| `limits.h` | `CHAR_BIT`、`INT_MAX`、`LONG_MAX` 等兼容常量 |
| `float.h` | `FLT_RADIX`、`DBL_DIG`、`DBL_MAX` 等 double 范围 |
| `ctype.h` | `isdigit`、`isalpha`、`isspace`、`toupper`、`tolower` 等 |
| `stdlib.h` | `atoi`/`atol`/`strtol`/`strtoul`、`div`/`ldiv`、`exit`/`abort`、`srand`；`qsort`/`bsearch`/`malloc` 仍不提供 |
| `string.h` | 原有 `strlen`/`strcpy`/`strcat`/`strcmp`，以及 `strncpy`/`strncat`/`strncmp`/`strchr`/`strrchr`/`strstr`/`memcmp`/`memmove`/`memset` |
| `inttypes.h` | `PRId32` 等格式宏、`imaxabs`/`imaxdiv`/`strtoimax`/`strtoumax` |
| `math.h` | `M_PI` 等常量，以及 `fabs`/`fmin`/`fmax`/`round`/`trunc`/`fmod`/`log`/`exp`/`log10`/`isnan`/`isinf`/`isfinite` |
| `iso646.h` | `and`/`or`/`not` 等宏 |
| `stdalign.h` | `alignas` 忽略、`alignof` 为 1 |
| `stdnoreturn.h` | `noreturn` 为空宏 |
| `stdio.h` | `printf`、v150+ 的 `putchar`/`puts`、`EOF` |
| `assert.h` | `assert` 内建；`NDEBUG` 会移除调用；`static_assert` 是关键字别名 |

`strtol`/`strtoul` 目前接受 `endptr` 形参但不回写它；需要解析结束位置的代码应自行扫描。

### 5.19 `packed.h`

```c
#include "packed.h"
```

把多个小整数打包进一个 cell，适合在不用编译器新类型的情况下节省存储：

| 宽度 | 每个 cell | 声明宏 | 访问 |
|---|---|---|---|
| 4-bit | 13 | `MC_PACK4_DECL(a, n)` | `mc_pack4_get` / `mc_pack4_get_signed` / `mc_pack4_set` |
| 8-bit | 6 | `MC_PACK8_DECL(a, n)` | `mc_pack8_get` / `mc_pack8_get_signed` / `mc_pack8_set` |
| 16-bit | 3 | `MC_PACK16_DECL(a, n)` | `mc_pack16_get` / `mc_pack16_get_signed` / `mc_pack16_set` |

`n` 是元素个数，`MC_PACK*_DECL` 会生成 `ceil(n / per-cell)` 个 cell。也可以直接操作单个 cell：`mc_pack8_cell_get` / `mc_pack8_cell_set` 等。

这些是普通 cell 数组加访问器，不是原生 packed 数组类型：没有 `a[i]` 左值、`&a[i]` 或 packed 元素指针算术。访问器接受 `int w[]`，因此可用于 memory、register、remote 和 lookup 数组；lookup 的每个 content 名字对应一个 group。

### 5.20 `timer.h`

```c
#include "timer.h"
```

毫秒时钟和周期调度辅助。状态值结构体由调用方持有，无内存块、无隐藏全局变量；时间与 Mindustry 的 `@time` 一致（毫秒，60 tick/秒）。

| 签名 | 说明 |
|---|---|
| `long timer_now_ms()` | 当前时间（毫秒）。 |
| `double timer_now_seconds()` | 当前时间（秒）。 |
| `bool timer_reached(long deadline_ms, long now_ms)` | `now_ms >= deadline_ms`。 |
| `long timer_next(long now_ms, long period_ms)` | 下一次时间；`period_ms <= 0` 时返回 `now_ms`。 |
| `struct timer_periodic { long next_ms; long period_ms; }` | 周期调度状态。 |
| `struct timer_periodic timer_periodic_start(long now_ms, long period_ms)` | 从 `now_ms + period_ms` 开始；非正周期永不触发。 |
| `bool timer_periodic_due(struct timer_periodic p, long now_ms)` | 是否到期，不修改状态。 |
| `struct timer_periodic_result { struct timer_periodic state; bool due; }` | 轮询结果：更新后的状态与是否到期。 |
| `struct timer_periodic_result timer_periodic_poll(struct timer_periodic p, long now_ms)` | 到期时 `due=true`，`state.next_ms` 跳到下一个未来周期（跳过错过的周期，不用循环）。 |

典型用法：

```c
struct timer_periodic p = timer_periodic_start(timer_now_ms(), 1000);
struct timer_periodic_result r = timer_periodic_poll(p, timer_now_ms());
p = r.state;
if (r.due) { /* 每秒执行一次 */ }
```

### 5.21 `control.h`

```c
#include "control.h"
```

无状态标量控制辅助与去抖状态机。角度单位为度；所有状态用返回更新后结构体的值式 API。

| 签名 | 说明 |
|---|---|
| `double ctl_clamp(double v, double lo, double hi)` | 限制到 `[lo, hi]`。 |
| `double ctl_lerp(double a, double b, double t)` | 线性插值。 |
| `double ctl_remap(double v, double in_lo, double in_hi, double out_lo, double out_hi)` | 区间映射；输入区间相等时返回 `out_lo`。 |
| `double ctl_ramp_limit(double current, double target, double max_delta)` | 每步最多变化 `max_delta`（取绝对值）。 |
| `double ctl_wrap_360(double deg)` | 角度归一化到 `[0, 360)`。 |
| `double ctl_wrap_angle(double deg)` | 角度归一化到 `[-180, 180)`。 |
| `bool ctl_hysteresis(double value, double low, double high, bool prev)` | 双阈值迟滞；`prev` 为旧输出，高于 `high` 打开、低于 `low` 关闭。 |
| `double ctl_low_pass(double prev, double sample, double alpha)` | 一阶低通：`prev + (sample - prev) * alpha`。 |
| `struct ctl_debounce { bool value; bool pending; long since_ms; }` | 去抖状态。 |
| `struct ctl_debounce ctl_debounce_init(bool initial, long now_ms)` | 初始化稳定值为 `initial`。 |
| `struct ctl_debounce ctl_debounce_update(struct ctl_debounce d, bool raw, long now_ms, long stable_ms)` | 输入必须稳定至少 `stable_ms` 才改变 `value`；非正 `stable_ms` 立即生效。 |

### 5.22 `pid.h`

```c
#include "pid.h"
```

值式 PID 控制器。整个状态是扁平结构体，返回更新后的结构体并写回即可，不使用指针、内存块或全局状态。

| 类型/签名 | 说明 |
|---|---|
| `struct pid { double kp; double ki; double kd; double integral; double prev_error; double out_min; double out_max; double out; }` | 控制器状态与最近输出（头文件按每字段一行声明）。 |
| `struct pid pid_new(double kp, double ki, double kd, double out_min, double out_max)` | 初始化；上下限颠倒时自动交换，输出初值 0。 |
| `struct pid pid_reset(struct pid p)` | 清零积分、上次误差与输出，保留参数和限幅。 |
| `struct pid pid_step(struct pid p, double error, double dt)` | 以 `target - measured` 和 `dt`（秒）推进一步；输出限幅到 `[out_min, out_max]`；同方向饱和时跳过积分（条件积分抗饱和）；`dt <= 0` 时不更新积分/微分。调用方写回：`p = pid_step(p, err, dt);` 读取 `p.out`。 |

### 5.23 `link.h` 与 `block.h`

```c
#include "link.h"
#include "block.h"
```

按 `@links` 索引访问处理器链接，并提供类型化建筑感知/控制包装；无内存块、无隐藏状态、无阻塞循环。设备返回值是 `device` 句柄，越界/找不到返回 `null`。

`link.h`：

| 签名 | 说明 |
|---|---|
| `int link_count()` | 链接数量（`@links`）。 |
| `device link_at(int index)` | 取第 `index` 个链接；越界返回 `null`。 |
| `device link_find(block_t type)` | 按 `@type` 严格比较查找第一个匹配建筑；找不到返回 `null`。 |
| `struct link_scan { int index; device found; bool done; }` | 值式分帧扫描状态。 |
| `struct link_scan link_scan_start()` | 初始化扫描；无链接时 `done=true`。 |
| `struct link_scan link_scan_step(struct link_scan s, block_t type)` | 每次最多检查一个链接；匹配时写入 `found` 并结束，扫描到末尾也置 `done=true`。 |

`block.h`（`turret_shoot_at`/`turret_shoot_unit` 为兼容别名）：

| 签名 | 说明 |
|---|---|
| `block_t block_type(device b)` | 建筑类型数值 id（`@type` 经 `@id` 转回）；`null` 返回 0。 |
| `bool block_alive(device b)` | 非空、`@dead` 为假且 `@health > 0`。 |
| `bool block_enabled(device b)` / `void block_set_enabled(device b, bool on)` | 读取/设置 `@enabled`。 |
| `double block_health(device b)` / `double block_max_health(device b)` | 当前/最大血量；`null` 返回 0。 |
| `int block_item_count(device b, item_t item)` | 某物品数量；不存在/不适用/`null` 返回 0。 |
| `double block_liquid(device b, liquid_t liquid)` | 某液体数量；不存在/不适用/`null` 返回 0。 |
| `content_t block_config(device b)` / `void block_configure(device b, content_t value)` | 读取/设置配置；发送字面量 `"configure"`（Mindustry 逻辑解析器会规范化为 `config`）。 |
| `void block_color(device b, double r, double g, double b_)` | 设置颜色三通道（0..255，编译器允许的 `control color` 参数形式）。 |
| `void block_shoot_at(device turret, double x, double y, bool shoot)` | `control shoot`；坐标为 tile 坐标。 |
| `void block_shoot_unit(device turret, device target, bool shoot)` | `control shootp`。 |
| `device radar_nearest_enemy(device from, bool reverse)` / `device block_radar_nearest_enemy(...)` | 固定字面量 `radar("enemy","any","any","distance",from,reverse?1:0)`，`reverse=false` 最近、`true` 最远。 |

### 5.24 `unit.h`

```c
#include "unit.h"
```

单位发现、flag 归属、绑定与单步动作。默认无内存、无隐藏全局状态，非阻塞；扫描函数会改变当前绑定的 `@unit`。

| 签名 | 说明 |
|---|---|
| `typedef int unit_tag_t` | 单位 flag 标签类型。 |
| `bool unit_alive(device u)` | 非空、未死亡且 `@health > 0`。 |
| `bool unit_bind_device(device u)` | 把指定单位绑定为 `@unit` 并核对身份；死亡/不可绑定返回 false。 |
| `bool unit_owned(device u, int tag)` | 严格比较 `@flag` 与 `tag`；`tag == 0` 永不匹配。 |
| `bool unit_is_free(device u)` | 存活、未被逻辑控制、`@flag` 严格等于 0。 |
| `int unit_type_count()` / `unit_t unit_type_at(int index)` | `@unitCount` 与 `lookup("unit", index)`（经 `@id` 转数值 id）。 |
| `int unit_scan_count(unit_t type)` | 通过 `ubind(type)` 绕一圈统计单位数量；需要单位集合稳定。 |
| `device unit_find_free(unit_t type, int tag)` | 轮询 `ubind(type)`，找到空闲单位后 `ucontrol("flag", tag)` 并返回；`tag == 0` 返回 `null`。 |
| `device unit_find_by_tag(unit_t type, int tag)` | 轮询查找存活且标签等于 `tag` 的单位。 |
| `void unit_release(device u, int tag)` | 仅当当前标签仍等于 `tag` 时绑定并清 flag 为 0。 |
| `int unit_make_tag()` | 基于处理器 `@thisx/@thisy` 的稳定非零标签基。 |
| `bool unit_within(device u, double x, double y, double radius)` | 用 `sensor @x/@y` 平方距离判断，不调用 `ucontrol("within")`，避免夺控。 |
| `void unit_move(device u, double x, double y)` | 绑定后发送 `ucontrol("move", x, y)`。 |
| `bool unit_arrive(device u, double x, double y, double radius)` | 到达返回 true；否则发送 move 并返回 false，配合主循环轮询。 |
| `bool unit_take(device u, device from, item_t item, int amount)` | 发送 `itemTake` 并返回单位是否已持有至少 `amount`；已足够时直接返回 true。 |
| `bool unit_drop(device u, device to, item_t item, int amount)` | 发送 `itemDrop(to, amount)` 并返回单位是否已不再持有该物品；没有该物品时返回 true。 |
| `bool unit_mine(device u, item_t ore)` | 绑定后 `ulocate("ore", ore, ...)`；找到矿就发送 `ucontrol("mine", x, y)`，进入 2 tile 内返回 true。 |
| `int unit_payload_count(device u)` / `content_t unit_payload_type(device u)` | 读取 `@payloadCount`/`@payloadType`。 |
| `bool unit_payload_take(device u)` / `bool unit_payload_take_unit(device u)` | `payTake(0)` 拿建筑载荷 / `payTake(1)` 拿单位载荷；已有载荷或完成后返回 true。 |
| `bool unit_payload_drop(device u)` / `bool unit_payload_enter(device u)` | `payDrop` / `payEnter`。 |

归属约定：处理器用非零 flag 作为租约；`unit_find_free` 只占用存活、无控制且 flag 为 0 的单位；`unit_release` 只清自己的标签。`ucontrol` 控制约 10 秒失效，需要周期性重发动作命令。`unit_find_by_tag`/`unit_find_free`/`unit_scan_count` 都会使用 `ubind(type)` 的轮询游标并改变 `@unit`。

### 5.25 `display.h`

```c
#include "display.h"
```

固定字面量 `draw` 包装、颜色条、文字和显示屏尺寸辅助；`color_t`/`colorinfo_t` 来自 `mcolor.h`。`colorinfo_t` 分量按 0..1 归一化，原始 `display_color`/`display_bar_raw` 分量按 draw 指令的 0..255。`display_text`/`display_print_buffer`/`draw_text` 需要 v150+，低版本不声明。绘制命令受 256 条图形缓冲和 1024 条显示缓冲限制，调用方负责 `display_flush` 与分帧。

| 签名 | 说明 |
|---|---|
| `void display_clear(double r, double g, double b)` | `draw clear`。 |
| `void display_color(double r, double g, double b, double a)` | `draw color`，0..255。 |
| `void display_color_info(colorinfo_t c)` / `void display_color_packed(color_t color)` | 从归一化结构体/打包色设置颜色（需要 `packcolor`/`unpackcolor` 指令支持）。 |
| `void display_stroke(double width)` | `draw stroke`。 |
| `void display_line(double x1, double y1, double x2, double y2)` | `draw line`。 |
| `void display_rect(double x, double y, double w, double h)` / `void display_line_rect(...)` | `draw rect` / `draw lineRect`。 |
| `void display_poly(...)` / `void display_line_poly(...)` / `void display_triangle(...)` | 多边形/三角形绘制。 |
| `void display_image(double x, double y, content_t image, double size, double rotation)` | `draw image`。 |
| `void display_translate(double x, double y)` / `void display_scale(double sx, double sy)` / `void display_rotate(double degrees)` | `draw translate/scale/rotate`。 |
| `void display_flip_x()` / `void display_flip_y()` / `void display_flip(bool x, bool y)` | 用负 `scale` 实现翻转。 |
| `void display_reset()` / `void display_flush(device display)` | `draw reset` / `drawflush`。 |
| `void display_bar(double x, double y, double w, double h, double frac, color_t bg, color_t fg)`（另有 `colorinfo_t` 重载） | 背景矩形 + `frac` 限幅到 `[0,1]` 的前景填充条。 |
| `void display_bar_raw(double x, double y, double w, double h, double frac, double bg_r, double bg_g, double bg_b, double bg_a, double fg_r, double fg_g, double fg_b, double fg_a)` | 同上，但颜色直接使用 0..255 的 draw 分量。 |
| `color_t display_pack_color(double r, double g, double b, double a)` | 把 0..1 RGBA 打包为 `color_t`。 |
| `void display_text(double x, double y, string_t text, int align)`（v150+） | `print(text)` 后 `draw print x y align`；会使用并清空打印文本缓冲。 |
| `void display_print_buffer(double x, double y, int align)`（v150+） | 直接绘制当前打印文本缓冲。 |
| `int display_width(device display)` / `int display_height(device display)` / `int display_size(device display)` | 读取 `@displayWidth/@displayHeight`（80 或 176）；`display_size` 返回宽度。 |
| `draw_clear` / `draw_color` / `draw_stroke` / `draw_line` / `draw_rect` / `draw_line_rect` / `draw_poly` / `draw_line_poly` / `draw_triangle` / `draw_image` / `draw_translate` / `draw_scale` / `draw_rotate` / `draw_reset` / `draw_text` / `draw_bar` | 固定字面量包装的短别名（`draw_text` 仅 v150+）。 |

对齐常量：`DISPLAY_ALIGN_BOTTOM_LEFT`=0、`DISPLAY_ALIGN_BOTTOM_RIGHT`=1、`DISPLAY_ALIGN_TOP_LEFT`=2、`DISPLAY_ALIGN_TOP_RIGHT`=3。

---

## 6. 与 C 标准库的关系

**直接提供/近似的 C 函数：**

- `memcpy`（内建）；
- `sin`、`cos`、`tan`、`asin`、`acos`、`atan`、`ceil`、`floor`、`sqrt`、`pow`、`abs`（内建）；
- `memset`、`memset_near`（`memory.h`/`string.h`）；
- `strlen`、`strcpy`、`strcat`、`strcmp`、`strncpy`、`strncat`、`strncmp`、`strchr`、`strrchr`、`strstr`、`memcmp`、`memmove`（`string.h`，按 `char*` 实现，不是 `string_t`）；
- `atoi`、`atol`、`strtol`、`strtoul`、`div`、`ldiv`、`exit`、`abort`、`srand`（`stdlib.h`）；
- `printf`（内建；格式串必须是字面量，支持 `%d/%i/%u/%f/%s/%%`）；
- `assert`（内建；失败时打印并 `stop()`）；
- `time()`（`time.h`，基于 `@time`）；
- `errno`（`error.h`/`errno.h`，实际是 `_errId` 宏）。

**不提供：**

- `scanf`、`getchar`；
- `malloc`、`calloc`、`realloc`、`free`；
- `FILE`、`fopen`、文件/目录/网络 API；
- `qsort`、`bsearch`、`atexit`；
- `setjmp`/`longjmp`、信号、线程。

字符串值直接交给 `print()`/`printchar()`/`format()` 或内置函数；`string_t` 不是 `char*`。需要 C 字符缓冲区时使用 `char[]`/`char*`，需要只读字符串视图时使用 `include/string.h` 的 `string_view`。

---

## 7. 已知限制和注意事项

- `draw`/`control`/`ucontrol`/`radar`/`uradar`/`lookup`/`ulocate` 的 action/条件/类别字符串必须是**字面量**，不能是运行时拼接的字符串。
- `ulocate`/`ucontrol` 的输出参数使用 `&x`；旧的 `(volatile type*)` 输出写法已移除。`device` 输出也用 `&building`，不要把它放进内存再取地址。
- `#pragma id` 会覆盖内容 id，并关闭基于内置 lookup 表的数组选择；跨处理器时两边要使用一致的布局/id。
- `remote`/`sdlist` 需要真实存在的对端处理器和稳定的 `extern` 变量。
- `pdcreate`/`sdcreate` 的 size/id 当前要求整数常量。
- `display.h` 的打包颜色/`display_bar(color_t,...)` 依赖目标版本的 `packcolor`/`unpackcolor` 指令；`display_text` 依赖 v150+ 的打印缓冲语义（无头测试环境中字体资源可能不可用，此时只在 accurate 动作断言中验证生成的 `draw print`）。
- `archon.h`/`archon.js` 生成的指令依赖目标 Mindustry 版本；不同版本支持的动作/参数可能不同。
- `format`、`unpackcolor` 等较新的指令需要相应版本；`format` 和字符级的字符串操作要求 v150+，默认目标版本是 `154.3`。
- 没有动态内存分配；数组大小、结构体布局和句柄表示在编译期确定。
- `printf` 的格式串必须是字面量；`%d/%i/%u/%f/%s/%%` 已支持。常量参数在编译期格式化；运行时整数宽度、显式精度浮点和 v150+ 的字符串宽度/精度都有对应处理。`%f` 只有宽度没有精度、v150 以下的运行时 `%s` 宽度/精度会明确报错。
- 低于 v150 时 `printf` 逐段生成 `print`；`assert`、`stdbool`、`char*` 字符串函数和 `concat_print` 可用，`string_view`/`concat_to_message`/`printchar`/`format`/字符串索引/`@size` 仍要求 v150+。
- `assert` 失败时会打印并入 `stop()`；定义 `NDEBUG` 后 `assert` 调用会在预处理阶段消失。

语言层的差异（`goto`、VLA、`char`/`string_t` 的拆分、`remote`、`byname`、`auto`、数组布局、`#pragma` 等）见 [DIFFERENCES_FROM_C99.md](DIFFERENCES_FROM_C99.md)。

---

## 8. 标准库测试与开销约定

- 行为/状态测试放 `testers/unit_tests/stdlib/`，由 `node ..\tools\stdlib.mjs` 运行。
  纯算法/文本/时间模块可用 `// BACKEND: accurate`（JS `accurate` 模拟器）；依赖真实设备、
  单位、display、世界处理器或多处理器交互的测试用 `// BACKEND: live`（真实 Mindustry
  live 后端，场景用 `LIVE-*` 注释描述，坐标是 tile 坐标）。
- 两后端统一使用 `live.mjs` 的断言解析器：`EXPECT`、`EXPECT-BUFFER`、`EXPECT-APPROX`、
  `MESSAGE`、`DEVICE`、`MEM`/`SHARED`、`UNIT-*`（含通用 `UNIT`/`UNIT-APPROX`/`UNIT-COUNT`）、
  `DISPLAY`、`RULE`/`STATE`、`FLAG`/`TILE`、`SIZE-MAX`、`EMIT`/`EMIT-NOT`、`ACTION`/`ACTION-COUNT`
  等。每个测试只断言一次同一事实，形状确认优先用行为/状态断言，`EMIT` 只用于行为测试无法观察
  的表示事实；参数错误用 `negative/` 编写。accurate 还支持 `SEED`/`IPT`/`PROCESSOR`、`NO-MEMORY`
  与 `// WORLD: name` 预设（`testers/unit_tests/stdlib/worlds/`）；live 解析并传递主程序/peer 的
  `MEMORY:`/`VERSION:` 配置，可配置 `LIVE-DEVICE` 的物品/液体/血量初值。
- 开销数字用 `node testers\tools\size.mjs <file.c>` 实测（默认同时测 normal 与
  `#pragma noinline`；`--json` 可供脚本使用，`--max-instructions`/`--max-heap` 可作回归门槛）。
  `node testers\tools\docsize.mjs --write docs\STANDARD_LIBRARY.md` 会把 `stdlib/` 用例的实测表
  写入本文 §9 的标记块；文档中的指令数/内存占用不得手填或凭估计填写。
- 无内存承诺用 `NO-MEMORY`/`nomem/` 验证；共享布局变更同时跑 `layout.mjs`；长驻程序必须有
  有界运行（`TICKS`/`live ticks`/`CYCLES`）或明确的停止条件。
- 版本门槛：源码可用 `// MIN-VERSION: N` 标注最低支持版本；`size.mjs` 会报告该值，否则按
  已知指令推断（默认基础版本 140，`format`/`printchar`/`@bufferSize` 推断为 150）。

---

## 9. 标准库测试开销表（自动生成）

下表由 `node testers\tools\docsize.mjs --write docs\STANDARD_LIBRARY.md` 从
`testers/unit_tests/stdlib/` 的用例实际测量生成（normal 与 `#pragma noinline` 两列）。
不要手改表格内容；修改用例或工具后重新生成并随提交更新。

<!-- SIZE-TABLE:BEGIN -->
| Test | Variant | Instr | Bytes | Heap cells | Stack | Min version | Target | Memory blocks |
|---|---|---:|---:|---:|---:|---|---:|---|
| `stdlib/accurate_button.c` | default | 36 | 1783 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_button.c` | noinline | 69 | 2846 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_control.c` | default | 354 | 14202 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_control.c` | noinline | 420 | 16727 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display.c` | default | 34 | 1054 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display.c` | noinline | 92 | 3368 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display_text.c` | default | 11 | 248 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display_text.c` | noinline | 23 | 743 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_link_block.c` | default | 339 | 13843 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_link_block.c` | noinline | 364 | 14814 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_memory_io.c` | default | 115 | 3171 | 4 | 4 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_memory_io.c` | noinline | 115 | 3171 | 4 | 4 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_noinline_opt.c` | default | 36 | 1284 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_noinline_opt.c` | noinline | 36 | 1284 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_nomem.c` | default | 11 | 243 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_nomem.c` | noinline | 11 | 243 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_numeric.c` | default | 14 | 343 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_numeric.c` | noinline | 14 | 343 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_pid.c` | default | 249 | 10734 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_pid.c` | noinline | 282 | 12124 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_seed_ipt.c` | default | 15 | 346 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_seed_ipt.c` | noinline | 15 | 346 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_time_tick.c` | default | 16 | 494 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_time_tick.c` | noinline | 16 | 494 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer.c` | default | 157 | 9287 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer.c` | noinline | 160 | 7372 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer_clock.c` | default | 33 | 1333 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer_clock.c` | noinline | 48 | 1691 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt.c` | default | 37 | 1015 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt.c` | noinline | 86 | 2797 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_branch.c` | default | 46 | 1767 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_branch.c` | noinline | 70 | 2524 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_chain.c` | default | 19 | 573 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_chain.c` | noinline | 45 | 1566 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_handle.c` | default | 142 | 4260 | 0 | 2 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_value_opt_handle.c` | noinline | 157 | 4767 | 0 | 2 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_value_opt_loop.c` | default | 32 | 1117 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_loop.c` | noinline | 51 | 1825 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_member.c` | default | 27 | 838 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_member.c` | noinline | 61 | 2063 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_self_result.c` | default | 16 | 386 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_value_opt_self_result.c` | noinline | 32 | 908 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_world_action.c` | default | 14 | 416 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_world_action.c` | noinline | 14 | 416 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_block_api.c` | default | 174 | 6826 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_block_api.c` | noinline | 202 | 7876 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_device_state.c` | default | 21 | 599 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_device_state.c` | noinline | 21 | 599 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_display_api.c` | default | 42 | 1377 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_display_api.c` | noinline | 118 | 4371 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_initial_memory.c` | default | 12 | 285 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_initial_memory.c` | noinline | 12 | 285 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_shared_memory.c` | default | 52 | 1369 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_shared_memory.c` | noinline | 52 | 1369 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_unit_fields.c` | default | 17 | 440 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_fields.c` | noinline | 17 | 440 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_motion.c` | default | 174 | 6915 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_motion.c` | noinline | 174 | 6915 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_ownership.c` | default | 329 | 14563 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_ownership.c` | noinline | 339 | 14896 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_preset.c` | default | 14 | 416 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_preset.c` | noinline | 14 | 416 | 0 | none | 140 | 154.3 | none |
<!-- SIZE-TABLE:END -->
