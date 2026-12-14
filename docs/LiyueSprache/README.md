# Mindustry-C：将 C 代码编译为 Mindustry 逻辑处理器指令

## 什么是 Mindustry-C？

请注意：Mindustry-C 含有一定量 AI 生成的代码。

Mindustry-C 将 C 代码编译为 Mindustry 逻辑——因为后者太烧脑。

它不是宿主机上的 C 实现：没有操作系统、文件 I/O 或动态内存分配；值存放在处理器寄存器或链接的内存块里。完整的语言差异见
[DIFFERENCES_FROM_C99.md](../DIFFERENCES_FROM_C99.md)；标准库与内建函数见
[STANDARD_LIBRARY.md](../STANDARD_LIBRARY.md)。

## 安装

Mindustry-C 不需要安装。你只需要下载 `main.html` 和所有 JavaScript 文件，然后在同一目录下启动一个 HTTP 服务器（这一步是必要的，否则脚本会被 CORS 策略阻止）。

用较新的浏览器（至少支持 ES6）访问 `main.html` 即可。

建议保持网络连接，因为 `main.html` 中使用了来自 CDN 的 Bootstrap 以实现界面。

## 命令行编译器

根目录的 `mindc-cli.mjs` 可以在终端里编译程序，需要 Node.js 22.7 或更新版本（仓库里的 `.js` 是 ES module，而且没有 `package.json` 声明这一点），不需要安装任何依赖。

```
node mindc-cli.mjs -m cell1=64 program.c -o program.mlog
node mindc-cli.mjs program.c                 # 生成的代码写到 stdout
node mindc-cli.mjs --json program.c          # 机器可读报告
node mindc-cli.mjs --help
```

命令行**默认不链接内存块**：需要内存的程序必须显式写 `-m name=size[:private|shared[:stableId]]`。浏览器 IDE 默认使用 64 格的 `cell1`，但 CLI 不替程序做这个决定。`-I` 可以追加头文件和扩展的搜索目录；`#include "*.js"` 扩展会自动从磁盘加载。

**一个输入就是一个处理器程序。** 多个输入会各自编译、各自产出 `.mlog`，不会链接成一个程序：

```
node mindc-cli.mjs a.c b.c --out-dir build --check-layout
```

`--check-layout` 会以第一个输入为基准，逐个比对其它程序的共享内存 manifest；不一致时退出码为 `4`。这是编译器唯一能静态检查的跨程序事实（`remote` 的目标是运行期名字）。`--memory-for <输入>=<块列表>` 可以覆盖单个程序的内存块。

退出码：`0` 成功、`1` 编译错误、`2` 用法/IO、`3` 编译器内部异常、`4` 共享布局不一致。

## Mindustry-C 特性

- C 核心：函数、结构体、指针、数组、`typedef`、
  `for`/`while`/`do-while`/`switch`、`break`/`continue`/`return`。
- C99 便利：`//` 注释、`bool`/`true`/`false`、`inline`、`for` 初始化声明、指定初始化器（`.field =`、`[index] =`）、标准复合字面量 `(type){...}`，以及带 `#`、`##`、`__VA_ARGS__` 的函数宏。
- C 表面：真正的 `enum`（含 `typedef enum`，可作为 struct/union 成员和函数参数/返回值）、`typedef struct { ... } Name;`（匿名/具名/自引用）、`&&`/`||` 短路与 `?:` 单分支求值、`printf`（格式串需字面量；`%d/%i/%u/%f/%s/%%`；v150+ 用 `format`，低版本逐段用 `print`；常量编译期折叠，运行时整数宽度、显式精度浮点和 v150+ 字符串宽度/精度由内联或 `__printf_*` helper 处理）、`assert`，以及 `<stdbool.h>`/`<stdio.h>`/`<assert.h>` 兼容头。
- 声明：函数原型（含 `auto` 模式）、结构体/联合体前向声明（`struct P;`、`typedef struct P P;`），以及块作用域内的 typedef、结构体定义、enum 和函数原型（支持遮蔽）。不支持嵌套函数定义和 C11 匿名成员。
- C99 兼容头：`stddef.h`、`stdint.h`、`limits.h`、`float.h`、`ctype.h`、`stdlib.h`（atoi/strtol/div/exit 子集）、`string.h` 扩展、`inttypes.h`、`iso646.h`、`stdalign.h`、`stdnoreturn.h` 和 `errno.h`。`assert` 支持 `NDEBUG`；`_Static_assert`/`static_assert`、`__func__` 和 `restrict` 可用。
- 数据布局：多成员 `union` 在内存中重叠；unsigned/signed 位域按 LSB-first 打包进 52-bit cell，寄存器和内存结构体都支持。跨类型 union 读取是数值别名，不是字节级 bitcast。
- 多维数组按行优先展平；memory、寄存器、encoded 都可用，`a[i][j]` 编译为 `a[i * dim1 + j]`。handle 是一维 span，`int s[]` 可接收多维数组，`lenof(s)` 为总元素数。寄存器数组也支持 `byname` 指针元素和 flat registry struct 元素（坐标结构体、位域 storage cell、`byname` 成员等）；普通指针/聚合元素使用 memory。lookup 数组支持单 cell 元素和单寄存器 packed struct；多寄存器 struct 回退到寄存器布局。`remote` 数组也可以保留维度或使用扁平视图；register struct 元素按叶子名访问，`byname` 成员按 owner-relative 解释，运行时 device 检查由 `#pragma checkRemote` 控制。remote 数组必须用 `remote(device, name[, layout])` 绑定；`array(...)` 只描述本地存储，单独使用会被拒绝。
- `char` 与原生字符串分离：`char` 是 1-cell 字符/数值，`char*` 是普通指针、`char[]` 是 NUL 结尾的 C 数组；`string_t` 是 1-cell 的 Mindustry 字符串。`#include <string.h>` 提供只读 `string_view` 和 message 拼接（字符级操作要求 v150+）。
- 存储期：自动局部变量按调用；`static` 在本次运行内；`persistent` 跨处理器重启；普通文件作用域变量每次运行重置。
- 预处理器：对象宏和函数宏、`#undef`、`#if`/`#elif`/`#else`/`#endif`、
  `#ifdef`/`#ifndef`、`#include`、`#pragma`，以及 `#`/`##`/`...` 宏操作符。
  `goto` 和 VLA 会被拒绝。
- Mindustry 类型：`device`、`content_t`、`null_t`、`item_t`、`liquid_t`、
  `unit_t`、`block_t`，以及 `remote` 绑定。
- `auto device` 启动时按链接名绑定设备；也可以用 `getlink` 在运行时取。
- 数组：定长数组、推导最后一维、开放数组句柄，以及
  `traditional` / `embedded` / `encoded` / lookup 布局。
- 指针：普通两字地址指针，以及一字 `byname` 名字指针；
  `#pragma optimize(pointer)` / `struct_pointer`。
- `auto` 参数、`auto` 结构体成员和函数重载。
- `remote`：访问另一个处理器的变量、数组和指针。
- 内存块、函数栈、递归（开销较大）、`asm` 和原始 Mindustry 指令。
- 优化：常量折叠、循环模拟、常量 switch 折叠、encoded switch 派发、
  死代码删除、内联；不进行循环展开。

## 注意

1. 需要内存的情况：

- `volatile` 变量；
- 递归函数（其所有符号都会进入内存）；
- `array("traditional", ...)` 数组；
- 无法使用名字表示的普通 `&x` 指针；
- 太大或不适合放进寄存器的对象。

数组也可以放在寄存器、encoded 字符串或一个字的句柄里，所以“数组”不再自动等于“占用内存块”。

2. 非递归函数的局部量可以留在寄存器，但数组、`volatile` 变量和取地址的局部量仍可能需要内存。

3. 普通指针占两个字（block + position）；`byname` 名字指针或数组句柄占一个字。可以用 `widthof` 观察差异。

4. `union` 和位域有明确的、有意不同于 C99 的模型：多成员 union 放在内存里，跨类型读取是数值别名；位域每个 cell 最多 52 bit。请把它们当作 Mindustry-C 的类型，而不是字节精确的 C 布局。前向声明和函数原型遵循 C 的声明规则，限制见语言文档。

递归受支持但昂贵且更难预测；优先使用全局变量和迭代写法。避免在非 `main` 函数里声明需要内存的变量。内存布局可能还会预留 block 元数据；小数组通常可以用寄存器或 encoded 布局。

## 特殊语法

### Mindustry 相关

- `device` 描述建筑/单位句柄，`content_t` 描述内容句柄；`item_t`、
  `liquid_t`、`unit_t`、`block_t` 是更具体的内容类型，`null_t` 可以容纳任意值。
  结构体成员可以写开放维度数组（如 `device data[];`）：它是 1 个 cell 的句柄，声明后用 `q.data = 某个 device 数组;` 绑定，之后 `q.data[i]`、`lenof(q.data)` 和传给开放维度参数都可用。固定长度成员（`device data[4];`）仍按结构体内存布局存放。
- 用 `auto device conveyor1;` 绑定连接到处理器的建筑（`auto` 是必须的）。
- 文件作用域的 `extern` 让处理器变量按名字对其他处理器可见；
  `remote(processor, name)` 绑定另一侧的变量/数组/指针。这不是 C 的外部链接。
- `remote int *p` 和 `int *remote p` 含义不同：`remote` 写在哪一侧，决定哪一侧存储指针。
- `int *byname p` / `byname(&x)` 用名字表示变量，只占一个寄存器；这种指针不能做指针算术。
- 内置函数的输出参数（`ulocate`、`ucontrol`，以及声明了 `nominalPointers` 的 JS 扩展函数）统一写成 `&x`；旧的 `(volatile T*)` 输出转换写法已移除。
- 函数指针需要具体的 `typedef`；指向 `auto` 函数时需要一个具体版本。
- `array("...", {...})` 请求数组布局；可用布局见语言文档。

### 与 C/C++ 不同

- 空初始化列表不是可靠写法。`int a[] = {1, 2, 3};` 是支持的：最后一维由初始化列表推导。
- 字符串字面量是原生 `string_t` 值。`char` 是普通的 1-cell 字符/数值；`char*` 是真正的字符数组指针，`const char*` 可以指向字面量。`#include <string.h>` 提供有长度上界的 `strlen`/`strcpy`/`strcat`/`strcmp` 和只读 `string_view`。
- 完整差异见 [DIFFERENCES_FROM_C99.md](../DIFFERENCES_FROM_C99.md)。

## 旧文档

[TYPES_AND_FUNCTIONS.md](../TYPES_AND_FUNCTIONS.md) 是较早的简短参考；当前完整说明以
[DIFFERENCES_FROM_C99.md](../DIFFERENCES_FROM_C99.md) 和
[STANDARD_LIBRARY.md](../STANDARD_LIBRARY.md) 为准。
