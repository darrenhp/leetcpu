---
title: "Top-Down：用流水线槽位定位瓶颈"
module: "rob"
date: "2026-12-18"
order: 22
summary: "从四类槽位比例出发，区分错误推测、前端供给和后端压力，用反例校验归因。"
tags: ["Top-Down","TMA","Intel","PMU"]
---

# Top-Down：用流水线槽位定位瓶颈

假设优化后程序的后端受限比例从 40% 升到 60%，你会撤销改动吗？要回答这个问题，先弄清楚百分比的分母。本文按 Intel Top-Down 方法介绍第一级诊断，其他架构请使用对应厂商的指标定义。

## 1. 什么是槽位

把流水线每周期可提供给微操作的位置称为槽位。在一个假想的四宽模型中，100 个有效周期提供 400 个槽位。单条机器指令可能对应多个微操作，所以把 IPC 除以 4 不能得到退休槽位比例。

| 一级指标 | 该类槽位说明什么 | 下一步检查 |
| --- | --- | --- |
| Retiring | 被最终退休的操作利用 | 工作量、冗余指令、向量宽度 |
| Bad Speculation | 错误路径和恢复等损失 | 分支失误、机器清空 |
| Frontend Bound | 后端能接收，前端供给不足 | 指令缓存、取指延迟、译码带宽 |
| Backend Bound | 后端资源限制了推进 | 内存层次、执行端口、依赖链 |

四类在同一统计口径下合计约 100%。它们给出资源利用的方向，不能直接当作四段互不重叠的墙钟时间。高 Retiring 也可能来自大量没有必要的工作。

## 2. 先确认平台支持

先按 [perf 指南](perf-practice.html)编译 scan.c 并确认热点。在支持该选项及对应 PMU 的 Linux 机器上执行以下命令。

```sh
perf list | grep -Ei 'topdown|tma_|slots'
perf stat --topdown ./scan
```

perf 版本、处理器型号和 SMT 状态会影响可用级别和统计范围。部分平台要求整核或系统级采集。若无法隔离其他线程贡献，不要将整核指标当作当前进程的值。若没有可用事件，回到通用计数器和热点分析，避免用固定公式拼出缺失的四项比例。见 [perf stat 手册](https://man7.org/linux/man-pages/man1/perf-stat.1.html)。

## 3. 从占比回到绝对量

假设同一核心、同一线程、相同工作量，A 使用 10 亿个槽位，后端受限占 40%，B 使用 5 亿个槽位，后端受限占 60%。换算得 4 亿与 3 亿，后端受限槽位绝对量下降了 25%。其他开销缩减得更快，于是剩余部分的占比变高。

这组演算无法证明带宽已经饱和。若可获得二级指标，先区分 Memory Bound 与 Core Bound。前者再看缓存层级、访存并发和带宽，后者再看依赖与端口。对照[执行端口练习](../problems/port-pressure.html)，试着列出达到吞吐下界所需的指令安排。

## 4. 为 scan 设计一次反证

- 怀疑错误推测时，先按[汇编指南](assembly-practice.html)检查是否保留数据相关跳转。若主循环用掩码计算，就应检查其他分支。可将相同数组排序后在独立计时区间重测，排序本身要单独记账。
- 怀疑前端时，改变展开倍数并对照热点代码字节数、前端指标与每元素周期。若变化集中在寄存器溢出，回到后端检查。
- 怀疑带宽时，固定线程数，改变数组规模，按实际传输量与[Roofline 模型](../tools.html#roof)比较。若吞吐明显低于可持续带宽，继续排查延迟和并行度。

每次只改变一个因素，复核校验和、耗时和目标指标。完整指标树及解释见 [Intel Top-Down Microarchitecture Analysis Method](https://www.intel.com/content/www/us/en/docs/vtune-profiler/cookbook/2024-0/top-down-microarchitecture-analysis-method.html)。
