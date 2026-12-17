---
title: 推测执行的安全代价完全指南：从一次 MariaDB 掉 54% 到 Zen 5 的免费缓解
module: branch
date: 2026-09-21
order: 3
summary: 同一个 SRSO 补丁，在一台 EPYC 7763 上让 MariaDB 掉 54%，却只让 Blender 慢 1.4%。本文把这个差距拆成可手算的两个因子，按微架构部件逐个清点推测执行留下的痕迹与缓解打在哪一级，复盘 2018 到 2026 被逐个打破的五个假设，最后横向对比 Intel、AMD、Arm、Apple 与 RISC-V 各家默认扛着哪些税。
tags: [推测执行, Spectre, Meltdown, retpoline, KPTI, IBPB, 侧信道, 微架构]
---
# 推测执行的安全代价完全指南：从一次 MariaDB 掉 54% 到 Zen 5 的免费缓解

> 同一颗 Zen 3 上，把 SRSO 缓解开到最重的一档，MariaDB 掉 54%，Blender 只慢 1.4%——而最贵的那一档并不意味着最彻底，它只是把预测器冲刷得最狠，代价也全部压在返回指令上。同一条指令的跨代差同样不讲道理：IBPB 在 Broadwell 上约 5600 周期，到 Cascade Lake 只剩 340，差了一个数量级。可见"缓解有多贵"从来不是一条曲线，而是两个因子的乘积：它打在哪一级微操作上（硬件常数），以及你的负载每秒触发多少次这类微操作（负载属性）。本文沿这个乘积往下走——先用四档实测把两个因子拆开，再进流水线数清每一类缓解究竟打在哪一级，然后回到 2018→2026，看五个"总该安全了"的假设如何被逐个打破，最后落到 2024–2026 年的真实处理器横向对比上。

---

## 一、现象：同一个 SRSO 补丁，MariaDB 掉 54% 而 Blender 只 +1.4%

### 论点

2023 年 8 月，AMD Inception（SRSO，CVE-2023-20569）的缓解补丁进入 Linux 内核。同一颗 CPU、同一个内核、同一套补丁，Phoronix 在一台 EPYC 7763 上跑出的结果是：MariaDB 掉 54%，而 Blender 只慢 1.4%（[Phoronix: Benchmarking The Performance Impact To AMD Inception Mitigations](https://www.phoronix.com/review/amd-inception-benchmarks)，Michael Larabel，2023）。

差了近两个数量级。这不是"补丁对某些程序更重"，而是因为**缓解的代价从来不是补丁的属性，是补丁和负载的乘积**：

> 代价 ≈（该缓解打在哪种微操作上）×（负载每秒执行多少次这类微操作）

前者是硬件常数，后者是负载属性。这篇文章要做的，就是把这两个因子分别钉死，让你拿到一台新机器、一个新补丁时，能自己算出这笔账。

### 论据一：四档配置下，同一台 EPYC 7763 的九条曲线

测试平台是 AMD EPYC 7763（Milan，Zen 3，64 核）、Ubuntu 22.04 LTS。Phoronix 测了四档配置，原文定义如下（[Phoronix](https://www.phoronix.com/review/amd-inception-benchmarks)，2023）：

| 档位 | 含义 | Linux 上的地位 |
|---|---|---|
| **off** | 不做 Inception 缓解；**其余所有 CPU 安全缓解保持默认** | 基线 |
| **safe RET（无新微码）** | 纯内核软件缓解 + 旧的 Family 19h 微码 | 微码未更新时的退路 |
| **safe RET（新微码）** | 新微码下的 safe RET 模式 | **默认档** |
| **IBPB** | 改用 IBPB 的备选方案 | 最保守 |

**口径必须先说清（这一点 Phoronix 原文已明确）**：off 档只关掉了 Inception 缓解，其余缓解仍在默认状态，所以四档之间的差值是**仅 SRSO 缓解的增量开销**，不是"全部缓解的总开销"。

MariaDB 11.0.1、4096 并发客户端下的四档吞吐（QPS）为 **590（off）/ 412（safe RET 无微码）/ 418（safe RET 默认档）/ 274（IBPB）**。据此：

- **默认档（safe RET）相对 off 是 −29%**，不是 −54%；
- **−54% 是 IBPB 最坏档**（590 → 274）。

同一轮测试中，其余负载的相对变化为：Linux 内核编译 +29%、DaCapo +33%、Gimp 图像旋转 +28%、OpenRadioss +27%、Spark +17%、7-Zip −13%；对照组是 Blender **+1.4%**、Firefox Speedometer **−1.2%**（后两个数字与前一组方向相反，即几乎无变化甚至略快）。

四档逐项原始结果见 [OpenBenchmarking 2308112-NE-EPYC7763124](https://openbenchmarking.org/result/2308112-NE-EPYC7763124)，该页的四个 result identifier 即为 `off` / `safe RET no microcode` / `safe RET` / `IBPB`，可逐档自查；**逐档数值以图表呈现，本文未逐图复核**，故只引用可核实的 −54% 与"默认档明显更低"这一定性结论。

**来源性质限定**：Tom's Hardware 那篇《AMD's Inception Fix Causes Up to 54% Performance Drop》的汇总表取的是 "worst patch performance"（最坏档），并且它是对同一轮 Phoronix 测试的二次转述——**这两篇不构成互相独立的复现**，只是同一份数据的两种呈现（[Tom's Hardware](https://www.tomshardware.com/news/amds-inception-fix-causes-up-to-54-performance-drop)，2023）。

### 论据二：IBPB 这条兜底路径，在最老的 Zen 上要付 93.1%–239.2%

Inception 论文（USENIX Security 2023，ETH Zürich COMSEC）的 Contributions 原话是：

> "Evaluation of the **ibpb** mitigation against INCEPTION on Zen 1(+) and Zen 2. This mitigation introduces between **93.1% and 239.2%** overhead on Zen 1(+) and Zen 2, depending on the specific microarchitecture."

注意这里的机制是 **IBPB-on-entry**（特权级提升时发一次 IBPB），用 UnixBench 测量。论文 Table 2 的完整数据（[INCEPTION 论文 PDF](https://comsec.ethz.ch/wp-content/files/inception_sec23.pdf)，2023）：

| 微架构 | 型号 | 单核开销 | 多核开销 | 单次 IBPB 周期（中位数） |
|---|---|---|---|---|
| Zen 1 | Ryzen 5 1600X | **239.2%**（关 SMT 234.3%） | 198.4%（关 SMT 216.9%） | 8,803 |
| Zen+ | Ryzen 5 2600X | 226.6%（关 SMT 205.0%） | 183.1%（关 SMT 204.0%） | 8,196 |
| Zen 2 | Ryzen 5 3600X | 130.1% | 95.2% | 1,306 |
| Zen 2 | EPYC 7252 | 128.6% | **93.1%** | 1,306 |
| Zen 3 | Ryzen 5 5600G | 35.05% | 29.35% | **738** |
| Zen 4 | Ryzen 7 7700X | 59.90% | 87.33% | 962 |

（表中 Zen 2 两行的单次 IBPB 周期同为 1,306，故六个型号对应五个不同的周期数值。）

区间的两个端点分别是：下界 93.1% = Zen 2 EPYC 7252 多核；上界 239.2% = Zen 1 单核。216.9% 只是 Zen 1 关 SMT 后的多核单格，**不是区间端点**。

**这里有个必须纠正的常见误读**：论文明确说，Zen 3 和 Zen 4 **不提供**"完整冲刷分支预测器"的硬件支持（`Zen 3 and Zen 4 do not provide hardware support for a full flush of the branch predictor, requiring mitigations at the microcode level`）。也就是说，"完全冲刷分支预测器"这个策略在当代 Zen 上**根本没有实测开销可取**——能拿到数字的是 IBPB-on-entry。论文同时判定 IBPB 在 Zen 3/4 上**不是**充分缓解。

**平台不同，别混着读。** 论文 §7 的端到端攻击是在**另一台机器**上测的：AMD Zen 4 Ryzen 7 7700X，microcode 0xa601201、16 GB RAM、Linux 5.19.0-28-generic、全部缓解开启，50 次各泄漏 1KB 随机数据——45/50 成功攻破 KASLR，中位耗时 168 秒；在这些成功案例中，泄漏速率为 **39 字节/秒**（论文报告的速率，为该实测条件下的报告值），准确率 93.5%。而在 8 核并行下定位 `/etc/shadow` 并读出 root 密码哈希，10 次中 6 次成功，**中位耗时 40 分钟**——这是**端到端耗时，含定位阶段与失败重试**，不要拿它与 39 B/s 直接相乘（同上，2023）。

### 论据三：一个反直觉的硬件事实——新旧 CPU 上，同一种缓解的贵贱会反转

把"缓解代价随微架构变化"讲得最干净的是 EuroSys 2022 那篇对 x86 缓解开销的系统性测量（[Everything You Always Wanted to Know About x86 Mitigations for Transient Execution Vulnerabilities But Might Have Been Afraid to Ask](http://www.abelay.me/data/tea_eurosys22.pdf)，2022）。它测了每条间接分支在开启不同缓解后的周期数（Table 5）：

| CPU | 裸间接分支（周期） | IBRS 增量 | 通用 retpoline 增量 | AMD retpoline 增量 |
|---|---|---|---|---|
| Broadwell | 16 | +32 | +28 | N/A |
| Skylake Client | 11 | +15 | +19 | N/A |
| Cascade Lake | 3 | **+0** | +49 | N/A |
| Ice Lake Client | 5 | **+0** | +21 | N/A |
| Ice Lake Server | 1 | **+1** | +50 | N/A |
| Zen | 30 | N/A | +25 | +28 |
| Zen 2 | 3 | +13 | +14 | **+0** |
| Zen 3 | 23 | +19 | +13 | +18 |

**第一件反直觉的事：IBRS 便宜是有条件的。** 论文的总结是 `IBRS adds tens of cycles of overhead to indirect branches except on processors with eIBRS support (Cascade Lake and the two Ice Lake CPUs) where it is inexpensive`（同上，2022）。看表就知道这句话的分量：Cascade Lake 与两代 Ice Lake 上 IBRS 增量是 **+0 / +0 / +1**，几乎免费；而 Broadwell 上是 **+32**、Skylake Client 上是 **+15**、Zen 3 上是 **+19**——**"IBRS 只要 +0~+1 周期"这个说法只在论文点名的这几款机型上成立**，在老机器上 IBRS 是几十周期的开销。硬件把域隔离做进硅里之后，写 MSR 才变成近乎免费的动作。

**第二件反直觉的事：retpoline 在 eIBRS 机型上反而成了更贵的那个。** 同一张表里，Ice Lake Server 上通用 retpoline 要 **+50 周期**，而 IBRS 只要 **+1**。2018 年 retpoline 是救星，因为那时 CPU 还没有 eIBRS；等到硬件自己会切预测域之后，那串"压栈—RET"的改写反而成了纯负担。

**第三件，也是最适合做教学点的一件**：AMD 定制版 retpoline 与通用版相比，**便宜和贵的方向在三代之间是相反的**——Zen 2 上定制版是 **+0 周期**（论文原文：`on the Zen 2 model we measure no overhead compared to a normal indirect branch`），比同代通用版的 +14 更便宜；而 Zen 上是 **+28**（通用版 +25）、Zen 3 上是 **+18**（通用版 +13），**反而比通用版更贵**（论文原文：`on the other AMD processors they are even slower than a generic retpoline`）。也就是说，**"厂商为自己 CPU 定制的缓解"不是普适最优，而且哪一代占优会随代际翻转**——定制不等于更优。

这三件事合起来说明：**"软件缓解"和"硬件缓解"的贵贱关系会随世代反转**。所以看到"某某缓解很贵"的结论时，必须先问一句：那是哪一代 CPU？

### 论据四：一条完整可核的手算样本——Google 在 LKML 上报的那组数字

这是本文手算框架的锚点，因为它把"每次事件代价"和"事件频率"两个因子都给出来了。

Anand K Mistry（Google）于 2021 年 4 月 29 日 18:44:08 +1000 投递到 LKML 的邮件《[RFC PATCH v2 0/2] x86/speculation: Add finer control for when to issue IBPB》（Message-ID: `20210429084410.783998-1-amistry@google.com`，[lore.kernel.org 归档](https://lore.kernel.org/linux-kselftest/20210429084410.783998-1-amistry@google.com/)）原文写道：

> "on the AMD A4-9120C and A6-9220C CPUs, a simple ping-pong using pipes between two processes runs ~10x slower when disabling IB speculation."

配套的实测输出：`us/iter: 7`（开启间接分支推测）→ `us/iter: 91`（关闭）（同前，2021）。**91 ÷ 7 ≈ 13 倍**，作者自己表述为"约 10 倍"，本文统一写作"约一个数量级（原文作 ~10×）"。

同一封邮件接着做了那步关键的换算：

> "an audio server... the audio server will preempt the CPU at a rate of 100 Hz. At 91 µs overhead per preemption... **that's 0.9% overhead** for one process doing preemption."

他同时给出真实场景校验：`"In real-world testing (on a A4-9120C), I've seen 9% of CPU used by IBPB when doing a 2-person video call."` 以及 Intel 侧的对照：i3-8130U 上 `us/iter: 4 → 9`（约 2 倍）。同一主题的早期讨论（v1 RFC，2021-01-20，[lkml.org 归档](https://lkml.org/lkml/2021/1/20/465)）里还有一组 Chrome IPC 数据：50,000 次 ping-pong，无 IBPB 5579.49 ms，有 IBPB 21396 ms（约 4 倍）。

**可回溯性说明**：lore.kernel.org 目前整站部署了 Anubis 反爬保护，直接抓取会返回 403/挑战页；上面引用的原文是通过搜索引擎索引的全文快照核对的，并已给出邮件标题、作者、投递日期与 Message-ID 供人工复核。

### 分析：把 −54% 拆开算一遍

**这是推导，不是实测。** 推导的每一步输入都来自上面的实测，但下面的结论本身没有人直接量过。

MariaDB 在 off 档是 590 QPS，IBPB 档是 274 QPS：

- 每查询平均占用时间：1/590 = **1.695 ms**；1/274 = **3.650 ms**；差 **1.955 ms**；
- 按 2 GHz 折算：1.955 ms ≈ **3.9 × 10⁶ 周期**；
- 若每查询的有效事件数 N 落在 **1 万 / 3 万 / 10 万**之间，则每事件的代价落在 **391 / 130 / 39 周期**。

两条独立校验支路：

1. EuroSys 2022 实测 Zen 3 上一次 RSB 填充（RSB stuffing）约 **94 周期**，落在上面 39–391 周期区间内；
2. Inception 论文实测 Zen 3 上一次 IBPB 为 **738 周期**，EuroSys 用另一套方法独立测得约 **800 周期**（两份测量方法不同，不宜直接比大小，但量级一致），则 3.9 × 10⁶ ÷ 800 ≈ **5,000 次 IBPB 事件/查询**——对一个 4096 并发连接的数据库查询来说，这个量级不荒谬。

**三条限定必须同时记住：**

- **(a)** 590 和 274 是**吞吐量**数字，且该测试是 4096 并发连接，所以"每查询多付 1.955 ms"严格说是**每查询平均多占用的 CPU 时间**，不是单查询延迟增量；
- **(b)** 2 GHz 是取整值，Turbo 与能效调节会让"时间 ↔ 周期"的换算系统性偏离，这里只取量级；
- **(c)** 校验单位统一到"**每次事件**"而非"每次内核进入"——RSB 重填、safe RET 序列都是 per-event 的，一次内核穿越内部可能包含多次事件。

对照组的 Blender 为什么只有 +1.4%？渲染主循环是长时间不进内核、不做间接调用的浮点密集循环，公式里的第二个因子（每秒事件数）接近 0，所以第一个因子再大，乘积也接近 0。

**这就是公式的意义**：看到"某某补丁让某某负载慢 X%"，先问的不是"X 有多大"，而是"这个负载每秒做多少次这类微操作"。

### KPTI：另一笔账，打在地址转换上

（本节与本系列《TLB 与地址转换》篇交叉引用，那里讲页表与 TLB 的工作机制，这里只算缓解的账。）

Meltdown（CVE-2017-5754）的缓解是页表隔离（KPTI/PTI）：用户态与内核态使用不同的页表根，跨界时切换。代价就落在 CR3 写这个动作上。

EuroSys 2022 的 Table 3 直接量了这三个数（[EuroSys'22](http://www.abelay.me/data/tea_eurosys22.pdf)，2022）：

| CPU | syscall | sysret | swap cr3 |
|---|---|---|---|
| Broadwell | 49 | 40 | 206 |
| Skylake Client | 42 | 42 | 191 |

论文 §5.1 的原话是，换页表的周期数 **"when entering and again on leaving the kernel far exceeds the time for the actual syscall or sysret instruction"**——**每次跨界是两次 CR3 写**（进入一次、退出一次），不是一次。因此：

- Skylake Client：(42 + 2 × 191) / 42 ≈ **10.1 倍**
- Broadwell：(49 + 2 × 206) / 49 ≈ **9.4 倍**

**这两个数字和"端到端降幅"是不同层级，不要混用**：上面算的是进入/退出动作的**直接**成本（且是无 PCID 的极端情形），而论文自己在 LEBench 上端到端测得的结论是 **PTI 单独造成约 10% 开销**。差在哪？

差在 PCID（Intel）/ ASID（ARM）。Broadwell 与 Skylake Client 都支持 PCID，它给 TLB 表项打上进程标识符，使得切换页表根时不必全量冲刷 TLB。论文的表述是：PCID `"allow many TLB flushes to be avoided, and makes TLB impacts marginal compared to the direct cost of switching the root page table pointer"`——也就是说，PCID 把"TLB 全刷后的冷启动 miss"这一大块吃掉了，剩下的主要就是 CR3 写本身的开销（TLB 侧的机制细节见本站《TLB 与地址转换》篇）。

**来源降级透明说明**：初稿曾引用 Wikipedia 汇总的一组数字（多数负载约 5%、部分场景最高 30%、PostgreSQL 只读在 Skylake 上 7–17%、无 PCID 时 16–23%）。核查时尝试回溯到 LWN / Phoronix 的一手报道未成功（Brendan Gregg 当年被引用的 KPTI 回归分析博客已 404）；且审稿人已核实内核官方 PTI 文档本身并不含这些百分比。因此这组数字**整体弃用**，本章不引用。

### 小结：给你一台自测路径

读到这里，你应该已经能自己判断一台机器在付多少税。三条诊断命令：

```bash
# 1. 这台机器的内核认为自己开了哪些缓解
grep -r . /sys/devices/system/cpu/vulnerabilities/

# 2. 量化：同一负载前后的硬件事件差
perf stat -e cycles,instructions,branch-misses,dtlb_load_misses.miss_causes_a_walk \
    -- <your-workload>

# 3. 对照实验：关掉全部缓解再跑一遍，差值就是这台机器上"全部缓解"的总价
#    在内核启动参数里加 mitigations=off 后重启
```

**第 3 条是诊断手段，不是生产建议。** 它测出的是"如果你把所有缓解都关掉能拿回多少"，而你要付多少税取决于你的威胁模型（是否多租户、是否运行不可信代码），不是取决于这个数字。

**关于 Zen 5 的一句限定**：在 **SRSO / RSB 重填这一条**上，Zen 5 已经没有可捞的软件收益——它引入的 ERAPS 把 RSB 刷新挂在"本来就要做的 TLB 刷新"上，因此不需要额外的显式 RET stuffing（机制细节见第二章）。**但不要把这句话推广成"Zen 5 零缓解开销"**：Zen 5 在 Spectre v2、BHI、ITS 等缓解上依然有实测代价（第二章 ISA barrier 表给出了逐项周期数），ERAPS 是"搭车"而不是"免费"——它只消除了那一条特定的软件动作，不是取消了缓解本身。

---

## 二、硬件全景：推测执行在哪些部件上留下痕迹，缓解又打在哪一级

第一章讲的是"代价 = 硬件常数 × 事件频率"里的第二个因子。这一章讲第一个因子：**缓解到底打在 CPU 的哪个部件上**。

先立一条规矩，本章全部适用：**CPU 厂商的公开文档只讲"什么时候触发"和"大概多少代价"，从来不说明某个缓解打在取指 / 译码 / 发射 / 执行 / 退休的哪一级。** 所以下面每张表里"打在哪一级"的判断，全部是**教学推导（instructional inference）**：依据是该缓解的触发时机与官方对其机制的描述反推得来，**不是厂商口径**。凡依据不足的，我直接标"依据不足，不确定"，不做猜测。

按部件横向展开，每个部件按「部件 → 攻击者怎么训练 → 泄露原语 → 该级可插入的防御 → 代价数字」五列讲。

### 2.1 PHT / 方向预测器

- **部件**：Pattern History Table，记录单条分支"跳/不跳"的历史（本站《分支预测完全指南》讲过它的索引方式）。
- **怎么训练**：在同一进程（或同一地址空间）内反复以攻击者选定的方向执行同一条条件分支，把 PHT 条目训练成攻击者想要的状态。
- **泄露原语**：Spectre v1 / Bounds Check Bypass（CVE-2017-5753）。受害代码里一条边界检查后的 load 被推测执行，越界数据进入缓存，随后用 cache 侧信道读出。
- **该级防御**：`lfence`（阻断后续指令的推测发射）、Speculative Load Hardening（在依赖链上插入掩码，使越界地址变成合法地址）、以及在源码层面手动插入依赖链。
- **代价**：`lfence` 的代价由 EuroSys 2022 的 Table 8 给出，量级与其余 barrier 相当，新 CPU 上更快，且 AMD 实现比 Intel 做更多工作（**定性结论**，论文未给出可逐项引用的统一周期数）。Speculative Load Hardening 的开销随插入密度变化，LLVM 官方未给出统一数字。

### 2.2 BTB / 间接分支预测器

- **部件**：Branch Target Buffer，预测间接跳转/调用的目标地址。
- **怎么训练**：攻击者在**自己可控的上下文**（同特权级的另一个地址、另一个进程、甚至 SMT 兄弟线程）里执行目标分支，把 BTB 条目指向攻击者选中的 gadget。
- **泄露原语**：Spectre v2 / BTI（CVE-2017-5715）。
- **该级防御**：这是防御最密集的一级——

| 防御 | 机制 | 代价 |
|---|---|---|
| **retpoline（通用）** | 编译期把间接跳转改写成"压栈目标 → RET"序列，让 BTB 不再决定目标 | Broadwell **+28** / SKL-C **+19** / CLX **+49** / ICL-C **+21** / ICL-S **+50** / Zen **+25** / Zen 2 **+14** / Zen 3 **+13** 周期（EuroSys'22 Table 5） |
| **retpoline（AMD 变体）** | 同上，改用 AMD 推荐的序列 | **Zen 2 +0**（与裸间接分支无差别）/ Zen **+28** / Zen 3 **+18** 周期；Zen 2 上比通用版便宜，另两代**比通用版更贵**（同上） |
| **IBRS** | 写 IA32_SPEC_CTRL bit0，隔离低特权预测对高特权的影响 | 论文点名的几款机型（CLX / ICL-C / ICL-S）上 **+0 / +0 / +1**；其余机型 Broadwell **+32** / SKL-C **+15** / Zen 2 **+13** / Zen 3 **+19**（同上） |
| **eIBRS** | 硬件在特权切换时自动切换预测域，免去 MSR 写 | 与 IBRS 在对应机型上同（**+0~+1**） |
| **AutoIBRS（AMD）** | 硬件在 CPL 切换时自动置/清 IBRS | 无公开周期数（见文末缺口清单） |
| **IBPB** | 写 IA32_PRED_CMD，使此前训练的间接预测失效 | 见 **2.15 总表**，跨代差一个数量级 |
| **BHI_CTRL（BHI_DIS_S / IPRED_DIS_U,S / RRSBA_DIS_U,S）** | MSR 位控，分别关掉 BHI 的跨特权/同特权路径与返回栈备用条目 | 无公开性能数字（见缺口清单） |
| **IPRED_CTRL** | 针对 **ITS（Indirect Target Selection，CVE-2024-28956）** 的新控制位 | 无公开性能数字（见缺口清单） |
| **IBHF 指令** | 编码 `F3 48 0F 1E F8`，阻止分支历史前向传递 | 无公开性能数字（见缺口清单）；**出处即 Intel SA-00598**，且 TONTOU 论文 §8 把它列为 Arrow Lake 上 TONTOU 的候选缓解之一 |

**IBHF 值得单独说一句**，它是"缓解如何向前兼容"的绝佳教学点：这条编码在不支持它的老 CPU 上就是一条 **NOP**（`endbr64` 同族的保留编码空间）。于是同一份二进制可以在新老 CPU 上都跑，老 CPU 上多花一条 NOP（约零代价但不安全），新 CPU 上才真正生效。**代价是：你无法从二进制判断它有没有生效，只能从 CPU 型号判断。**

### 2.3 BHB / 分支历史缓冲

- **部件**：Branch History Buffer，记录最近若干条分支的全局历史，用于与 BTB 联合索引。
- **怎么训练**：攻击者构造与受害者即将执行的分支序列"历史相同"的代码，从而命中同一索引（BHI，CVE-2024-2201 NativeBHI；CVE-2022-0001/-0002 intra-mode BTI）。
- **泄露原语**：Spectre-BHB / BHI。
- **该级防御**：Arm 的做法最能说明"同一类硬件，不同核的实现不同"——Arm 为每个核公布了 BHB 的 **K 值**（需要软件填充的历史位数）以及硬件是否已自带清零（[Arm Security Center: Speculative Processor Security Guidance](https://support.arm.com/documentation/110280/3-0/?lang=en)，2024）：

| 核 | K 值 | 硬件清零 |
|---|---|---|
| Cortex-A76 / A77 / A78 | 24 / 32 | 需软件介入 |
| Cortex-A710 – A725 | 32 / 38 | 部分代际硬件清零 |
| Cortex-X3 / X4 / X925、Neoverse V2 / V3 | **132** | X3 需 r1p1、V2 需 r0p1 才带硬件清零 |

注意从更早核的个位数到 X925 的 132，是**同一厂商、同一 ISA、同一类部件**上的巨大差异；而且 X3 必须到 r1p1 revision 才带硬件清零——**同一个型号的早期步进和后期步进，安全属性可以不一样**。

### 2.4 RSB / 返回栈缓冲

- **部件**：Return Stack Buffer，专门预测 RET 的目标。
- **怎么训练**：攻击者制造 CALL/RET 不配对，让受害者的 RSB 下溢或残留攻击者条目（SpectreRSB）；或利用 RET 预测在 SMT/特权切换后仍残留（Retbleed，CVE-2022-29900 / -29901）。
- **泄露原语**：SRSO / Inception（CVE-2023-20569）。Inception 的做法是构造嵌套的 PHANTOM CALL，递归污染 RSB——论文明确这是**在所有现存 AMD Zen 微架构上**都能操纵 RSB；在 Intel 上 RSB 的瞬态训练未成功，所以 **Inception 是 AMD 专属攻击**，不是跨厂商通用的。
- **该级防御**：RSB stuffing（在内核入口用一串 CALL/RET 把 RSB 填满）。代价（EuroSys'22 Table 7）：**Broadwell 130 / Skylake Client 130 / Cascade Lake 120 / Ice Lake Client 40 / Ice Lake Server 69；Zen 114 / Zen 2 68 / Zen 3 94 周期**。
- **Zen 5 的 ERAPS**：Zen 5 让 **TLB 刷新连带刷新 RSB**，于是显式的 RET stuffing 序列不再需要。这是"把缓解挂在已经要付钱的操作上"的教科书案例——TLB 刷新本来就要做，RSB 刷新搭它的车，边际代价为零。**但注意"边际为零"不等于"缓解免费"**：TLB 刷新本身的代价并没有消失，只是不再为 RSB 单独付一次。

**Inception 绕过的是哪些缓解**：论文点名的是 **AMD Zen 4 的 AutoIBRS** 与 Zen 2 上的 chicken bit，**不是泛指 Intel 的 IBRS/eIBRS**。请务必收窄，不要写成"绕过了 IBRS"。

### 2.5 store buffer / Line Fill Buffer / 存储转发

- **怎么训练**：先执行一次 store，再在 store 尚未被确认可转发时执行 load。
- **泄露原语**：Spectre v4 / SSB（CVE-2018-3639）、L1TF（CVE-2018-3646）、MDS 家族（RIDL / ZombieLoad / Fallout，CVE-2018-12130 / -12126 / -12127）、TAA（CVE-2019-11135）、MMIO stale data。
- **该级防御与代价**：SSBD（Speculative Store Bypass Disable），Intel 官方口径 **2–8%**（SYSmark 2014 SE 总体 4%，SPECint_rate_base2006 n-copy 2%、1-copy 8%）。
- **一个重要教学点**：**SSBD 默认是关闭的**。厂商评估后认为性价比不划算，选择默认不开，交给安全敏感场景按需启用（prctl / seccomp）。这说明"缓解是否默认开启"从来不只是技术问题。
- **L1D 冲刷的细节硬要求**：MDS 的微码把 `VERW` 扩展为清缓冲指令，**必须是内存操作数变体 `verw m16`，寄存器变体不保证冲刷**（[LKML 讨论](https://lkml.iu.edu/1905.2/00800.html)，2019）。

### 2.6 调度器"错误完成"

- **部件**：乱序调度器。
- **泄露原语**：TSA-SQ / TSA-L1（CVE-2024-36350 / -36357），利用调度器把本不该完成的微操作"错误完成"送出去。
- **该级防御**：AMD 官方 guidance 推荐使用 `VERW` 清空缓冲。
- **代价**：**AMD 官方未给出性能百分比**。媒体二手报道的 2–6% 只能作为背景，不能当作关键论据。

### 2.7 向量寄存器文件

- **怎么训练**：利用 AVX gather 指令在推测执行中把向量寄存器里的陈旧数据带出去（GDS / Downfall，CVE-2022-40982）；E-core / Atom 上是 RFDS（CVE-2023-28746）。
- **该级防御**：微码让 gather 变成串行化操作。
- **代价**：Intel 预告最高 50%；Phoronix 实测 Xeon Platinum 8380 上 OpenVKL −6%、OSPRay 2.12 最高 −34%、AI 负载最高 −17%；Xeon Gold 6226R OSPRay 最高 −33%；i7-1165G7 −11% 到 −39%。Red Hat 的口径则是"真实向量应用低个位数百分比"，并指出 Skylake 上 CLWB 的性能损失是**永久的**（无法通过设置关闭）。

### 2.8 FP 除法器

- **泄露原语**：FP-DSS（CVE-2025-54505），浮点除法单元的状态在推测路径上留下痕迹。
- **防御**：MSR chicken bit。
- **代价**：无公开性能数字（见缺口清单）。

### 2.9 寄存器清零 bug —— Zenbleed

这是一类**特殊的"攻击"**：它不是推测执行的副产物，而是一个硅 bug。Zen 2 上特定序列会让向量寄存器的清零失效，导致上一条指令的数据残留（CVE-2023-20593）。

- **防御**：chicken bit `wrmsr 0xc0011029 |= 1<<9`。
- **代价**：**这个 bit 会关掉 Zen 2 的 FP move-elimination**。也就是说，修一个安全 bug 的代价被摊到了整条 ISA 的浮点性能上——这是"一个硅 bug 如何被摊到 ISA 性能上"的典型例子。

### 2.10 Apple 独有：数据依赖预测器

Apple Silicon 上有两类其他厂商没有的预测器：

- **SLAP**（LAP，Load Address Predictor，M2 / A15 起）与 **FLOP**（LVP，Load Value Predictor，M3 / A17 起）。
- **泄露原语**：可从 Safari / Chrome 里读出用户的邮件内容、位置历史、信用卡信息。
- **代价**：Apple 未公开缓解的性能代价。

这是全文唯一一类"因为部件是独家的，所以攻击面也是独家的"案例。

### 2.11 DVFS / 频率侧信道

- **部件**：时钟与电源管理域，不是流水线。
- **泄露原语**：Hertzbleed（CVE-2022-24436 / -23823 / -35888，含 Ampere）。同一段代码的数据依赖功耗差会改变睿频，跑得慢/快本身就是信号。
- **防御**：**没有微码修复，只能改密码库**（改成常数时间且常数功耗的实现）。
- **代价**：CIRCL 解封装 +5%、PQCrypto-SIDH +11%。

**这是全文唯一一类"CPU 厂商救不了你"的攻击**——它打的不是 CPU 的微架构状态，是物理定律。

### 2.12 地址标记 / 地址转换

- **泄露原语**：SLAM（利用 Intel LAM / ARM UAI / TBI 的地址标记位）、TagBleed。
- **交叉引用**：地址转换部分（页表、TLB、PCID/ASID）详见本站《TLB 与地址转换》篇，本章不重复展开。

### 2.13 同步原语与虚拟化边界

- **GhostRace**（CVE-2024-2193）：把竞争条件放到推测路径上，让"本来偶尔发生"的 race 变成"每次都能观察到"。
- **VMScape**（CVE-2025-40300）：guest 可以训练 host 的 BTB。防御是 **IBPB-before-exit-to-userspace**。代价：QEMU 模拟设备场景约 **10%**，Zen 4 上约 **1%**。

### 2.14 缓解自身的时序窗口 —— 最新的一类

- **部件**：不是某个部件，而是**缓解动作生效到受害者使用预测器之间那段时间**。
- **攻击**：TONTOU（Time-of-Neutralization to Time-of-Use）。攻击者用高精度定时器（无特权即可创建 `timerfd`）触发中断，让中断落在"预测器已被净化"与"受害者分支使用该预测器"之间的窗口里，用中断处理函数重新投毒 RSB/BHB；配合 Inception 的 PHANTOM CALL 可以稳定填充 RSB。
- **论文已发表**：Daniël Trujillo & Mengjia Yan（MIT CSAIL），Black Hat USA 2026 与 USENIX Security 2026 同时报告，[论文 PDF 已公开](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf)。

实测数字按阶段并列，**不可跨阶段合并**（[TONTOU 论文](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf)，2026；平台为 AMD Zen 2、Linux 6.14、8 核并行）：

| 阶段 | 数字 | 说明 |
|---|---|---|
| 攻破 KASLR | 10/10 成功，**中位 548 秒（约 9 分钟）** | 论文 §6.3 |
| 完整端到端 | **约 18 分钟/次**，10 次中 5 次定位到 `/etc/shadow` | 含定位与失败重试 |
| 泄漏速率 | **5.47 字节/秒**，平均准确率 **91.97%** | 论文摘要与 §6.3 |

**三家厂商三种立场**（均据论文 Responsible disclosure 一节）：**AMD** 发布 [AMD-SB-7061《Safe RET Interrupt Vulnerability》](https://www.amd.com/en/resources/product-security/bulletin/amd-sb-7061.html)（2026-08-06），列出 Zen 1–Zen 4 受影响，并表示该问题"appears to be associated with the Linux implementation of the Safe RET mitigation"——即把定位放在 Linux 的 Safe RET 实现上，而非硬件；**Intel** 以漏洞赏金形式给予奖励，但 "does not consider mitigation to be required"，理由是实际可利用性 "depends on many factors"；**Arm** 于 2026-04-21 被告知后表示，论文描述的 INTERRUPT INJECTION 属于 "passive leakage"，Arm "does not actively protect against"。

**还有一个比"谁该修"更值得记住的细节：缓解本身可能适得其反。** 论文 §8 讨论过一个反直觉的方案——在 TONTOU 窗口内加刷一次 BHB，本意是重新中和预测器状态，但作者判断这 "will likely simply make the misprediction **more predictable**"（同上，2026）：**把随机性变差、把确定性变强，对攻击者反而更有利**。这是全文最能说明"缓解不是越多越好"的一处证据——**缓解动作本身会改变侧信道的时间特性**，加刷一次不一定更安全。

**一个跨章的呼应**：这条 TONTOU 论文在 Related work 里把 Inception 与 Training Solo 重新归类为 **TONTOU 的特例**——它们的投毒动作同样落在"净化完成后"的窗口里。也就是说，第二章程文成列出的那串部件（RSB/BHB/BTB），到 2026 年被证明共享同一个更高层的失效模式：**不是某个部件没洗干净，而是洗完之后到你用它之间那段路没设防**。这一点会在第三章的小结里再收一次。

### 2.15 ISA 级 barrier 横向表

下表是全章的收口。每行标注：作用的硬件状态、**打的流水级（教学推导，含依据）**、可引用的代价、触发时机。

> **读表前的一条限定**：下表中的周期数是**单条 barrier 指令/单次 MSR 操作的执行开销**，不等于某个缓解策略的端到端开销。例如"Zen 3 上 IBPB 800 周期"是执行一次 IBPB 的代价，而第一章的 −54% 是"每次进入内核都发一次 IBPB"这一策略的端到端结果，两者不可互换。

| 缓解 | 作用的硬件状态 | 打的流水级（**教学推导**，非厂商口径） | 可引用的代价 | 触发时机 |
|---|---|---|---|---|
| **retpoline** | 间接分支目标改由栈/RSB 决定 | 译码/前端（依据：它是编译期指令序列改写，作用在取指之后、间接分支预测生效之前） | EuroSys'22 Table 5：见 2.2 表（+13~+50 周期，随机型） | 每次间接调用/跳转，编译期静态插入 |
| **IBRS** | 预测器状态按特权级打标签隔离 | 前端 BPU（依据：官方机制描述为"限制低特权历史影响高特权后续预测"，属预测器读路径） | 见 2.2 表（eIBRS 机型 +0~+1；其余 +13~+32） | kernel entry，写 IA32_SPEC_CTRL bit0 |
| **eIBRS** | 同上，但硬件自动切域 | 前端 BPU（依据同上） | 同上 | 硬件自动，免 MSR 写 |
| **AutoIBRS（AMD）** | 同上，CPL 切换时自动置/清 | 前端 BPU（依据同上） | **未找到可靠来源**（见缺口清单） | 硬件自动 |
| **IBPB** | 使此前所有间接分支训练失效 | 前端 BPU（依据：机制为使既有预测条目失效，作用域限于 BPU 状态） | Broadwell **5600** → SKL-C **4500** → CLX **340** → ICL-C **2500** → ICL-S **840**；AMD Zen **7400** → Zen 2 **1100** → Zen 3 **800**（EuroSys'22 Table 6，2022）。Zen 3 的 800 与 Inception 论文用 APREF 计数器独立测得的 **738 周期**（Zen 3 Ryzen 5 5600G，2023）量级一致（两篇论文测量方法不同，不宜直接比大小）。另：Linus Torvalds 2018 年在 LKML 上的经验口径为"约 4000 周期"——**这是 2018 年的数字，用于对照同一件事在不同年代的口径差异，不与上表同期** | 上下文切换、VMEXIT、返回用户态 |
| **STIBP** | 禁止同核 SMT 兄弟线程共享间接预测器 | 前端 BPU（依据：机制为切断线程间预测器共享） | **无统一周期数**（见缺口清单） | 逐线程，随 TIF_SPEC_IB 置位 |
| **SSBD** | 禁止 store-to-load 的推测转发 | 执行/存储转发（依据：作用在数据推测路径而非控制流推测路径） | Intel 官方 **2–8%**（SYSmark 2014 SE 总体 4%；SPECint_rate_base2006 n-copy 2%、1-copy 8%）。**默认关闭** | 按需（prctl / seccomp） |
| **LFENCE** | 阻断后续指令的推测发射 | 发射/执行（依据：ISA 语义为顺序化，直到前序完成） | EuroSys'22 Table 8：量级与其余 barrier 相当，新 CPU 更快，AMD 上比 Intel 做更多工作（**定性结论**） | 显式插入 |
| **VERW (m16)** | 清空 L1D / LFB / store buffer 等微架构缓冲 | 执行（依据：指令级动作）+ 副作用落在存储层次；**必须内存操作数变体 `verw m16`** | EuroSys'22 Table 4：Broadwell **610** / SKL-C **518** / CLX **458**（约 500 周期量级） | kernel→user 返回、上下文切换、C-state 唤醒 |
| **Zen 5 ERAPS** | TLB 刷新时连带刷新 RSB | **不适用（非流水级机制）**——它挂在 MMU/TLB 已有的刷新动作上，不是流水线动作 | 无独立周期数；边际代价为零（搭车） | TLB 刷新时 |
| **IBHF** | 阻止分支历史前向传递 | 前端 BPU（依据：作用于 BHB 更新/前向传播路径） | **未找到可靠来源**（见缺口清单） | 间接分支前显式插入 |
| **KPTI + PCID** | 分离用户/内核页表根；PCID 给 TLB 表项打进程标签 | **不适用（非流水级机制）**——作用在 MMU / TLB / 地址转换单元，不在指令流水线内 | 换 CR3 **191–206 周期** vs syscall 本身 **42–49 周期**（EuroSys'22 Table 3）；LEBench 端到端 **约 10%** | syscall / 中断 / kernel entry-exit |
| **Zenbleed chicken bit**（`wrmsr 0xc0011029 |= 1<<9`） | 关闭 Zen 2 的 FP move-elimination | **不适用（非流水级机制）**——是配置寄存器写入，改变此后所有 FP move 的消除行为，不是一次性流水线动作 | 无官方百分比（见缺口清单） | 启动时一次性设置 |
| **FP-DSS MSR**（CVE-2025-54505） | 配置浮点除法器行为 | **不适用（非流水级机制）**——配置寄存器 | 无公开数字（见缺口清单） | 启动时/按需设置 |

另：2026 年的 TONTOU 论文在讨论"关掉 safe RET、改用 IBPB 做入口中和"这条退路时，也直接引用 Inception 论文称其 `comes at a hefty performance penalty`（[TONTOU 论文](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf) §8，2026）——**一份 2026 年的攻击论文，仍然在引用 2023 年的开销数字来劝退 IBPB 兜底**，这本身就是"I BPB 兜底很贵"这条结论的跨时间佐证。

**这张表最重要的一条结论**：看 IBPB 那一行。同一条指令、同样的 ISA 语义，Broadwell 上 **5600 周期**，Cascade Lake 上 **340 周期**——**16 倍**；AMD 侧 Zen 的 **7400** 到 Zen 3 的 **800**——**9 倍**。所以"IBPB 慢"这句话没有意义；有意义的是"IBPB 在你的 CPU 上有多少周期"。

**关于 IBPB 到底做了什么，还有一个值得知道的细节。** 按 Intel 文档的字面说法，IBPB 是让此前的间接分支训练"失效"。但 EuroSys'22 的作者在实测中发现一个不一致：执行 IBPB 之后，性能计数器把随后的间接分支报为 **mispredict**。如果 BTB 只是被"清空"，一次冷启动的 miss 不该表现为这个模式，于是作者提出了一个推测——

> `We speculate that this behavior is caused by the IBPB setting all entries in the branch target buffer to point to a specific harmless gadget rather than simply clearing them.`
> （[EuroSys 2022](http://www.abelay.me/data/tea_eurosys22.pdf)，2022）

**这是论文作者的推测，不是厂商文档口径，也不是被证实的机制。** 它之所以值得写出来，是因为它正好演示了本站一直在讲的一件事：**公开文档告诉你"是什么效果"，实测数据有时暗示的是另一回事**。对写内核代码的人来说这无关紧要（两种实现给出的安全保证相同），但对想理解硬件的人来说，这是一个提醒——不要把文档里的抽象描述当成电路的实际行为。

### 数据缺口清单（供最终「待完善事项」直接引用）

| 项目 | 已知什么 | 未知什么 |
|---|---|---|
| **AutoIBRS / IBHF / BHI_DIS_S / IPRED_DIS_* / RRSBA_DIS_* 的性能代价** | 存在性、编码（IBHF = `F3 48 0F 1E F8`）、触发时机均有官方文档；IBHF 出自 Intel SA-00598，现又被 TONTOU 论文列为候选缓解 | **无任何公开性能数字**（周期数或百分比都没有）。厂商文档只讲机制，不报价 |
| **STIBP 的统一周期数** | 机制明确（切断 SMT 兄弟线程预测器共享），内核可开关 | 无跨代统一的周期数；不同 CPU 差异极大，无法给单一数字 |
| **AMD TSA（CVE-2024-36350 / -36357）官方性能百分比** | AMD 官方 guidance 推荐用 `VERW` 缓解，机制明确 | **官方未给任何性能百分比**；媒体的 2–6% 是二手，本章仅作背景 |
| **lfence 的精确周期数** | EuroSys'22 Table 8 有测量，方向性结论明确（与其余 barrier 同量级、新 CPU 更快、AMD 做更多工作） | 论文未给出可逐项引用的统一周期数，本章按要求降级为定性结论 |

---
## 三、演进史：2018→2026 被逐个打破的五个假设

**论点**：这段历史不是一份"CVE 清单"，而是五个工程假设被逐个推翻的过程。每一次修补都在**新的假设**上重建防线，而新假设的保质期越来越短——这决定了今天我们为什么会为一个补丁付出**最高 54%** 的代价。下文假设二会说明：**这个 54% 来自可选的最重档（IBPB），不是 AMD 的默认档**，而默认档（safe RET）的开销明显更低。

### 假设一："推测执行的副作用看不见"（2018 之前 → 被打破）

推测执行长期被当作"架构上不可见"的优化：猜错了就回滚，程序看不到任何痕迹。2018 年 1 月的 Spectre（CVE-2017-5753/5715）与 Meltdown（CVE-2017-5754）证明，回滚恢复的只是架构状态，cache、TLB、分支预测器里留下的痕迹恢复不了。

补丁是 retpoline（把间接跳转改写成返回序列）＋ KPTI（用户/内核页表分离）。代价有一手数字：KPTI 的 Linux 实现者 Dave Hansen 在 2017 年 11 月的 [LKML 投稿](https://lkml.kernel.org/lkml/20171110193058.BECA7D88@viggo.jf.intel.com/) 中给出 lseek 微基准：无 KPTI 5.2 M/s、开 PCID 3.0 M/s、关 PCID 2.2 M/s；并写道"多数负载是单位数回归，5% 是个合适的整数，最差是在一个大量 syscall 与上下文切换的 loopback 网络测试上约 30%"——同时他明确不接受 KAISER 论文所称的 0.28%（[LWN 2018 综述](https://prod.lwn.net/Articles/752621)）。

**留下的新假设**：RET 一定走 RSB，不会退回 BTB。这正是 retpoline 的立足点。

### 假设二："RET 走 RSB，不走 BTB"（retpoline 的基石 → 被打破）

Retbleed（2022，CVE-2022-29900/29901）先撕开一角：AMD Zen 1/Zen 2 上 ret 会与分支目标发生碰撞，Intel Skylake 系在无 eIBRS 时 RSB underflow 会退回备用预测器（[Ubuntu 安全知识库](https://wiki.ubuntu.com/SecurityTeam/KnowledgeBase/Retbleed)、[Retbleed, USENIX Security 2022](https://www.usenix.org/conference/usenixsecurity22/presentation/wikner)）。

2023 年的 Inception/SRSO（CVE-2023-20569）把它彻底打穿，但**"绕过"的边界必须说准**。论文原文的机制是：利用**瞬态执行内训练（Training in Transient Execution, TTE）** 诱发出所谓的 PHANTOM 分支，其中 **PHANTOM CALL** 可以在不执行目标的前提下向 RSB 压入任意返回地址，"绕过 Zen 2 的 chicken bit 与 Zen 4 崭新的 AutoIBRS 特性"（[Inception 论文原文](https://comsec.ethz.ch/wp-content/files/inception_sec23.pdf)，USENIX Security 2023）。但论文对 Zen 3/Zen 4 的措辞是**有条件的**——观察结论 (O4) 原文为 "PHANTOM CALL works on Zen 3 and Zen 4 as well **under certain circumstances**, bypassing AutoIBRS"，作者并进一步假设 AutoIBRS 只阻止 PHANTOM JMP **目标处**的瞬态执行，而不阻止对 BTB/RSB 的查询与操纵。**因此不能外推为"开了 IBRS 就必被破"；Inception 是 AMD 专属攻击，Intel 上的 RSB 瞬态训练未成功。**

更关键的是边界：**IBPB 仍然有效，但并不充分**。论文把 IBPB-on-entry 作为 Zen 1(+)/Zen 2 上的缓解方案来评估，同时明确说 "ibpb 对 Zen 3 和 Zen 4 上的 INCEPTION 不是充分缓解"——这正是 Zen 3/4 必须另走微码级 safe RET 的原因。攻击前提也应一并说明：需要本地代码执行与可用的 disclosure gadget。

代价分两笔账，不能混：

- **第一笔（Zen 1/Zen 2，IBPB-on-entry）**：论文用 UnixBench 合成基准实测，Zen 1（Ryzen 5 1600X）单核 **239.2%**、多核 **216.9%**（关 SMT），Zen 2（EPYC 7252）单核 **128.6%**、多核 **93.1%**，合计区间 **93.1%–239.2%**。⚠️ 三点限定：① 这是 UnixBench **合成基准**；② 是论文采用的最坏缓解配置（IBPB-on-entry），不代表默认配置下真实负载开销；③ **不应把 IBPB-on-entry 等同于"完整冲刷分支预测器"**——论文指出彻底缓解本需要完整的分支预测器冲刷，但 **Zen 3/4 硬件不支持**，故 IBPB-on-entry 只是论文在 Zen 1(+)/Zen 2 上实际评估的配置（Inception 论文，2023）。
- **第二笔（Zen 3）**：这是另一笔账——Phoronix 在 EPYC 7763 上按四档实测（`off` / `safe RET` 旧微码 / `safe RET` 默认 / `IBPB`）：最重的 **IBPB 档** MariaDB 4096 客户端从 590 跌到 274（**−54%**）；**默认 `safe RET` 档**是 590→418（约 **−29%**）；中间档（`safe RET` 但微码未更新）为 412（[Phoronix 2023](https://www.phoronix.com/review/amd-inception-benchmarks)、[Tom's Hardware 2023](https://www.tomshardware.com/news/amds-inception-fix-causes-up-to-54-performance-drop)，其表列头即为 "Worst patch performance"）。两点必须说明：① 这是**仅 SRSO 缓解的增量开销**——`off` 档其余缓解仍保持默认，不是"关掉全部缓解"的基线；② **−54% 那一档并非 AMD 的默认配置，也不被推荐**：Phoronix 原文写明 'The "safe RET" mode is the default mode of operation with AMD Zen processors'，IBPB 是 "the alternative IBPB-based mitigation approach"；而 Inception 论文进一步发现 Zen 3/4 上 IBPB 不再清洗所有类型的分支，用直接分支注入即可绕过，原文为 "AMD does not recommended IBPB-on-entry as a mitigation against INCEPTION"（[Inception 论文，2023](https://comsec.ethz.ch/wp-content/files/inception_sec23.pdf)）。换言之，**最贵的那一档同时也是"并不充分"的那一档**。同表的 DaCapo +33%、7zip −13% 同属**最坏档（IBPB）**数值，非默认档。四档逐项原始结果见 [OpenBenchmarking 2308112-NE-EPYC7763124](https://openbenchmarking.org/result/2308112-NE-EPYC7763124)（该页可确认四档齐全；逐档数值以图表呈现，本文未逐图复核，故只引用可核实的 −54% 与"默认档更低"这一定性结论）。

端到端利用则在**另一台机器**上测得：**打满全部缓解的 AMD Zen 4**（Ryzen 7 7700X）上，以 **39 字节/秒**的速率泄漏任意内核内存——这是**泄漏通道的速率**，与上面第一笔账的 Zen 1/Zen 2 开销数字**分属不同平台，不可并列**；其中**定位并读出 /etc/shadow 的端到端耗时中位数为 40 分钟**，10 次尝试中 6 次成功（Inception 论文，2023）。攻击者前提为本地代码执行 + 可用的 disclosure gadget。

**留下的新假设**：把预测器状态按特权级在硬件里隔离（eIBRS / AutoIBRS / CSV2）就够了。

### 假设三："硬件按特权级隔离就安全了"（→ 被打穿）

BHI（CVE-2022-0001/-0002）与 NativeBHI（CVE-2024-2201）说明同一特权级内也能投毒；[Training Solo](https://www.vusec.net/projects/training-solo/)（VUSec，IEEE S&P 2025）进一步提出"自我训练"——攻击者完全在受害者域内完成训练，由此引出 ITS（CVE-2024-28956）与 Lion Cove BPU（CVE-2025-24495）。[BPI（CVE-2024-45332，ETH Zurich COMSEC，USENIX Security 2025）](https://comsec.ethz.ch/bprc) 则直接打穿了 eIBRS 与 IBPB：Intel 的分支预测器更新是**异步**的，特权切换时仍在飞行中的更新会被归到错误的安全域；在开启全部默认缓解的 Ubuntu 24.04 上以 **5.6 KiB/s**（准确率 99.8%）泄漏任意内存。

补丁一整套：[BHI_CTRL → BHI_DIS_S]、[IPRED_CTRL → IPRED_DIS_U/S]、RRSBA_DIS、软件 BHB 清除序列（短/长/TSX 三套）；ITS 靠"把间接分支重对齐到 cacheline 上半 + 动态 thunk"（[内核 ITS 文档](https://docs.kernel.org/admin-guide/hw-vuln/indirect-target-selection.html)）；IBPB 绕过靠 IPU 2025.1 微码；还新增了 IBHF 指令，编码 `F3 48 0F 1E F8`（与 [Intel BHI 技术文档](https://www.intel.com/content/www/us/en/developer/articles/technical/software-security-guidance/technical-documentation/branch-history-injection.html) 逐字复核一致），仅在 64 位模式可编码，**在不支持 BHI_DIS_S 的老 CPU 上就是一条 NOP**。代价：BPI 在 Alder Lake 上的微码缓解 **2.7%**，纯软件替代方案 **1.6%（Coffee Lake Refresh）–8.3%（Rocket Lake）**。

**留下的新假设**：缓解一旦生效，就一直有效。

### 假设四："缓解是持续的"（→ 时间维度被打穿）

BPI 本质上已是时间竞态。2026 年 8 月，MIT CSAIL 的 Daniël Trujillo 与 Mengjia Yan 在 [USENIX Security '26](https://www.usenix.org/conference/usenixsecurity26/presentation/trujillo) 发表 **TONTOU**（Time-of-Neutralization to Time-of-Use，《TONTOU: On the Exploitability of Time-of-Neutralization to Time-of-Use Windows》）：在"中和完成"到"受害者分支被使用"之间的 post-neutralization window 里，用定时器中断（interrupt injection）把控制流重定向到训练 gadget，重新投毒 RSB/BHB。AMD Safe RET 的窗口只有**两条指令宽、几十纳秒**（作者通过在目标点放慢处理器来命中）。

实测与数字（均出自 [TONTOU 论文 PDF](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf)，USENIX Security '26；测试平台为 AMD Zen 2、Linux 6.14.0-37-generic、16 GB 内存，攻击在 8 个物理核上并行）：

- 覆盖 Intel Cascade Lake Refresh、Arrow Lake 与 AMD Zen 2、Zen 4，两家的预测器都能被重新投毒。
- 泄漏速率 **5.47 字节/秒**、平均准确率 **91.97%**。⚠️ 这是"任意内核内存泄漏通道"的指标，与下面 /etc/shadow 的成功率属于**不同阶段的两个指标，不可合并表述**。
- 攻破 KASLR：**10/10 成功，中位耗时 548 秒**（约 9.1 分钟）。
- 端到端定位 /etc/shadow：**约 18 分钟/次，10 次中 5 次成功**。
  → 由此澄清媒体口径的"9 分钟 vs 18 分钟"之争：548 秒是 **KASLR 阶段**的中位数，18 分钟是**含后续定位 /etc/shadow 的完整端到端**，两者出自同一篇论文。
- **三厂商立场**（均据论文 Responsible disclosure 一节原文）：
  - **AMD 与 Intel 都确认了该底层行为**（"Both vendors confirmed the underlying behavior"）。
  - **AMD**：通过内核补丁缓解（[AMD-SB-7061](https://www.amd.com/en/resources/product-security/bulletin/amd-sb-7061.html)，2026-08-06，影响 Zen 1–Zen 4，定位为"Linux 的 Safe RET 实现问题"）。
  - **Intel**：以 Bug Bounty 的 discretionary bonus 形式给予奖励，但 "does not consider mitigation to be required"，理由是实际可利用性 "depends on many factors"；Intel 进一步称 INTERRUPT INJECTION 属于"既有指引 [17] 已覆盖的攻击类别"。**论文对此的反驳是逐字的两句**：该指引 "does not mention interrupts as a potential attack vector"，**"nor do Linux's default mitigations prevent INTERRUPT INJECTION"**。而经查参考文献，**[17] 就是 Intel SA-00598**（"Branch history injection and intra-mode branch target injection"，CVE-2022-0001/0002）——**即假设三里引用的那份 Intel BHI 技术文档**。
  - **更巧的是**：假设三里那条新增指令 **IBHF（编码 `F3 48 0F 1E F8`，在不支持 BHI_DIS_S 的老 CPU 上只是一条 NOP）就出自这份 SA-00598**；而 TONTOU 论文 §8 又把它列为 Arrow Lake 上应对 TONTOU 的候选方案（原话 "According to its description, this should provide mitigation"——是**按其描述**，论文未实测）。一条为 BHI 设计的指令，两年后成了 TONTOU 的候选解药，而它在老 CPU 上只是一条 NOP。**缓解的生命周期可以长于它所针对的漏洞**——这本身就是本章主题最好的注脚。
  - **Arm**：于 2026-04-21 被告知（晚于 AMD/Intel 的 2026-02-05，论文给的理由是 "Since Arm employs neutralization mitigations as well"）；Arm 表示论文描述的 INTERRUPT INJECTION 属于 "passive leakage"，Arm "does not actively protect against"。

**分析**：攻击对象已经从"某个部件"升级为"缓解机制的时间语义"——这是第二章那套"部件清单"覆盖不到的维度。

### 假设五："非 x86 更安全"（→ 两条独立佐证同时打脸）

**(a) RISC-V。** 2018 年 RISC-V 基金会公开表示"已发布硅片不受影响"（[官方声明](https://riscv.org/blog/more-secure-world-risc-v-isa/)），理由是当时能买到的都是顺序核——这个前提在 2026 年失效了。[USENIX Security '26 论文](https://www.usenix.org/conference/usenixsecurity26/presentation/gerlach)（[论文 PDF](https://lukasgerlach.me/publication/2026-speculative-execution-attacks-on-risc-v-silicon/riscv_spectre_sec26.pdf)、[作者自述页](https://lukasgerlach.me/blog/2026-spectre-on-riscv-silicon-usenix)）《Spectre on RISC-V Silicon: Attacks and Defenses on Commercial Out-of-Order Processors》实测商用乱序核 SiFive P550 与 T-Head C910/C920：PHT / BTB / RSB / STL 四种变体全部中招，召回率最高 100%、精度 >97%，在 C910 上以 **338 B/s** 读内核内存；顺序核（U74 / C906 / C908）未受影响（[The Register 2026-08-12](https://www.theregister.com/security/2026/08/12/spectre-rears-its-ugly-head-again-as-researchers-show-some-risc-v-chips-are-susceptible/5286978)）。更麻烦的是 RISC-V **没有 ISA 级 speculation barrier**：Linux 的 `barrier_nospec()` 编译成空操作，BPF JIT 的 `BPF_NOSPEC` 什么都不生成。作者实测 12 条候选指令，只有 `fence.i` 在两个核上都拦得住，但 SPEC CPU 2017 几何平均开销 **46.6x**，`rdtime` 为 **2.69x**，而真正的标准化方案 Zisb 扩展仍是草案。

**(b) Apple。** 2018 年官方口径是"所有 Mac 与 iOS 设备都受影响"，但 Spectre 类"极其难以利用"（[Apple HT208394](https://support.apple.com/en-us/HT208394) 原文：*"they are extremely difficult to exploit"*），并称 Safari 缓解对 JetStream 影响 <2.5%。2025 年 [SLAP / FLOP](https://thehackernews.com/2025/01/new-slap-flop-attacks-expose-apple-m.html)（Georgia Tech + Ruhr University Bochum）证实 M2/A15 起的 **LAP**（Load Address Predictor）与 M3/A17 起的 **LVP**（Load Value Predictor）构成全新攻击面，可在 Safari/Chrome 中构造任意内存读（[作者站点](http://predictors.fail/)）。

这与 [SLAM](https://download.vusec.net/papers/slam_sp24.pdf)（VUSec，IEEE S&P 2024）是同一类讽刺：Intel LAM 本是被当作安全特性推出的地址标记机制，却因"未屏蔽的 gadget"把 Spectre 攻击面大幅扩大，Linux 内核为此默认禁用 LAM（[CVE-2024-50112](https://nvd.nist.gov/vuln/detail/CVE-2024-50112)）。**安全特性本身成为攻击面**，是这八年反复出现的模式。

### 被淘汰与被降级的思路

- **"干脆关掉推测执行"**：[Ultimate SLH（USENIX Security 2023）](https://www.usenix.org/conference/usenixsecurity23/presentation/zhang-zhiyuan-slh) 系统比较了 SLH 各变体与"用 fence 完全禁止推测"的代价，指出全量 fence 在部分场景性能下降超过 50%；即便他们提出的 USLH，在分支密集代码里仍可能下降数倍。这条路只能局部用于极敏感代码，不能当默认。
- **chicken bit 输给微码**：Zenbleed 有"一行就能生效"的 chicken bit（`wrmsr 0xc0011029 |= 1<<9`，关掉 Zen 2 的 FP move-elimination），但 Xen 与 Linux 都在检测到合格微码后主动清掉该位——Andrew Cooper 在 [oss-sec 邮件列表](https://seclists.org/oss-sec/2023/q3/112) 上的原话是 "The microcode fix is far more performant than the chickenbit"。机制第二章已述，这里只记结论：**同一个漏洞，硬件/微码解的代价远低于软件绕行**。
- **厂商定制缓解的贵贱会跨代反转**：EuroSys'22 的周期表（Table 5）显示，AMD 定制 retpoline 在 **Zen 2 上是 +0 周期**（与普通间接跳转相比无开销），但在 **Zen 1 上是 +28、Zen 3 上是 +18**，反而比同代的通用 retpoline（+25 / +13）**更贵**；论文原话是 "on the Zen 2 model we measure no overhead compared to a normal indirect branch, while the other AMD processors they are even slower than a generic retpoline"。也就是说，同一个厂商的定制方案在这一代是免费的、换一代就成了更贵的那个——**"厂商定制一定更优"本身就是个会被硬件迭代打破的假设**：它不是被攻击打破的，而是被代际更替打破的（[EuroSys'22 周期表](http://www.abelay.me/data/tea_eurosys22.pdf)）。
- **`fence.i` 当 barrier**：46.6x，见上——这是"没有架构原语时软件税能贵到什么程度"的极端样本。

### 收尾：Linux 6.17 的 Attack Vector Controls（AVC）

面对"缓解税越来越重"，社区给出的答案不是全关，而是**按攻击面分账**。Linux 6.17 引入 [Attack Vector Controls](https://docs.kernel.org/admin-guide/hw-vuln/attack_vector_controls.html)：把几十个零散缓解归入五类——user-to-kernel、user-to-user、guest-to-host、guest-to-guest、cross-thread——用一个 `mitigations=` 参数按类开关。默认策略：user-to-kernel 与 user-to-user 默认开；guest-to-host/guest-to-guest 在编译带 KVM 时默认开；cross-thread **默认只"部分开启"**。单个漏洞的命令行参数（如 `retbleed=off`）优先级高于所有 AVC 设置（[Phoronix](http://www.phoronix.com/news/Attack-Vector-Controls-6.17)）。参数用法详见第四章结论第 3 条。

### 小结：五个假设的保质期

| # | 假设 | 被谁打破 | 年份 | 留下的新假设 |
|---|---|---|---|---|
| 1 | 推测执行的副作用看不见 | Spectre / Meltdown | 2018 | RET 走 RSB，不走 BTB |
| 2 | RET 走 RSB，不走 BTB | Retbleed → Inception/SRSO | 2022 → 2023 | 硬件按特权级隔离就够了 |
| 3 | 硬件按特权级隔离就够了 | BHI / NativeBHI → Training Solo（ITS、Lion Cove）→ BPI | 2022 → 2025 | 缓解一旦生效就持续有效 |
| 4 | 缓解一旦生效就持续有效 | BPI（异步更新竞态）→ TONTOU（post-neutralization window） | 2025 → 2026 | ？（尚无公认的替代假设） |
| 5 | 非 x86 / 不推测就安全 | RISC-V 商用硅片实测、Apple SLAP/FLOP | 2025 → 2026 | — |

从"看不见"到"走 RSB"到"隔离就够了"到"缓解是持续的"，**存活时间从 4 年缩短到 1 年以内**，且攻击对象从部件本身一路外移到"缓解机制的时间语义"。

如果把这条线索拉通，这五个假设其实不是五次独立的失败，而是**同一个问题的五次显形**：2026 年的 TONTOU 论文在 Related work 里明确把 2023 年的 Inception 与 2025 年的 Training Solo 都重新归类为 TONTOU 攻击——前者"在中和之后把推测控制流重定向到递归 PHANTOM CALL 来污染 RSB"，后者"打破了提供 BHB 入口中和的 SW loop 与 BHI_NO"（[TONTOU 论文，2026](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf)）。换言之，**从 Spectre 到 TONTOU，攻击面并非在发散，而是在收敛**：收敛到"中和完成"与"被使用"之间那个无法消除的时间窗口上。这也解释了为什么假设的保质期越来越短——后来者不需要发现新的部件，只需要在这个窗口里找到新的落脚点。

而 AVC 的出现说明社区已经接受：**缓解税不会消失，只能被按威胁模型精确地减免**。

---

## 四、真实处理器对比（2024–2026）：各家默认扛着哪些税

**论点**：同样是"打了补丁"，不同微架构付的税可以差两个数量级。差别不在"厂商负不负责"，而在**硬件当初做没做对**。硬件做对了，软件税接近零；硬件没做对，软件税可以高达 54%——而判断依据，是这张表里每一格"硬件免疫 vs 软件税"的分野。

### 横向对比表

| 厂商 / 微架构 | 默认开启的缓解 | 硬件免疫（"Not affected"） | 仍要付的软件税 | 可引用的代价数字 |
|---|---|---|---|---|
| **Intel** 12/13/14 代、Core Ultra 200（Lion Cove / Arrow Lake）、Xeon 6（Sierra Forest / Granite Rapids）、Emerald Rapids | eIBRS + IBPB + SMEP；BHI 用 BHI_DIS_S 或软件 BHB 清除序列；ITS 对齐 thunk（**所有 guest 默认部署**）；VMSCAPE 条件 IBPB（Linux 6.18+ `CONFIG_MITIGATION_VMSCAPE`）；BPI 靠微码 | 枚举 **BHI_NO**（IA32_ARCH_CAPABILITIES bit 20）的型号无需 BHI 软件缓解 | ITS thunk、BHI、VMSCAPE、BPI；Hertzbleed 只给软件指引、**明确不发微码**；TONTOU 判定无需修复 | BPI 微码 **2.7%**（Alder Lake）；软件替代 **1.6%（CFL-R）–8.3%（RKL）** |
| **AMD Zen 3 / Zen 4**（EPYC 7003/9004、Ryzen 5000/7000） | AutoIBRS + **Safe RET** + STIBP + 条件 IBPB + Spectre v1 barrier；TSA 需微码暴露 VERW_CLEAR + **Linux 6.16+**（`CONFIG_MITIGATION_TSA`，`tsa=` 可调） | — | SRSO/safe RET；TSA（CVE-2024-36350 / -36357）用 VERW；VMSCAPE（Linux 6.18+） | EPYC 7763 四档实测中最重的 **IBPB 档** MariaDB 590→274（**−54%**）；默认 `safe RET` 档开销明显更低，且 IBPB 档并不被 AMD 推荐（Phoronix，2023；Inception 论文，2023；**详见第三章**）。四档原始结果见 [OpenBenchmarking](https://openbenchmarking.org/result/2308112-NE-EPYC7763124)。TSA 官方白皮书未给性能百分比（AMD，2025） |
| **AMD Zen 5**（Ryzen 9000、EPYC 9005 Turin） | Spectre v1：usercopy/SWAPGS barrier + `__user` 指针消毒；Spectre v2：eIBRS/AutoIBRS + **常开 STIBP** + 条件 IBPB；SSB 经 prctl 可选 | **SRSO/Inception 硬件免疫**；**ERAPS**（TLB 刷新即刷 RSB，免除 context switch / VMEXIT 上的显式 RET stuffing）＋ **BTC_NO**；其余主流漏洞多为 "Not affected" | 极少 | 140+ 项基准下，**真实负载中 `mitigations=off` 无可测量收益**，只有 Stress-NG 等内核微基准有差异（Phoronix，2024） |
| **Arm**（Cortex-A/X、Neoverse） | CSV2 / CSV2_2 / **CSV2_3**、FEAT_SB、**CLRBHB / ECBHB**；无硬件特性时退回 K 次 BHB 清空循环 | A720/A725、X4/X925、Neoverse V3 及以后**硬件清零**（Arm 公告 "Protected against X-Context Attacks = Yes"）；A715 r1p1+、X3 r1p1+、V2 r0p1+ 亦受保护 | 老核的 K 次 BHB 循环 + 屏障指令 | **K 值要分两类证据看**，见下方脚注区 Arm 行 |
| **Apple**（M / A 系列） | Spectre v1/v2 依赖 OS 缓解；Safari 侧时序缓解 | Apple 官方称 Spectre "极难利用"；Meltdown 缓解已发布 | SLAP（M2/A15+）与 FLOP（M3/A17+）**截至 2025-01 报道时无官方修复** | Safari 缓解对 JetStream **<2.5%**（Apple，2018）。机制与演进详见第三章 |
| **RISC-V**（商用核，对照列） | 无 ISA 级 speculation barrier，`barrier_nospec()` 为空操作；已合并少量内核补丁 + 厂商 ad-hoc | 顺序核（U74 / C906 / C908）未受影响 | C910/C920/P550 四种变体全中招，补丁覆盖不全 | C910 内核泄漏 **338 B/s**；`fence.i` **46.6x**（SPEC CPU 2017 geomean）、`rdtime` 2.69x；Zisb 仍草案（USENIX Security '26）。机制与演进详见第三章 |
| **Ampere**（服务器 Arm 补充） | Arm 通用缓解（CSV2 等） | — | Hertzbleed（**CVE-2022-35888**），**Altra / Altra Max / AmpereOne**，固件日期 **2022-07-15** 之前受影响 | 走固件更新路径；Intel/AMD 对 Hertzbleed **均不计划发微码** |

### 表后「数据来源」脚注区（逐行可点）

- **Intel 行** — [Intel Branch History Injection 技术文档（BHI_CTRL / IPRED_CTRL / RRSBA / IBHF / BHI_NO）](https://www.intel.com/content/www/us/en/developer/articles/technical/software-security-guidance/technical-documentation/branch-history-injection.html)；[内核 ITS 文档（所有 guest 默认部署、对齐 thunk、IPU 2025.1 微码）](https://docs.kernel.org/admin-guide/hw-vuln/indirect-target-selection.html)；[内核 VMSCAPE 文档（条件 IBPB、受影响 CPU 列表）](https://docs.kernel.org/admin-guide/hw-vuln/vmscape.html)；[ETH Zurich COMSEC: Branch Privilege Injection（2.7% 微码 / 1.6%–8.3% 软件 / 5.6 KiB/s / 99.8%）](https://comsec.ethz.ch/bprc)；[Intel: More Information on VMSCAPE](https://www.intel.com/content/www/us/en/developer/articles/news/more-information-vmscape.html)；[Intel 受影响 CPU 合并表（逐产品查证入口）](https://www.intel.com/content/www/us/en/developer/topic-technology/software-security-guidance/processors-affected-consolidated-product-cpu-model.html)
- **AMD Zen 3/4 行** — [Phoronix: Benchmarking The Performance Impact To AMD Inception Mitigations（2023）](https://www.phoronix.com/review/amd-inception-benchmarks)；[OpenBenchmarking 2308112-NE-EPYC7763124（四档原始结果）](https://openbenchmarking.org/result/2308112-NE-EPYC7763124)；[AMD Technical Guidance for Mitigating Transient Scheduler Attacks（2025，**未公布性能百分比**）](https://www.amd.com/content/dam/amd/en/documents/resources/bulletin/technical-guidance-for-mitigating-transient-scheduler-attacks.pdf)；[Spectre & Meltdown Checker（TSA 需 Linux 6.16+ / VERW_CLEAR，VMSCAPE 需 Linux 6.18+）](https://git.irsamc.ups-tlse.fr/dsanchez/spectre-meltdown-checker/)；[Qubes OS QSB-108 / XSA-471（TSA 仅影响 Zen 3/Zen 4，CPUID family 0x19）](https://www.qubes-os.org/news/2025/07/11/qsb-108)
- **AMD Zen 5 行** — [Phoronix: AMD Zen 5 Not Affected By Inception/SRSO, mitigations=off Yields No Benefit（2024）](https://www.phoronix.com/review/amd-zen5-mitigations-off)；[Phoronix: New AMD ERAPS Feature Yields Additional Performance Gains On Zen 5（2024，ERAPS/BTC_NO 语义）](https://www.phoronix.com/review/amd-zen5-eraps)
- **Arm 行** — [Arm CPU Security Bulletin: Spectre/Meltdown（3-0，2025-05-12 更新）](https://support.arm.com/documentation/110280/3-0/?lang=en)；[内核 `arch/arm64/kernel/proton-pack.c`（git.kernel.org 永久链接）](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/arch/arm64/kernel/proton-pack.c)；[Arm CPU Security Update: Training Solo（110504）](https://support.arm.com/documentation/110504/1-0/?lang=en)
- **Apple 行** — [Apple HT208394](https://support.apple.com/en-us/HT208394)；[The Hacker News: New SLAP & FLOP Attacks（2025-01）](https://thehackernews.com/2025/01/new-slap-flop-attacks-expose-apple-m.html)
- **RISC-V 行** — [USENIX Security '26 官方页](https://www.usenix.org/conference/usenixsecurity26/presentation/gerlach)；[论文 PDF](https://lukasgerlach.me/publication/2026-speculative-execution-attacks-on-risc-v-silicon/riscv_spectre_sec26.pdf)；[作者自述页](https://lukasgerlach.me/blog/2026-spectre-on-riscv-silicon-usenix)；[The Register（2026-08-12，338 B/s）](https://www.theregister.com/security/2026/08/12/spectre-rears-its-ugly-head-again-as-researchers-show-some-risc-v-chips-are-susceptible/5286978)
- **Ampere 行** — [NVD CVE-2022-35888](https://nvd.nist.gov/vuln/detail/cve-2022-35888)；[Ampere 官方 Hertzbleed 公告](https://amperecomputing.com/products/security-bulletins/hertzbleed.html)
- **通用** — [内核 Attack Vector Controls 文档](https://docs.kernel.org/admin-guide/hw-vuln/attack_vector_controls.html)

### 逐家展开（按"当前状态"口径）

**Intel：账面整齐，但条目最多。** 当代阵容（12/13/14 代、Core Ultra 200 的 Lion Cove / Arrow Lake、Xeon 6 的 Sierra Forest 与 Granite Rapids、Emerald Rapids）主线是 eIBRS，之上叠 BHI_DIS_S 或软件 BHB 清除序列、ITS 对齐 thunk、VMSCAPE 条件 IBPB。三点值得注意：**ITS 缓解对所有 guest 默认部署**，即使 guest 自身枚举了 eIBRS 也一样（因为 eIBRS 特性可能对 guest 隐藏），除非 guest 看到 BHI_DIS_S 或 VMM 合成 ITS_NO；**只有枚举 BHI_NO 的型号才免除 BHI 软件缓解**；**Hertzbleed 与 TONTOU 上 Intel 都选择不追加缓解**，前者只给密码学实现的软件指引，后者以"现实利用条件过多"为由仅支付了漏洞赏金（而论文反驳称那份指引根本没提中断这个攻击向量）。BPI 是最实在的一笔税：微码 2.7%，无法更新微码时软件方案 1.6%–8.3%。

**AMD：Zen 3/4 与 Zen 5 是两代人。** Zen 3/4 必须靠 safe RET 扛 SRSO，代价就是那个 −54%（**实测见第三章**）；Zen 5 起**硬件免疫 Inception/SRSO**，并引入 ERAPS——任何 TLB 刷新都会连带刷新 RSB，同时对 host/guest 返回地址打标签，于是 context switch 与 VMEXIT 上的显式 RET stuffing 可以整体删掉（BTC_NO 则保证 RET 预测不会从 RSB 之外推测）。Phoronix 在 Ryzen 9 9950X 上跑了 140+ 项基准，真实负载里 `mitigations=off` 与默认缓解没有可测量差异。TSA 只影响 Zen 3/Zen 4，需微码暴露 VERW_CLEAR 且 Linux 6.16+ 才生效；**AMD 官方白皮书没有给出 TSA 的性能百分比，媒体二手数字不可作关键论据**。

**Arm：硬件特性为主，软件只做回退。** 与 x86 的 MSR 运行时开关不同，Arm64 多数缓解是启动期检查的系统寄存器特性位（CSV2 / CSV2_2 / CSV2_3、FEAT_SB、ECBHB、CLRBHB），因此软件栈更薄。这里有个容易搞错的点，**K 值要分两类证据看**：① **厂商文档口径**——Arm 官方安全公告（3-0，2025-05-12 更新）逐核给出 K：A76/A77=24、A78/A710=32、A715/A720/A725=38、X1/X2=32、**X3/X4/X925=132**、N1=24、N2=32、N3=38、V1=32、**V2/V3=132**。② **实现口径**——Linux 内核 `arch/arm64/kernel/proton-pack.c` 只给 k24/k32/k38/k132 四个列表里的核跑清空循环（分别是 A76/A77/N1；A78/X1/A710/X2/N2/V1；A715/A720；X3/V2），而 **A725 / X4 / X925 / N3 / V3 不在任何循环列表中**——它们已由 CSV2.3 / CLRBHB / ECBHB 硬件清零，公告里的 K 值对它们只是名义值，**实际软件税为零**。两者回答的是不同问题：前者答"若无硬件缓解需要多少轮"，后者答"实际是否要付循环税"。Arm 对 Training Solo 的公开立场是"历史类攻击在 Arm 上不是新漏洞"，因为架构早已加入 FEAT_CSV2_3 与 FEAT_CLRBHB（机制与演进详见第三章）。

**Apple 与 RISC-V（当前状态，机制与演进详见第三章）**：Apple 侧——官方 2018 年称 Spectre "极难利用"、Safari 缓解对 JetStream 影响 <2.5%，但 2025 年 SLAP/FLOP 证实 M2/A15+ 的 LAP 与 M3/A17+ 的 LVP 可被利用，**截至 2025-01 报道时无官方修复**，属"厂商声称"与"外部实测"需要并陈的典型场景。RISC-V 侧——商用乱序核（P550 / C910 / C920）四种变体全中招、C910 以 338 B/s 泄漏，顺序核不受影响，且**没有 ISA 级 barrier**（`fence.i` 46.6x、Zisb 仍草案）。两者共同说明：架构简单或自研核，都不构成免疫。

**Ampere 是一面镜子**：服务器 Arm 并非天然免疫——Altra / Altra Max / AmpereOne 同样被 Hertzbleed 波及（CVE-2022-35888，2022-07-15 前固件）。

### 可操作的结论：怎么判断自己在付哪些税

1. **先读 sysfs**，这是最权威的现状快照：
   `grep -r . /sys/devices/system/cpu/vulnerabilities/`
   每一行要么 `Not affected`（硬件免疫或已由硬件解决），要么 `Mitigation: X`（你正在付的软件税）。该接口的条目清单见 [内核 hw-vuln 索引](https://docs.kernel.org/admin-guide/hw-vuln/index.html)。
2. **再跑 [spectre-meltdown-checker](https://git.irsamc.ups-tlse.fr/dsanchez/spectre-meltdown-checker/)**，它会把每个 CVE 的"是否需要微码 / 是否需要内核 / 性能影响"三栏列出来，比 sysfs 更适合定位"我这台为什么还在付税"。
3. **Linux 6.17+ 用 AVC 精确减免，而不是 `mitigations=off`。** 参数格式见 [内核 attack_vector_controls 文档](https://docs.kernel.org/admin-guide/hw-vuln/attack_vector_controls.html)：`mitigations=[global],[attack vectors]`，global 未指定时默认 `auto`；可选键名为 `off` / `auto` / `auto,nosmt`，以及 `no_user_kernel`、`no_user_user`、`no_guest_host`、`no_guest_guest`、`no_cross_thread`（**请与你所用内核版本的文档逐项核对，不同版本键名可能有增删**）。

   示例（**前提必须成立才可用**，且 **`auto` 不会关 SMT**）：
   - `mitigations=auto,no_user_kernel` —— **前提是**：完全可信负载，不运行任何不可信第三方代码、不加载不可信网页内容。**注意此时 cross-thread 仍只是"部分缓解"**。
   - `mitigations=auto,nosmt,no_guest_host,no_guest_guest` —— **前提是**：宿主机只跑可信 VM、且不存在不可信 guest 之间的横向泄漏风险。
   - **若要彻底关闭 cross-thread 缓解，必须写 `nosmt`**；仅写 `auto` 时 SMT 保持开启，cross-thread 只是部分缓解。反过来，若你的威胁模型里 SMT sibling 上可能跑不可信负载，则应选择 `auto,nosmt`（代价是可用核数减半）。
4. **判断标准（贯穿全文）**：**硬件做对了就不用付软件税，硬件没做对时软件税极重。** Zen 5 的 SRSO 由硬件解决，税为零；Zen 3/4 的 SRSO 只能软件兜，**最重的 IBPB 档税到 −54%**（默认 safe RET 档明显更低，见第三章）。同一条规律的其他样本：Arm 上 X4/V3 名义 K=132 却因硬件清零而实际为零税，A76 的 K=24 才是真要付的循环税；Zenbleed 上微码优于 chicken bit；RISC-V 上 `fence.i` 的 46.6x 则是最极端的反面样本——连一条像样的屏障指令都没有时，软件税贵到根本付不起。

---

## 收束：回到那个 −54%

MariaDB 从 590 掉到 274，不是因为 SRSO 缓解"很贵"，而是因为两个因子同时取到了最大值：safe RET / IBPB 打在返回指令这一级，而 4096 客户端的 MariaDB 每秒穿过的返回边界次数比 Blender 多出几个数量级——同样的补丁落在几乎不跨边界的渲染线程上，就只剩 1.4% 的噪声（[Phoronix SRSO 实测](https://www.phoronix.com/review/amd-inception-benchmarks)）。更大的样本重复了同一件事：按负载类型拆开后，OS 密集型基准在老一代 Intel 上超过 30%、新几代降到 3% 以下，而计算密集型的 PARSEC 在全部默认缓解下普遍远低于 1%（[EuroSys 2022](http://www.abelay.me/data/tea_eurosys22.pdf)）。所以看到一个"X%"时该问的不是 X 有多大，而是分子分母各是什么。

把这条判据推到选型上，结论是：硬件做对了就不用付软件税，硬件没做对时软件税极重。Zen 5 是正例——SRSO 硬件免疫加上 ERAPS 之后，140 多个基准对比 `mitigations=off` 测不出任何可测量收益（[Phoronix Zen 5](https://www.phoronix.com/review/amd-zen5-mitigations-off)），因为本来就没什么可关的；Zen 3/4 是反例，同样的威胁模型只能靠软件一遍遍冲刷预测器来还。

因此可执行的建议只有一句：**先量，再调，而且只调被证明是瓶颈的那个向量。** Linux 6.17 的 Attack Vector Controls 已经允许你按自己的威胁模型逐项定价（[内核文档](https://docs.kernel.org/admin-guide/hw-vuln/attack_vector_controls.html)）；但请把"列表上写着已缓解"和"此刻真的生效"分开看——Inception 绕过的正是 Zen 4 已有的 AutoIBRS 与 Zen 2 的 chicken bit（[Inception, SEC'23](https://comsec.ethz.ch/wp-content/files/inception_sec23.pdf)）。防护存在，不等于防护生效。

---

## 五、延伸知识点

- **看到"某补丁让某负载慢 X%"，先问"这个负载每秒做多少次这类微操作"，而不是 X 有多大。** 代价 ≈ 硬件常数 × 事件频率，前者由微架构决定、你改不了，后者才是你能判断的部分。MariaDB 与 Blender 在同一颗 Zen 3 上差出 −54% 与 +1.4%，差的不是补丁而是频率。例外：当两个负载的事件频率相近时，X 的差异才真正反映微架构之间的差别。
- **判断一台机器在付多少税，用三条命令，而不是看新闻标题。** `grep -r . /sys/devices/system/cpu/vulnerabilities/` 告诉你哪些缓解是真开着的；`perf stat` 给你每秒的返回 / 系统调用次数，也就是那个"频率"因子；`mitigations=off` 对照组给出这台机器税负的上界。例外：`mitigations=off` 是诊断手段而非生产建议，量完请改回去——它关掉的是真实防护。
- **缓解是否默认开启，从来不只是技术问题。** SSBD 长期默认关闭、内核拒绝为同步原语加序列化指令，都是因为一旦开了会连带拖慢所有人的常用路径。例外：当某个漏洞出现廉价的硬件方案，默认值会在一两个版本内翻转，所以"默认"是会过期的，隔几个内核版本值得复查一次。
- **Arm 的名义 K 值不等于你实际付的税。** Cortex-X4 / X925 / V3 的 K 值高达 132，但内核根本不给这些核跑冲刷循环，实际接近零税；真正付税的是 A76 这类 K=24 的老核。例外：同一型号不同 stepping 的安全属性可能不同，看 K 值前先确认手上的具体修订号。
- **Attack Vector Controls 里的 `auto` 不等于 `nosmt`。** AVC 允许你按威胁模型逐项取舍，但 `auto` 只是"按这台机器选一个合理默认"，并不等于关掉 SMT。例外：照抄任何 AVC 示例前先写明自己的威胁模型——同一份配置在裸金属与云主机上可以给出完全不同的结论。
- **有一类攻击厂商救不了你，只能改自己的代码。** Hertzbleed 打在 DVFS 上，泄露来自功耗与频率的相关性，微码和内核都无能为力；能做的只有换用常量时间的密码库实现。例外：如果你的负载不做密钥运算，这一类可以直接从清单上划掉。
- **厂商定制的缓解不是普适最优，换一代微架构就得重新量。** AMD 定制 retpoline 在 Zen 2 上增量为 0，在 Zen（+28）与 Zen 3（+18）上反而比通用版更贵（EuroSys 2022 Table 5，[PDF](http://www.abelay.me/data/tea_eurosys22.pdf)）；同一份数据还显示，在支持 eIBRS 的 CPU 上 IBRS 只要 +0~+1 周期，retpoline 却要 +21~+50。例外：这些数字绑定具体微码版本，微码更新后结论可能反转。
- **缓解不是越多越好，加刷一次反而可能帮到攻击者。** TONTOU 论文指出，在净化窗口内再刷一次 BHB 可能让误预测"变得更可预测"（[TONTOU 论文](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf)，2026）——缓解动作本身会改变侧信道的时间特性。例外：这条是论文的分析判断（原文用 "will likely"），不是实测结论，但它演示了"缓解设计必须考虑时间语义"。

---

## 参考来源

#### 学术论文

- [Inception: Exposing New Attack Surfaces with Training in Transient Execution（ETH Zürich COMSEC, USENIX Security 2023）](https://comsec.ethz.ch/wp-content/files/inception_sec23.pdf) —— IBPB-on-entry 在 Zen 1(+)/Zen 2 上 93.1%–239.2% 的开销、Table 2 单次 IBPB 周期数（Zen 1 8803 / Zen 2 1306 / Zen 3 738 / Zen 4 962）、§7 在 Zen 4 上以 39 B/s 用约 40 分钟读出 /etc/shadow，以及 "AMD does not recommended IBPB-on-entry" 的原话（2023）
- [Everything You Always Wanted to Know About x86 Mitigations for Transient Execution Vulnerabilities But Might Have Been Afraid to Ask（Behrens / Belay / Kaashoek, MIT CSAIL, EuroSys 2022）](http://www.abelay.me/data/tea_eurosys22.pdf) —— Table 3（syscall/sysret/CR3 切换）、Table 4（VERW）、Table 5（间接分支上 IBRS/retpoline 增量）、Table 6（IBPB 周期）、Table 7（RSB 填充）、Table 8（lfence）共 6 张微基准表，LEBench / PARSEC / Octane 2 端到端结论（PTI 在 LEBench 上约 10%），以及作者关于 IBPB 可能把 BTB 条目指向无害 gadget 的推测（2022）
- [TONTOU: On the Exploitability of Time-of-Neutralization to Time-of-Use Windows（Trujillo & Yan, MIT CSAIL, USENIX Security 2026）](https://people.csail.mit.edu/mengjia/data/2026.USENIX.TONTOU.pdf) —— 5.47 B/s 泄漏速率、91.97% 准确率、KASLR 破解 10/10 且中位 548 秒、端到端约 18 分钟且 10 次中 5 次读出 /etc/shadow，以及 Responsible disclosure 一节记录的 AMD / Intel / Arm / Linux 四家不同立场（2026）
- [TONTOU（USENIX Security '26 官方报告页）](https://www.usenix.org/conference/usenixsecurity26/presentation/trujillo) —— 论文发表信息（会议、分会场、作者署名）的官方出处（2026）
- [A new attack slips past the latest defenses built into your computer's processor（MIT News, 2026-08-27）](https://news.mit.edu/2026/new-type-of-attack-can-slip-past-computer-processor-defenses-0827) —— 麻省理工官方新闻稿口径：KASLR 10/10 命中、每次约 9 分钟、10 次中 5 次读出 /etc/shadow（2026）
- [Branch Privilege Injection: Exploiting Branch Predictor Race Conditions（ETH Zürich COMSEC, USENIX Security 2025）](https://comsec.ethz.ch/bprc) —— CVE-2024-45332 同时打穿 eIBRS 与 IBPB、5.6 KiB/s 泄漏率、99.8% 准确率，以及微码缓解 2.7% 与软件缓解 1.6%–8.3% 的代价对比（2025）
- [RETBLEED: Arbitrary Speculative Code Execution with Return Instructions（USENIX Security 2022）](https://www.usenix.org/conference/usenixsecurity22/presentation/wikner) —— 证明 ret 在 Zen 1/Zen 2 与 Skylake 系上表现得像间接跳转，是此后所有 ret 类缓解（safe RET、SRSO）的前提（2022）
- [GhostRace: Exploiting and Mitigating Speculative Race Conditions（VUSec, USENIX Security 2024）](https://www.vusec.net/projects/ghostrace/) —— CVE-2024-2193、Linux 内核中 1,283 个 SCUAF gadget、12 KB/s 泄漏速率（2024）
- [Training Solo（VUSec, IEEE S&P 2025）](https://www.vusec.net/projects/training-solo/) —— CVE-2024-28956（ITS）与 CVE-2025-24495（Lion Cove BPU）背后的三类自训练攻击，说明同特权级自训练足以绕过跨特权隔离假设（2025）
- [SLAM（VUSec, IEEE S&P 2024）](https://download.vusec.net/papers/slam_sp24.pdf) —— Intel LAM / AMD UAI / Arm TBI 等地址标签特性如何把 Spectre 攻击面从内核指针扩大到用户指针（2024）
- [Ultimate SLH: Taking Speculative Load Hardening to the Next Level（USENIX Security 2023）](https://www.usenix.org/conference/usenixsecurity23/presentation/zhang-zhiyuan-slh) —— 全量 fence 与 SLH 各变体在性能与安全上的系统权衡（2023）
- [A Systematic Evaluation of Transient Execution Attacks and Defenses（Canella et al., USENIX Security 2019）](https://ar5iv.arxiv.org/html/1811.05441) —— 攻击分类树与 8 种 mistraining 组合，是后续所有攻击命名的基线框架（2019）
- [Transient-Execution Attacks: A Computer Architect Perspective（ACM Computing Surveys）](https://dlnext.acm.org/doi/full/10.1145/3603619) —— 从微架构视角给出的瞬态执行攻击全家族分类总表（2023）
- [处理器硬件漏洞研究综述（《电子与信息学报》2025）](https://jeit.ac.cn/cn/article/doi/10.11999/JEIT250357?viewType=HTML) —— 中文综述，提供统一的硬件漏洞分类框架与中文术语对照（2025）
- [Spectre on RISC-V Silicon（USENIX Security 2026 官方报告页）](https://www.usenix.org/conference/usenixsecurity26/presentation/gerlach) —— 论文发表信息（会议、分会场、作者署名）的官方出处（2026）
- [Spectre on RISC-V Silicon（论文 PDF, Lukas Gerlach et al., USENIX Security 2026）](https://lukasgerlach.me/publication/2026-speculative-execution-attacks-on-risc-v-silicon/riscv_spectre_sec26.pdf) —— SiFive P550 与 T-Head C910/C920 上四种变体全部命中、338 B/s 泄漏率、fence.i 缓解 46.6x 与 rdtime 2.69x 的实测开销、Zisb 扩展草案，并直接反驳 RISC-V International 2018 年 "已发布硅片不受影响" 的声明（2026）
- [Spectre on RISC-V Silicon 作者自述页（Lukas Gerlach 个人博客, 2026）](https://lukasgerlach.me/blog/2026-spectre-on-riscv-silicon-usenix) —— 作者本人的通俗自述（非正式出版物，来源层级低于同行评审论文，仅作补充）（2026）

#### 厂商官方公告与技术文档

- [Intel: Branch History Injection and Intra-mode BTI 技术文档](https://www.intel.com/content/www/us/en/developer/articles/technical/software-security-guidance/technical-documentation/branch-history-injection.html) —— BHI_CTRL、IPRED_CTRL、RRSBA_DIS 三个控制位，以及 IBHF 指令编码 F3 48 0F 1E F8 在老 CPU 上被解码为 NOP 的关键事实；本文假设四里 Intel 回应 TONTOU 时援引的"既有指引"即此文档（Intel SA-00598）（2025）
- [Intel: 受影响 CPU 合并表（Processors Affected: Consolidated Product CPU Model）](https://www.intel.com/content/www/us/en/developer/topic-technology/software-security-guidance/processors-affected-consolidated-product-cpu-model.html) —— 逐产品、逐 stepping 查证受影响状态的官方入口（2025）
- [Intel: Microarchitectural Data Sampling 技术文档](https://www.intel.com/content/www/us/en/developer/articles/technical/software-security-guidance/technical-documentation/intel-analysis-microarchitectural-data-sampling.html) —— VERW / L1D_FLUSH / MD_CLEAR 三条缓解路径及其触发时机（2019）
- [AMD Return Address Security Bulletin AMD-SB-7005（Inception / CVE-2023-20569）](https://www.amd.com/en/corporate/product-security/bulletin/AMD-SB-7005) —— AMD 官方立场与受影响产品范围，是"是否默认启用 IBPB-on-entry"之争的原始依据（2023）
- [AMD: Technical Guidance for Mitigating Transient Scheduler Attacks](https://www.amd.com/content/dam/amd/en/documents/resources/bulletin/technical-guidance-for-mitigating-transient-scheduler-attacks.pdf) —— TSA 四个 CVE、VERW_CLEAR CPUID 位的判定方法（官方未给出性能百分比数字）（2025）
- [AMD-SB-7061: Safe RET Interrupt Vulnerability](https://www.amd.com/en/resources/product-security/bulletin/amd-sb-7061.html) —— 2026-08-06 发布，影响 Zen 1 至 Zen 4，官方将其定位为 Linux Safe RET 的实现问题而非硬件缺陷（2026）
- [Arm CPU Security Bulletin: Spectre/Meltdown（文档 110280, 版本 3-0）](https://support.arm.com/documentation/110280/3-0/?lang=en) —— 逐核 BHB 清空循环的 K 值（A76/A77=24 …… X3/X4/X925 与 V2/V3=132）、FEAT_SB、CLRBHB、ECBHB 的官方定义（2025）
- [Arm CPU Security Update: Training Solo（文档 110504, 版本 1-0）](https://support.arm.com/documentation/110504/1-0/?lang=en) —— 对 CVE-2024-28956 的官方立场：FEAT_CSV2_3 与 FEAT_CLRBHB 才是正确修复（2025）
- [Apple: About speculative execution vulnerabilities in ARM-based and Intel CPUs（HT208394）](https://support.apple.com/en-us/HT208394) —— "extremely difficult to exploit" 的原始措辞，以及 Safari 缓解对 JetStream 影响 <2.5% 的官方数字（2018）
- [RISC-V International 2018 声明：More Secure World — RISC-V ISA](https://riscv.org/blog/more-secure-world-risc-v-isa/) —— "已发布硅片不受 Spectre 类攻击影响" 的原始声明，后被 SiFive P550 / T-Head C910 实测推翻（2018）
- [Ampere: Hertzbleed 安全公告](https://amperecomputing.com/products/security-bulletins/hertzbleed.html) —— Altra / Altra Max / AmpereOne 受影响的具体产品清单（2022）
- [NVD CVE-2022-35888（Hertzbleed, Ampere）](https://nvd.nist.gov/vuln/detail/cve-2022-35888) —— CVE 编号、CVSS 评分与官方描述条目（2022）
- [HPE: Zenbleed 缓解公告](https://support.hpe.com/hpesc/public/docDisplay?docId=emr_na-a00135009en_us) —— chicken bit 的具体 MSR 写法 `wrmsr 0xc0011029 |= 1<<9`，用于对比微码修复的性能差异（2023）

#### 内核文档与邮件列表

- [Linux 内核 hw-vuln 文档索引](https://docs.kernel.org/admin-guide/hw-vuln/index.html) —— `/sys/devices/system/cpu/vulnerabilities/` 下全部条目的官方清单（2025）
- [Linux 内核：Attack Vector Controls](https://docs.kernel.org/admin-guide/hw-vuln/attack_vector_controls.html) —— 五类攻击面划分与 `mitigations=auto,nosmt` 等参数语义，Linux 6.17+ 引入（2025）
- [Linux 内核：Indirect Target Selection (ITS)](https://docs.kernel.org/admin-guide/hw-vuln/indirect-target-selection.html) —— cacheline 上半对齐 thunk 的实现思路、对所有 guest 默认部署、以及 IPU 2025.1 微码依赖（2025）
- [Linux 内核：MDS](https://docs.kernel.org/admin-guide/hw-vuln/mds.html) —— VERW 微码缓解在内核中的具体触发点（返回用户态 / 进入 guest 等）（2019）
- [Linux 内核：VMSCAPE](https://docs.kernel.org/admin-guide/hw-vuln/vmscape.html) —— 条件 IBPB 策略与受影响 CPU 列表，Linux 6.18+ 引入（2025）
- [Linux 内核：Register File Data Sampling (RFDS)](https://docs.kernel.org/admin-guide/hw-vuln/reg-file-data-sampling.html) —— 受影响 Family_Model 清单与 VERW 触发点（2024）
- [Linux 内核：SRSO（git.kernel.org 永久链接）](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/Documentation/admin-guide/hw-vuln/srso.rst) —— safe RET / IBPB / 微码三档缓解的官方定义与 `srso=` 参数取值（2023）
- [Linux 内核：Page Table Isolation (PTI)](https://www.kernel.org/doc/html/v5.4/x86/pti.html) —— "Moves to CR3 are on the order of a hundred cycles" 的原话、global pages 损失不超过 1% 的估算、以及 PCID 机制的说明（2019）
- [Dave Hansen: [PATCH 00/30] [v3] KAISER（LKML 2017-11）](https://lkml.kernel.org/lkml/20171110193058.BECA7D88@viggo.jf.intel.com/) —— lseek 基准 5.2M / 3.0M / 2.2M 三档数据与 "5% 是个合适的整数……最差约 30%" 的开发者原话（2017）
- [LWN: A page-table isolation update（2018）](https://prod.lwn.net/Articles/752621) —— PTI 成本构成的背景报道与 PCID / ASID 的取舍（2018）
- [Anand K Mistry (Google): [RFC PATCH v2 0/2] x86/speculation: Add finer control for when to issue IBPB（LKML 2021-04-29）](https://lore.kernel.org/linux-kselftest/20210429084410.783998-1-amistry@google.com/) —— ping-pong 延迟 7 µs → 91 µs、按 100 Hz 折算 0.9% 开销、双人视频通话中 IBPB 占 9% CPU（2021）
- [Anand K. Mistry v1 RFC（lkml.org 归档，2021-01-20）](https://lkml.org/lkml/2021/1/20/465) —— 同一主题的早期讨论：Chrome IPC 50,000 次 ping-pong 从 5579.49 ms 退化到 21396 ms（2021）
- [LKML 2018：Linus Torvalds 谈 IBPB / STIBP / IBRS 与 retpoline 取舍](https://lore.kernel.org/r/kvm/50c5d627-8975-184b-b50f-4cc02c5816c5c@intel.com/T/) —— "IBPB 约 4000 周期" 的量级估计与内核社区权衡 retpoline 的直接史料（2018）
- [LKML: x86/speculation/mds: Add mds_clear_cpu_buffers()（2019）](https://lkml.iu.edu/1905.2/00800.html) —— 补丁说明中 VERW 必须使用内存操作数变体 `verw m16` 的关键实现细节（2019）
- [oss-sec: Xen XSA-433 Zenbleed 讨论（2023）](https://seclists.org/oss-sec/2023/q3/112) —— "The microcode fix is far more performant than the chickenbit" 的直接引述（2023）
- [Linux 内核源码 arch/arm64/kernel/proton-pack.c（git.kernel.org 永久链接）](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/arch/arm64/kernel/proton-pack.c) —— 源码中的 BHB 清空循环 K 值清单，以及哪些 Arm 核不在受影响清单内（2025）

#### 实测数据与工具

- [Phoronix: Benchmarking The Performance Impact To AMD Inception Mitigations（2023）](https://www.phoronix.com/review/amd-inception-benchmarks) —— EPYC 7763 上四档缓解的定义，以及"off 档其余缓解保持默认"这一对比口径（2023）
- [OpenBenchmarking 结果 2308112-NE-EPYC7763124](https://openbenchmarking.org/result/2308112-NE-EPYC7763124) —— 上述四档配置的逐项原始基准结果（图表形式，可核对 54% 这一最坏值来自哪几项）（2023）
- [Tom's Hardware: AMD's Inception Fix Causes Up to 54% Performance Drop（2023）](https://www.tomshardware.com/news/amds-inception-fix-causes-up-to-54-performance-drop) —— 最坏档（IBPB）的汇总数字，即本文标题中"掉 54%"的直接出处（2023）
- [Tom's Hardware: Intel Downfall 缓解实测](https://www.tomshardware.com/news/intel-downfall-mitigation-performance-drop-linux) —— Xeon Platinum 8380 上 OSPRay 最高 −34%、i7-1165G7 上 −11%~−39%（2023）
- [Phoronix: AMD Zen 5 Not Affected By Inception/SRSO, mitigations=off Yields No Benefit（2024）](https://www.phoronix.com/review/amd-zen5-mitigations-off) —— 140+ 项基准在 Zen 5 上 `mitigations=off` 无收益，并列出 Zen 5 默认缓解清单（2024）
- [Phoronix: New AMD ERAPS Feature Yields Additional Performance Gains On Zen 5（2024）](https://www.phoronix.com/review/amd-zen5-eraps) —— ERAPS 的语义及其在 Zen 5 上带来的额外性能收益（2024）
- [Phoronix: Attack Vector Controls 合入 Linux 6.17](http://www.phoronix.com/news/Attack-Vector-Controls-6.17) —— 该特性合入主线的时间点与社区定位（2025）
- [The Register: MIT boffins' TONTOU attack（2026-08-07）](https://www.theregister.com/security/2026/08/07/mit-boffins-tontou-attack-slips-through-spectre-defenses-on-intel-and-amd-cpus/) —— 媒体佐证：端到端约 18 分钟的报道口径，以及 Intel / AMD / Arm 三方对 TONTOU 的公开立场（2026）
- [The Register: VMSCAPE（2025-09-11）](https://theregister.com/2025/09/11/vmscape_spectre_vulnerability) —— 32 B/s 泄漏率、772 秒提取密钥，以及约 10% 与约 1% 两档缓解开销（2025）
- [The Register: RISC-V chips susceptible（2026-08-12）](https://www.theregister.com/security/2026/08/12/spectre-rears-its-ugly-head-again-as-researchers-show-some-risc-v-chips-are-susceptible/5286978) —— 338 B/s 的报道口径，以及顺序核（in-order core）不受影响这一关键边界（2026）
- [The Hacker News: New SLAP & FLOP Attacks（2025-01）](https://thehackernews.com/2025/01/new-slap-flop-attacks-expose-apple-m.html) —— SLAP / FLOP 如何利用 Apple LAP / LVP 特性构造新的指针解引用攻击面（2025）
- [SLAP / FLOP 作者站点（predictors.fail）](http://predictors.fail/) —— Georgia Tech 与 Ruhr University Bochum 团队论文的原始出处与复现材料（2025）
- [HKCERT: Hertzbleed](https://www.hkcert.org/tc/security-news/new-hertzbleed-side-channel-attack-affects-intel-amd-cpus) —— Intel / AMD 均不打算发布微码修复的立场，以及 CIRCL +5%、PQCrypto-SIDH +11% 的软件缓解实测（2022）
- [ZDNet: Intel 官方称 SSBD 代价 2–8%（2018）](https://www.zdnet.com/article/new-spectre-variant-4-our-patches-cause-up-to-8-performance-hit-warns-intel) —— SYSmark 2014 SE 总体 4%、SPECint_rate_base2006 上 2%（旧）/ 8%（新）的官方数字（2018）
- [Red Hat: GDS (CVE-2022-40982)](https://access.redhat.com/solutions/7027704) —— "真实向量化应用上为低个位数百分比"的厂商判断，以及 Skylake 上 CLWB 相关损失永久存在这一注意点（2023）
- [Ubuntu: GDS / Downfall](https://ubuntu.com/security/vulnerabilities/gds-downfall) —— 发行版对微码缓解默认开启的处置与 CVE 对应关系（2023）
- [SUSE: Meltdown/Spectre/L1TF 性能影响白皮书](https://documentation.suse.com/sbp/security/html/SBP-Spectre-Meltdown-L1TF/index.html) —— 发行版视角下各缓解开关的选择理由与实测数据（2019）
- [BleepingComputer: Intel BPI（CVE-2024-45332）](https://www.bleepingcomputer.com/news/security/new-intel-cpu-flaws-leak-sensitive-data-from-privileged-memory/) —— 5.6 KB/s、99.8% 准确率，固件缓解 2.7% 与软件缓解 1.6%–8.3% 的媒体口径（2025）
- [Qubes OS QSB-108 / XSA-471（TSA）](https://www.qubes-os.org/news/2025/07/11/qsb-108) —— TSA 仅影响 Zen 3/Zen 4（CPUID family 0x19）的判定与用户侧缓解建议（2025）
- [Spectre & Meltdown Checker（speed47）](https://git.irsamc.ups-tlse.fr/dsanchez/spectre-meltdown-checker/) —— 逐 CVE 给出"是否需要微码 / 是否需要内核 / 性能影响"三栏的自查工具（2025）

结合[分支预测](branch-prediction-guide.html)和[乱序执行](rob-out-of-order-complete-guide.html)两篇文章，区分预测路径的选择、微操作执行与最终退休。
