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

`math.h` 还提供角度/几何/向量/随机辅助函数，见 §5.26。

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
| `colorinfo_t color_gray(double value)` | 归一化灰度色（分量限幅到 0..1）。 |
| `colorinfo_t color_with_alpha(colorinfo_t c, double alpha)` / `color_alpha(...)` | 设置归一化 alpha。 |
| `colorinfo_t color_lerp(colorinfo_t a, colorinfo_t b, double t)` | 归一化 RGBA 线性插值。 |
| `colorinfo_t color_hsv(double h, double s, double v, double alpha)` | HSV（h 为度数，s/v/alpha 限幅 0..1）转 RGBA。 |
| `color_white()` / `color_black()` / `color_red()` / `color_green()` / `color_blue()` / `color_yellow()` / `color_cyan()` / `color_magenta()` / `color_orange()` | 常用调色板（归一化 RGBA）。 |
| `color_t color_pack_hsv(...)` / `color_t color_with_alpha_packed(color_t color, double alpha)` / `color_t color_lerp_packed(color_t a, color_t b, double t)` | 打包色版本，依赖 `packcolor`/`unpackcolor`。 |

`unpackcolor` 依赖目标 Mindustry 版本的 `unpackcolor` 指令。`colorinfo_t` 字段为 `float`，进入 `packcolor` 前按 0..1 处理；调色板与 HSV/alpha/lerp 辅助均为纯寄存器代码，无内存块依赖。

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
| `bool button_pressed(device d, bool reset)` | `hasPressedDev` 的 device-first 别名。 |
| `struct button_edge { bool last; }` / `button_edge_init(bool initial)` | 边沿检测状态（1 个 bool，调用方持有）。 |
| `struct button_edge_result { struct button_edge state; bool value, pressed, released; }` / `button_edge_update(edge, device d, bool reset)` | 读一次开关并报告当前值、上升沿/下降沿；把返回的 `state` 写回。 |
| `struct button_debounce { struct ctl_debounce debounce; bool raw; }` / `button_debounce_init(bool initial, long now_ms)` | 去抖状态（使用 `control.h` 的 `ctl_debounce`）。 |
| `struct button_debounce_result { ...; bool value, pressed, released; }` / `button_debounce_update(state, device d, bool reset, long now_ms, long stable_ms)` | 采样开关并推进去抖；`pressed`/`released` 是稳定值本次变化的单次边沿。`reset=true` 会消费开关，适合边沿检测，不适合配合 `stable_ms>0` 的去抖。 |

### 5.9 `merui.h` 与 `merui_simp.h`

```c
#include "merui.h"
#include "merui_simp.h"   // 可选：sync/async 别名
```

`merui.h` 把常用的“绑定单位、移动、采矿、取放物品”组合成返回 `mOpRet_t` 的函数：

| 类型/签名 | 说明 |
|---|---|
| `struct mOpRet_t { bool success; int operation_id; int err_code; }` | 操作结果。 |
| `struct mCoreRet { bool found; device core; }` | 核心查找结果。 |
| `mCoreRet get_core_once(bool combat)` | 非阻塞单次扫描所有单位类型；找到核心返回 `found=true`，否则 `found=false`。 |
| `device get_core_wait(bool combat)` | 显式命名的阻塞搜索：循环直到找到核心。 |
| `device get_core(bool combat)` | 兼容包装，等价于 `get_core_wait`。 |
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

`get_core`/`get_core_wait` 是死循环直到找到目标；不要在无法找到核心的地图里直接调用，优先使用 `get_core_once` 分帧扫描。`merui.h` 定位为短动作组合/兼容层，归属、flag 租约与单步校验以 `unit.h` 为准。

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

### 5.26 `math.h` 的几何/向量扩展

在保留 `distance` 与 C 数学兼容名的同时，`math.h` 增加纯数值辅助；角度统一为**度数**，与内置 `sin`/`cos`/`tan`/`adiff` 一致，无内存块、无隐藏状态、无版本依赖。

| 签名 | 说明 |
|---|---|
| `double math_dist2(double x1, double y1, double x2, double y2)` | 平方距离，避免开方。 |
| `double math_len(double x, double y)` | 用内置 `op len` 求向量长度。 |
| `double math_angle_to(double x1, double y1, double x2, double y2)` | 从 (x1,y1) 指向 (x2,y2) 的角度（度），使用 `op angle`。 |
| `double math_clamp(double v, double lo, double hi)` | 限幅到 `[lo, hi]`。 |
| `double math_lerp(double a, double b, double t)` | 线性插值。 |
| `double math_smoothstep(double edge0, double edge1, double x)` | Hermite smoothstep；零宽区间在 `x < edge0` 返回 0，否则返回 1。 |
| `double math_wrap_360(double deg)` / `double math_wrap_angle(double deg)` | 角度归一化到 `[0,360)` / `[-180,180)`。 |
| `double math_deg_to_rad(double degrees)` / `double math_rad_to_deg(double radians)` | 弧度/角度换算（另有 `deg_to_rad`/`rad_to_deg` 短别名）。 |
| `double math_rand_range(double lo, double hi)` | 基于内置 `rand` 的 `[lo, hi)` 随机值；上下界颠倒会自动交换，相等时不消耗随机数。 |
| `struct math_vec2 { double x, y; }` / `typedef ... vec2` | 寄存器值向量；`math_vec2_make/add/sub/dot/len/dist` 提供基础运算。 |

`math_len`/`math_angle_to` 使用函数级 `#pragma noinline` 的小型 asm 原语，公共包装仍可内联。库不做隐式浮点容差比较；阈值判断由调用方选择 `==` 或显式 epsilon。

### 5.27 `format.h` 与 `text.h`

```c
#include "format.h"   // 数字 -> char[] 缓冲
#include "text.h"     // print / printchar 展示层（包含 format.h、string.h）
```

`format.h` 把数字写入调用方的可写 `char` 数组/切片句柄，不占内存块（调用方可用 memory 或 `embedded_divided` 数组），不经过打印缓冲。容量语义类似 `snprintf`：返回**不含结尾 NUL** 的所需长度；`cap <= 0` 不写，`cap > 0` 总是补 NUL，超长截断到 `cap-1` 个字符。

| 签名 | 说明 |
|---|---|
| `int fmt_to_chars(char dst[], int cap, double value, int decimals)` | 定点格式，四舍五入（半离零）；`decimals` 限幅到 `[0,9]`。 |
| `int fmt_int_to_chars(char dst[], int cap, long value)` / `int fmt_uint_to_chars(char dst[], int cap, unsigned long value)` | 十进制整数；负数按格式输出。 |
| `int fmt_hex_to_chars(char dst[], int cap, unsigned long value, int digits, bool upper)` | 十六进制，至少 `digits` 位零填充，大小写可选。 |
| `int fmt_int_len(long value)` / `int fmt_fixed_len(double value, int decimals)` | 对应格式化结果的长度，不写缓冲。 |

非有限值输出 `nan`/`inf`/`-inf`；所有版本可用。`decimals` 超过 9 会被夹到 9，避免 53-bit 标量精度歧义。

`text.h` 是输出层：

| 签名 | 说明 |
|---|---|
| `void text_print_char(char c)` | v150+ 使用 `printchar`；低版本用内置 ASCII 字符表（数字、常用标点与格式器用到的字母）回退到多条 `print`。 |
| `void text_print_fixed(double value, int decimals)` | 按定点输出（同 `fmt_to_chars` 舍入规则）。 |
| `void text_print_int(long value)` | 十进制整数输出。 |
| `void text_print_pad_left(double value, int decimals, int width, char pad)` / `text_print_pad_left(double value, int width, char pad)` | 左补 `pad` 到最少 `width` 字符；3 参数版按 `decimals=0`。 |
| `void text_print_time(long seconds)` | `MM:SS`（分钟/秒至少两位，支持超过 99 分钟）；负数前加 `-`。 |
| `void text_print_hex(unsigned long value, int digits)` / `text_print_hex_upper(...)` | 十六进制输出，零填充到 `digits` 位。 |
| `void text_print_percent(double ratio, int decimals)` | 输出 `ratio*100` 加 `%`。 |
| `void text_print_kv(string_t key, double value)` / `text_print_kv_fixed(string_t key, double value, int decimals)` | 输出 `key: value`。 |
| `int text_format_to_chars(char dst[], int cap, double value, int decimals)` | `fmt_to_chars` 的 text_ 包装。 |
| `string_view text_concat_message(device msg, string_t a, string_t b)`（v150+） | `concat_to_message` 包装：写入并 flush message，返回活视图。 |
| `void text_print_view(string_view v)` / `int text_view_len(string_view v)`（v150+） | `sv_print`/`sv_len` 包装。 |

打印缓冲上限仍为 400 字符；`text_print_*` 不吞错误，也不添加换行。原生 `string_t` 运行时拼接请使用 message 视图（v150+，覆盖后旧视图失效）或 `char[]` 缓冲。

### 5.28 `collections.h`

全部算法以**数组句柄**为一等参数，支持 memory、`embedded_divided`/`embedded_lookup`、`encoded`（只读）、寄存器数组和 `slice`；不递归、不分配内存、不依赖布局。数量参数 `n` 会被夹到实际可用长度。

**单 cell 任意值层 `col_cell_*`（`null_t[]` / `const null_t[]`）**：只做表示无关的 cell 搬运，适用于数值、内容 id、寄存器 `device`/`content_t`/`string_t` 等单 cell 元素；多 cell 结构体数组会被编译器按连续 cell 暴露，不应以“元素语义”使用这一层。

| 签名 | 说明 |
|---|---|
| `void col_cell_copy(null_t dst[], const null_t src[], int n)` | 复制 `min(n, lenof(dst), lenof(src))` 个 cell。 |
| `void col_cell_fill(null_t a[], int n, null_t value)` | 填充前 `n` 个 cell。 |
| `void col_cell_swap(null_t a[], int i, int j)` | 交换两个 cell；越界忽略。 |
| `void col_cell_reverse(null_t a[], int n)` | 前 `n` 个 cell 原地反转。 |
| `void col_cell_rotate(null_t a[], int n, int shift)` | 左旋转 `shift`（负值右旋），用三次反转实现、无额外缓冲。 |
| `int col_cell_find(const null_t a[], null_t value, int n)` | 用 `stricteq` 找第一个严格相同 cell，未找到返回 -1。 |

**数值算法层 `col_num_*`（`double[]` / `const double[]`，可直接传 `int[]`）**：

| 签名 | 说明 |
|---|---|
| `double col_num_sum/min/max(const double a[], int n)` | 求和/最小/最大；空数组返回 0。 |
| `int col_num_find(const double a[], double value, int n)` | 方言数值相等比较，未找到返回 -1。 |
| `int col_num_find_eps(const double a[], double value, int n, double eps)` | 显式绝对误差查找。 |
| `void col_num_sort(double a[], int n)` | 原地升序选择排序。 |
| `int col_num_bsearch(const double a[], double key, int n)` | 升序数组二分查找，未找到返回 -1。 |

**值式容器/记录/位集合**：

| 类型/签名 | 说明 |
|---|---|
| `struct col_ring { double data[]; int head, size, cap; }` | 调用方数组上的环形缓冲状态（寄存器结构体）。 |
| `col_ring_bind(double buf[])` / `col_ring_clear(r)` | 绑定数组（容量取 `lenof(buf)`）/ 清空状态。 |
| `col_ring_empty/full/size/capacity(r)` | 查询状态。 |
| `col_ring_push(r, double v)` | 返回 `{state, ok}`；满或容量 0 时失败且状态不变。 |
| `col_ring_pop(r)` / `col_ring_peek(r)` / `col_ring_get(r, offset)` | 返回 `{value, ok}`；`offset=0` 为最旧元素。 |
| `void col_record_copy(double dst[], const double src[], int count, int width)` / `col_record_fill(...)` | 复制/填充 `count * width` 个 cell（按可用长度截断）。 |
| `void col_record_reverse(double cells[], int count, int width)` | 以 `width` 为单位反转记录，不反转记录内部字段。 |
| `int col_bitset_word_count(int bits)` | 32-bit cell 所需的字数。 |
| `col_bitset_clear/set/reset/toggle/test/count(...)` | 以 32-bit word 存储在 `int words[]` 中；`test` 对越界返回 false。 |

`const`/`encoded` 句柄传给可写算法会被编译器拒绝；`null_t[]` 视图保持只读承诺。

### 5.29 `ui.h`

轻量值式 UI 状态与绘制辅助。无隐藏全局状态；输入来自链接的开关/按钮（读取后消费复位），绘制写入普通 draw 缓冲，调用方负责 `display_flush` 和 256 条绘制缓冲上限。列表状态/导航/图绘制全版本可用；文本相关绘制需要 v150+（`string_view`、`printchar`、`draw print`）。

| 类型/签名 | 说明 |
|---|---|
| `struct ui_list { int selected; int top; int page_size; }` | 分页列表状态。 |
| `ui_list_init(int page_size)` | 初始化；`page_size < 1` 夹到 1。 |
| `ui_list_clamp(s, count)` / `ui_list_select(s, index, count)` / `ui_list_move(s, delta, count)` / `ui_list_page(s, pages, count)` | 限幅选择/滚动窗口、选择、按项移动、按页移动（返回新状态）。 |
| `struct ui_list_input_result { struct ui_list state; int action; }` | 输入结果；动作码为 `UI_LIST_NONE`(0)、`UI_LIST_UP`(1)、`UI_LIST_DOWN`(2)、`UI_LIST_CONFIRM`(3)。 |
| `ui_list_input(s, device up, device down, device ok, int count)` | 采样三个开关（空设备忽略）并复位；上/下移动选择，ok 只报告确认不改选择。 |
| `int ui_list_input_inplace(struct ui_list *byname s, device up, device down, device ok, int count)`（v150+） | 通过 byname 指针原地更新列表并返回动作码。 |
| `struct ui_style { colorinfo_t bg, fg, selected_bg, selected_fg; }` / `ui_style_make(...)` / `ui_style_default()` | 列表配色（归一化 RGBA）。 |
| `void ui_list_draw(device display, double x, double y, double w, double row_h, struct ui_list s, const string_view items[], struct ui_style style)`（v150+） | 绘制可见行：每行背景/前景颜色 + 矩形 + `sv_print` 后用 `display_print_buffer` 显示；不调用 `drawflush`。 |
| `void ui_graph_draw(double x, double y, double w, double h, const double values[])` | 将 `[0,1]` 值序列画成折线（高值靠上），至少 2 个值，越界限幅；使用当前 draw 颜色。 |
| `void ui_graph_draw_range(double x, double y, double w, double h, const double values[], double min_value, double max_value)` | 将 `[min_value,max_value]` 线性映射到图框；零区间映射到中线。 |

### 5.30 `sync.h` 与 `shared_queue.h`

共享内存协议辅助。库不分配共享对象：应用在文件作用域声明 `shared` 对象，两个处理器必须使用相同的共享块配置/`stableId` 和相同的声明顺序（用 `layout.mjs` 或 `--check-layout` 验证）。`shared_queue.h` 也可单独包含；`sync.h` 包含它。共享内存无原子性/顺序保证，下列算法依赖各处理器顺序执行读写；多字段协议请配合 seq/ack 或锁使用。

建议的共享声明模板（两端一致，`= noinit` 或非 owner 使用 `shared extern` 以避免重置）：

```c
struct sync_mailbox { int seq, ack, state; double value; };
struct sync_ring { int head, tail, count, cap; };
struct sync_heartbeat { int value; long last_ms; };

shared struct sync_mailbox mb = noinit;
shared double ring_data[8] = noinit;
shared struct sync_ring ring = noinit;
shared int flags[2] = noinit;
shared int turn = noinit;
shared int levels[4] = noinit;   // Filter：长度 = total
shared int turns[4] = noinit;    // Filter：turn[0] 不用，turn[1..total-1] 为各层 victim
shared struct sync_heartbeat hb = noinit;
```

内存配置示例：`shared1=64:shared:1, priv1=64:private`（shared 块需要 `stableId`；`shared` 对象放在 shared 块，私有栈/临时量放 private 块）。

| 类型/签名 | 说明 |
|---|---|
| `void sync_mailbox_init(shared struct sync_mailbox *mb)` | 清零 seq/ack/state/value。 |
| `bool sync_mailbox_send(shared struct sync_mailbox *mb, double value)` | 上一消息未确认时返回 false 且不改状态；否则先写 value/state 再递增 seq，返回 true。 |
| `struct sync_recv_result { double value; bool ok; }` / `sync_mailbox_recv(mb)` | 无消息返回 ok=false；有消息时读取 value、返回 ok=true 并更新 ack/state。 |
| `sync_mailbox_peek(mb)` / `sync_mailbox_empty(mb)` / `sync_mailbox_full(mb)` | 查看/查询状态。 |
| `void sync_ring_init(shared struct sync_ring *r, int cap)` | 初始化；负容量夹到 0。 |
| `struct sync_ring_push_result { bool ok; }` / `sync_ring_push(r, shared double *data, double value)` | 非阻塞入队；满或容量 0 返回 ok=false。 |
| `struct sync_double_result { double value; bool ok; }` / `sync_ring_pop(r, data)` | 非阻塞出队；空返回 `{0,false}`。 |
| `sync_ring_peek(r, data)` / `sync_ring_get(r, data, offset)` / `sync_ring_empty/full/size(r)` | 查看队首/按逻辑偏移读取/查询状态。 |
| `void sync_peterson_init(shared int *flag, shared int *turn)` | 两进程 Peterson 初始化（flag[2]、turn[1]）。 |
| `bool sync_peterson_trylock(flag, turn, int me)` | 非阻塞尝试；失败会清除自己的 flag。`me` 为 0/1。 |
| `void sync_peterson_lock_wait(flag, turn, int me)` | 显式阻塞版，自旋用 `wait(0)`。 |
| `void sync_peterson_unlock(shared int *flag, int me)` | 释放。 |
| `void sync_filter_init(shared int *level, shared int *turn, int total)` | N 进程 Filter 初始化；两个数组各需 `total` 项。 |
| `void sync_filter_lock_wait(level, turn, int me, int total)` | 阻塞 Filter 锁；`level[me]=total` 表示临界区。 |
| `void sync_filter_unlock(shared int *level, int me)` | 解锁（level[me]=0）。 |
| `void sync_heartbeat_init(shared struct sync_heartbeat *h)` | value=0、last_ms=`@time`。 |
| `void sync_heartbeat_beat(h, long now_ms)` / `sync_heartbeat_read(h)` | 递增计数并记录时间 / 读成值结构体。 |
| `bool sync_watchdog_expired(struct sync_heartbeat h, long now_ms, long timeout_ms)` | `timeout_ms <= 0` 视为过期；否则 `now_ms - last_ms >= timeout_ms`。 |
| `bool sync_watchdog_shared_expired(shared struct sync_heartbeat *h, long now_ms, long timeout_ms)` | 上者加共享读取。 |

### 5.31 `world.h`

世界处理器高层地图脚本包装。**仅世界处理器/编辑器特权环境可用**，普通逻辑处理器执行会被目标游戏按特权指令处理。全部为固定字面量 token 的 `asm` 包装（函数级 `noinline`，不开启全局 pragma），不依赖 `archon.js` 扩展注册，可与 `archon.js` 共存；需要任意字面量 status/rule/marker/effect 名时直接使用 `archon.js`。坐标使用 tile 坐标。函数不阻塞（`_wait` 消息变体除外）。

| 签名 | 说明 |
|---|---|
| `content_t world_get_floor/ore/block(int x, int y)` / `device world_get_building(int x, int y)` | `getblock` 四层查询，返回内容句柄/建筑句柄。 |
| `void world_set_block(content_t block, int x, int y, content_t team, double rotation)` | `setblock block ...`。参数类型是内容句柄（如 `@router` 或 getblock 结果），不是数值 `block_t` id。 |
| `void world_set_floor(content_t floor_block, int x, int y)` / `world_set_ore(content_t ore_block, int x, int y)` | `setblock floor/ore`。 |
| `void world_fill_block(content_t block, int x, int y, int width, int height, content_t team, double rotation)` / `world_fill_floor(...)` / `world_fill_ore(...)` | 矩形区域循环填充。 |
| `void world_replace_block(content_t from_block, content_t to_block, int x, int y, int width, int height, content_t team, double rotation)` | 扫描矩形并把匹配 `from_block` 的方块替换为 `to_block`（用 `stricteq`）。 |
| `void world_query_rect_units/buildings(content_t team, double x, double y, double width, double height)` / `world_query_circle_units/buildings(team, x, y, radius)` | `query` 固定 shape/type 包装；结果存游戏 `@queries`。 |
| `null_t world_query_at(int index)` | 从 `@queries` 读取第 `index` 项（越界返回 null）。 |
| `device world_spawn(content_t unit, double x, double y, double rotation, content_t team)` | `spawn` 并返回单位设备句柄。 |
| `void world_spawn_wave(int x, int y, bool natural)` / `world_spawn_natural_wave()` | `spawnwave`；永久自然波次使用 `natural=true`。 |
| `bool world_weather_active(content_t weather)` / `void world_set_weather(content_t weather, bool active)` | `weathersense`/`weatherset`。 |
| `void world_status_apply_burning/freezing/wet/sapped/electrified/tarred/overdrive/shielded(device unit, double seconds)` 与对应 `world_status_clear_*(device unit)` | 固定 status 名包装（`status false/true <name>`）。 |
| `void world_rule_wave(int)` / `world_rule_wave_timer(bool)` / `world_rule_waves(bool)` / `world_rule_wave_sending(bool)` / `world_rule_wave_spacing(double seconds)` / `world_rule_current_wave_time(double seconds)` / `world_rule_attack_mode(bool)` / `world_rule_enemy_core_build_radius(double tiles)` / `world_rule_drop_zone_radius(double tiles)` / `world_rule_unit_cap(int)` / `world_rule_lighting(bool)` / `world_rule_can_game_over(bool)` / `world_rule_pause_disabled(bool)` / `world_rule_ambient_light(double)` / `world_rule_solar_multiplier(double)` / `world_rule_drag_multiplier(double)` | 全局 `setrule` 包装。 |
| `void world_rule_map_area(int x, int y, int width, int height)` / `world_rule_ban(content_t)` / `world_rule_unban(content_t)` | 地图区域限制与内容禁用/解禁。 |
| `void world_rule_team_build_speed/unit_health/unit_build_speed/unit_mine_speed/unit_cost/unit_damage/block_health/block_damage(content_t team, double value)` | 队伍专属规则（值在前、team 在 `p1`）。 |
| `bool world_message_notify()` / `world_message_announce(double duration)` / `world_message_toast(double duration)` / `world_message_mission()` | `message` 非阻塞变体，返回成功标志；文本来自当前打印缓冲。 |
| `void world_message_announce_wait(double duration)` / `world_message_toast_wait(double duration)` / `world_message_notify_wait()` | 使用 `@wait` 的阻塞变体。 |
| `void world_locale_print(string_t key)` | `localeprint`，把本地化文本追加到打印缓冲。 |
| `void world_cutscene_pan(double x, double y, double speed)` / `world_cutscene_zoom(double level)` / `world_cutscene_stop()` | `cutscene` 包装。 |
| `void world_explosion(content_t team, int x, int y, double radius, double damage, bool air, bool ground, bool pierce, bool show_effect)` | `explosion`。 |
| `void world_effect_warn/spawn(double x, double y)` / `world_effect_place_block/break_block(double x, double y, double size)` | 常用 `effect` 固定包装。 |
| `void world_play_sound_global(int sound, double volume, double pitch, double pan, bool limit)` / `world_play_sound_positional(int sound, double volume, double pitch, double x, double y, bool limit)` | `playsound`；`sound` 为数值 id（如 `@sfx-shoot` 的数值）。 |
| `void world_make_marker_shape/point/text(int id, double x, double y, bool replace)` / `world_marker_remove(int id)` / `world_marker_move/end_pos(int id, double x, double y)` / `world_marker_radius(int id, double radius)` / `world_marker_flush_text(int id, bool fetch)` | 固定 marker 类型/控制包装。 |
| `bool world_get_flag(string_t name)` / `void world_set_flag(string_t name, bool value)` | 目标 flag 读写，返回布尔。 |
| `void world_set_prop(content_t property, device target, null_t value)` | `setprop`。 |

### 5.32 `debug.h`

可观测性/调试辅助；状态全部由调用方持有，无隐藏全局状态/内存块。HUD 部分依赖 v150+ 的 `display.h` 文本绘制并写入当前显示缓冲（调用方 flush）。

| 类型/签名 | 说明 |
|---|---|
| `long debug_now_ms()` / `int debug_ipt()` | `@time`/`@ipt` 读取。 |
| `struct debug_timer { long start_ms; }` / `debug_timer_start()` / `debug_timer_start_at(long now_ms)` | 计时状态。 |
| `long debug_timer_elapsed(t, long now_ms)` / `double debug_timer_elapsed_seconds(...)` | 经过毫秒/秒。 |
| `struct debug_heartbeat { int value; long last_ms; }` / `debug_heartbeat_init(now_ms)` / `debug_heartbeat_beat(h, now_ms)` | 值式心跳计数。 |
| `bool debug_watchdog_expired(h, long now_ms, long timeout_ms)` | 看门狗超时判断（非正超时立即过期）。 |
| `struct debug_log { double data[]; int head, count, cap; }` / `debug_log_bind(double buf[])` / `debug_log_clear(log)` | 调用方数组上的环形日志。 |
| `debug_log_write(log, double value)` / `debug_log_count(log)` / `debug_log_capacity(log)` / `debug_log_at(log, int index)` / `debug_log_dump(log)` | 写入（满时覆盖最旧）、查询、按 0=最旧读取（返回 `{value, ok}`）、以空格分隔打印全部。 |
| `void debug_print_value(string_t label, double value)` / `debug_print_bool(string_t label, bool value)` | 输出 `label=value` / `label=true/false`。 |
| `void debug_warn(string_t message)` | 输出 `[debug] message`。 |
| `void debug_fail(string_t message, int line)` | 输出 `[debug] fail at line N: message` 并 `stop()`。 |
| `#define debug_assert(condition, message)` | 条件假时调用 `debug_fail(message, __LINE__)`；定义 `NDEBUG` 时整个宏（含 message 表达式）为空。 |
| `struct debug_hud { double x, y, line_height; int line, align; }` / `debug_hud_start(x, y, line_height, align)`（v150+） | HUD 行游标。 |
| `debug_hud_text(device display, hud, string_t text)` / `debug_hud_value(device display, hud, string_t label, double value)`（v150+） | 在当前行显示字符串/`label=value` 并推进 `line`；仍由调用方 `display_flush`。 |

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
- `math.h` 的角度辅助统一用度数；`math_len`/`math_angle_to` 依赖 `op len`/`op angle`；`math_rand_range` 使用内置 `rand`，其序列由目标游戏/测试种子决定。
- `format.h` 的 `decimals` 限幅到 0..9（53-bit 标量精度），超长输出按 `cap` 截断；`text.h` 的低版本字符回退只覆盖内置 ASCII 表，v150+ 才支持任意 `printchar` 字符；`text_concat_message` 返回的 message 视图会被后续写 message 覆盖。
- `collections.h` 的 `col_cell_*` 层只做单 cell 搬运；把多 cell 结构体数组传给 `null_t[]` 会按连续 cell 暴露而非元素语义。`col_num_*`/`col_record_*`/`col_bitset_*` 不做浮点容差隐藏比较，`col_record_*` 需要调用方保证 `count/width` 与数据布局一致。
- `ui.h` 的 `ui_list_draw`、`ui_list_input_inplace` 和文本绘制需要 v150+；`ui_list_draw` 不自动 `display_flush`，每行会消耗打印缓冲并由 `draw print` 清空（真实游戏语义），draw 指令数量受 256 条缓冲限制；输入函数会消费开关的 `@enabled` 状态。
- `sync.h`/`shared_queue.h` 只提供协议与值结构体，不声明/初始化共享对象；两端必须使用相同共享块配置、`stableId` 和声明顺序，非 owner 用 `shared extern` 或双方 `= noinit`。共享内存**无原子性/内存序保证**，多处理器访问需按文档的 seq/ack、锁或握手约定使用；Filter 的 `level`/`turn` 数组长度必须为 `total`（`turn[0]` 不使用）。共享协议函数使用函数级 `noinline`。
- `world.h` 的指令只能在世界处理器/特权环境执行，且依赖目标 Mindustry 版本支持；所有 action/layer/rule/status/marker 名是头文件内的固定字面量，任意名称请使用 `archon.js`。`world_set_block/floor/ore` 接收内容句柄（`content_t`），不是数值 `block_t` id；大范围 fill/replace 循环的指令/时间开销由调用方评估。
- `debug_assert` 在定义 `NDEBUG` 时消失；`debug_fail` 会 `stop()`。`debug.h` 的 HUD 函数需要 v150+，写入当前显示缓冲而不自动 flush。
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
| `stdlib/accurate_button.c` | default | 36 | 1845 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_button.c` | noinline | 69 | 2866 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_button_edges.c` | default | 385 | 22301 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_button_edges.c` | noinline | 425 | 23589 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_collections_bitset.c` | default | 361 | 19220 | 0 | 3 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_bitset.c` | noinline | 361 | 19220 | 0 | 3 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_cells.c` | default | 596 | 32626 | 0 | 26 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_cells.c` | noinline | 596 | 32626 | 0 | 26 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_containers.c` | default | 619 | 31927 | 0 | 18 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_containers.c` | noinline | 651 | 33033 | 0 | 14 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_memory.c` | default | 605 | 28696 | 4 | 8 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_collections_memory.c` | noinline | 605 | 28696 | 4 | 8 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_collections_num.c` | default | 395 | 18396 | 0 | 6 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_collections_num.c` | noinline | 395 | 18396 | 0 | 6 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_control.c` | default | 354 | 14202 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_control.c` | noinline | 420 | 16727 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_debug.c` | default | 310 | 14561 | 0 | 6 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_debug.c` | noinline | 454 | 20452 | 0 | 3 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_debug_hud.c` | default | 57 | 3617 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_debug_hud.c` | noinline | 152 | 7118 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display.c` | default | 34 | 1054 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display.c` | noinline | 92 | 3368 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display_text.c` | default | 11 | 248 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_display_text.c` | noinline | 23 | 743 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_link_block.c` | default | 339 | 13843 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_link_block.c` | noinline | 364 | 14814 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_math_ext.c` | default | 302 | 12441 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_math_ext.c` | noinline | 465 | 18039 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_mcolor.c` | default | 358 | 12923 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_mcolor.c` | noinline | 383 | 13697 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_memory_io.c` | default | 115 | 3171 | 4 | 4 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_memory_io.c` | noinline | 115 | 3171 | 4 | 4 cell(s) | 140 | 154.3 | bank1:64 |
| `stdlib/accurate_merui_core.c` | default | 54 | 2603 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_merui_core.c` | noinline | 54 | 2603 | 0 | none | 140 | 154.3 | none |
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
| `stdlib/accurate_text_format.c` | default | 517 | 26266 | 0 | 32 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_text_format.c` | noinline | 517 | 26266 | 0 | 32 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_text_low_version.c` | default | 344 | 19567 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_text_low_version.c` | noinline | 424 | 21521 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_text_print.c` | default | 436 | 25142 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_text_print.c` | noinline | 542 | 27762 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_text_view.c` | default | 99 | 5099 | 0 | none | 150 | 154.3 | none |
| `stdlib/accurate_text_view.c` | noinline | 172 | 7474 | 0 | none | 150 | 154.3 | none |
| `stdlib/accurate_time_tick.c` | default | 16 | 494 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_time_tick.c` | noinline | 16 | 494 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer.c` | default | 157 | 9287 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer.c` | noinline | 160 | 7372 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer_clock.c` | default | 33 | 1333 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_timer_clock.c` | noinline | 48 | 1691 | 0 | none | 140 | 154.3 | none |
| `stdlib/accurate_ui.c` | default | 761 | 39732 | 0 | 12 cell(s) | 150 | 154.3 | none |
| `stdlib/accurate_ui.c` | noinline | 867 | 42560 | 0 | 12 cell(s) | 150 | 154.3 | none |
| `stdlib/accurate_ui_low_version.c` | default | 166 | 8516 | 0 | 2 cell(s) | 140 | 154.3 | none |
| `stdlib/accurate_ui_low_version.c` | noinline | 200 | 9807 | 0 | 2 cell(s) | 140 | 154.3 | none |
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
| `stdlib/live_mcolor_packed.c` | default | 353 | 14360 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_mcolor_packed.c` | noinline | 390 | 15645 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_shared_memory.c` | default | 52 | 1369 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_shared_memory.c` | noinline | 52 | 1369 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_sync_shared.c` | default | 622 | 27629 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_sync_shared.c` | noinline | 622 | 27629 | 60 | none | 140 | 154.3 | shared1:64:shared, priv1:64 |
| `stdlib/live_ui_display.c` | default | 91 | 4774 | 0 | 3 cell(s) | 140 | 154.3 | none |
| `stdlib/live_ui_display.c` | noinline | 111 | 5603 | 0 | 3 cell(s) | 140 | 154.3 | none |
| `stdlib/live_unit_fields.c` | default | 17 | 440 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_fields.c` | noinline | 17 | 440 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_motion.c` | default | 174 | 6915 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_motion.c` | noinline | 174 | 6915 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_ownership.c` | default | 329 | 14563 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_unit_ownership.c` | noinline | 339 | 14896 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_api.c` | default | 295 | 13323 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_api.c` | noinline | 320 | 14651 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_preset.c` | default | 14 | 416 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_preset.c` | noinline | 14 | 416 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_query.c` | default | 67 | 2875 | 0 | none | 140 | 154.3 | none |
| `stdlib/live_world_query.c` | noinline | 67 | 2875 | 0 | none | 140 | 154.3 | none |
<!-- SIZE-TABLE:END -->
