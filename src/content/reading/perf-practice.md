---
title: "Linux perf：从整段计数到热点指令"
module: "rob"
date: "2026-12-18"
order: 21
summary: "用 perf stat、record、report 和 annotate 验证一次优化，区分事件总量、密度与采样占比。"
tags: ["Linux","perf","PMU","FlameGraph"]
---

# Linux perf：从整段计数到热点指令

程序跑得慢，先确定慢了多少，再查时间集中在哪里。本文使用 Linux 用户态原生程序。macOS 可通过 Instruments 的 Time Profiler 查看热点，事件名称和权限机制与 Linux 不同。

## 1. 建立测量基线

从[工具页](../tools.html)下载 scan.c，按[基准测试指南](benchmark-practice.html)检查输出。下列命令从当前目录运行。先看本机支持哪些事件，再以较小的事件组开始。

```sh
gcc -O3 -g -fno-omit-frame-pointer scan.c -o scan
./scan
perf --version
perf list
perf stat -r 5 -e cycles:u,instructions:u ./scan
perf stat -r 5 -e branches:u,branch-misses:u ./scan
```

`:u` 限定用户态，进程耗时仍会受到调度和系统调用影响。`-r 5` 会重新执行五次。若提示权限不足，查看当前系统对性能计数器的授权，使用获准的开发机。虚拟机可能没有透传 PMU，遇到 `<not supported>` 时不能把缺失事件记为零。

## 2. 看清每个分母

假设一次测量得到 6 亿周期、12 亿条退休指令、2 亿次分支、600 万次分支误预测。这是演算数据。IPC 为 12/6 = 2。分支误预测率为 600 万 / 2 亿 = 3%。Branch MPKI 为 1000 × 600 万 / 12 亿 = 5。

在本例的工作量下，6 亿周期相当于每访问一个元素约 2.24 周期，包含初始化。若 B 消除了大量指令，分支误预测绝对数和 MPKI 可能反向变化。试算[第 40 题](../problems/perf-diagnosis.html)。需要同一时段的比值时，可用 `perf stat -e '{cycles:u,instructions:u}' ./scan` 请求事件组，确认能同时调度。

计数旁的运行时间百分比显著低于 100% 时，硬件资源可能被多个事件轮用。若程序分阶段运行，按时间缩放的估计可能有偏。减少事件数，分组重复，并核对各次工作量。混合架构上固定同一核类型，避免直接合并不同 PMU 的数据。

## 3. 从热点函数走到指令

```sh
perf record -e cycles:u -g -o scan.data ./scan
perf report --stdio -i scan.data
perf annotate --stdio -i scan.data -s scan
```

record 按周期事件采样，report 汇总样本，annotate 对照机器码。先看 Self 占比判断函数本身的热点，再看 Children 追踪调用关系。若出现 `scan.constprop.0` 等克隆，按 report 中的实际符号查询。调用栈不完整时，可试用 `--call-graph dwarf` 并评估额外开销。

样本落在加法指令上，可能是前面的加载迟迟未返回。采样存在偏移，不能用一条指令上的样本数直接推导它的延迟。结合[反汇编](assembly-practice.html)查看循环依赖，再用[Top-Down](topdown-practice.html)缩小范围。

## 4. 用火焰图区分调用路径

如果机器已安装 Brendan Gregg 的 [FlameGraph 脚本](https://github.com/brendangregg/FlameGraph) 并加入 PATH，可在同一目录执行以下命令。

```sh
perf script -i scan.data | stackcollapse-perf.pl > scan.folded
flamegraph.pl scan.folded > scan.svg
```

从底部调用者向上看，宽度与样本量相关，横轴不表示执行时间线。若两个入口都调用同一个热点函数，分别考虑调用频率和每次成本。优化后用原命令复测绝对时间，单看热点占比可能误判。

命令细节参见 [perf stat](https://man7.org/linux/man-pages/man1/perf-stat.1.html)、[perf record](https://man7.org/linux/man-pages/man1/perf-record.1.html) 与 [perf annotate](https://man7.org/linux/man-pages/man1/perf-annotate.1.html) 手册。
