# LeetCPU 中文站

[访问站点](https://darrenhp.github.io/leetcpu/) · [题库](https://darrenhp.github.io/leetcpu/problems.html) · [微架构实验室](https://darrenhp.github.io/leetcpu/labs.html) · [性能分析工具](https://darrenhp.github.io/leetcpu/tools.html)

全站 82 页，包含 8 个知识模块、22 道原站编程题、18 道本站分析题和 17 篇扩展阅读。编程题提供中文正确性要求、原文、指标目标、起始代码、参考实现与优化报告。分析题可先独立推导，再展开答案查看验证方法与适用边界。

## 运行

使用 Python 3.12 或更高版本，构建只依赖标准库。在仓库根目录运行以下命令。

```sh
python3 src/build.py
python3 -m http.server 8000 --directory docs
```

访问 <http://localhost:8000/>。直接打开 `docs/index.html` 也能搜索正文、代码和指标，运行全部教学模型。收藏、完成状态、稍后读和最近访问由 localStorage 按站点路径保存，浏览器在 file 模式下可能隔离各页记录。记录不会上传或跨设备同步。

站点使用 GitHub Pages 从 main 的 docs 目录发布。提交源码改动时请一并提交重建的 docs。自定义输出可使用 `python3 src/build.py --out /tmp/leetcpu-preview`，生成器会重建目标目录下的 assets、labs、modules、problems 和 reading 子目录。

## 微架构实验室

10 个专题各含 4 组可编辑的 A/B 对照实验。打开实验后默认显示终点，点击播放可从头回放，支持单步、回退、变速和拖动。直接分享带 #case-2 等片段的链接可以定位预设，自定义参数只留在当前页面。

| 专题 | 主要观察对象 |
| --- | --- |
| [Cache](https://darrenhp.github.io/leetcpu/labs/cache.html) | 三级缓存、替换、写策略、3C 分类和组访问热力图 |
| [TLB](https://darrenhp.github.io/leetcpu/labs/tlb.html) | 虚拟地址、两级 TLB、页表缓存、嵌套转换和失效 |
| [分支预测](https://darrenhp.github.io/leetcpu/labs/branch.html) | 方向预测器、简化 TAGE、BTB 和返回栈 |
| [流水线](https://darrenhp.github.io/leetcpu/labs/pipeline.html) | 旁路、加载相关、冲刷和调度 |
| [乱序执行](https://darrenhp.github.io/leetcpu/labs/ooo.html) | 逐周期执行、依赖图、寄存器映射、发射与退休 |
| 指令级并行 | 依赖链、端口和展开收益 |
| 内存系统 | MSHR、bank、预取与调度 |
| 缓存一致性 | MESI、MOESI、伪共享与写回 |
| SIMD | 向量宽度、尾部、Gather、掩码和对齐 |
| 综合性能 | Roofline、Amdahl、Top-Down 和 IPC / MPKI |

每个专题给出模型假设与简化范围。使用相同输入和模型参数可以重放同一轨迹。浏览器的模拟结果不能替代真实 PMU 计数。

## 性能分析工具

四篇实践指南和 12 个实测主题覆盖 Linux perf、LLVM-MCA、VTune、AMD uProf、Instruments、Cachegrind、ChampSim 等，工具页保留原三个基础计算器的链接。软件依赖和命令按平台选择，运行需要对应硬件与权限。

```sh
cc -O3 -g -fno-omit-frame-pointer src/static/scan.c -o scan
cc -O2 -g -std=c11 -pthread src/static/probe.c -o probe
./scan
./probe linear && ./probe shuffle
./probe share && ./probe pad
```

预期 scan 输出 6584622808884。两个跨页模式输出 2139095040，两个原子计数模式输出 20000000。在线提交与 ChampSim 仿真请使用 [LeetCPU 原站](https://www.leetcpu.com/)。

## 内容维护

| 路径 | 用途 |
| --- | --- |
| `src/build.py` | HTML 生成、Markdown 渲染、全文索引、页面检查 |
| `src/data/` | 原站 problems.json 与 dataset_curriculum.json 快照 |
| `src/content/modules_zh.py` | 中文课程与原站题目映射 |
| `src/content/problems_zh_a.py`、`problems_zh_b.py`、`expected.py` | 原站题面中文整理、优化报告和正确性要求 |
| `src/content/problems_zh_c.py` | 本站分析题、编号、模块和解析 |
| `src/content/reading/` | 扩展阅读 Markdown |
| `src/content/tools.html`、`study.html` | 工具和学习记录页 |
| `src/lab_pages.py`、`src/content/laboratory.py`、`src/content/tool_guides.py` | 实验页面、预设任务、工具指南与关联关系 |
| `src/static/models.js`、`lab-view.js` | 教学模型、配置和统一回放界面 |
| `src/static/` | 样式、浏览器脚本与示例程序 |
| `tools/leetcpu-scraper/` | 原站抓取器和历史输出 |
| `tools/upstream.py` | 对比原站和显式导入快照 |

新增文章可按下列格式创建 Markdown 文件，文件名作为页面 slug。module 使用 modules_zh.py 中的模块 ID，order 较小的文章靠前。文章间使用相对链接并以 .html 结尾。

```markdown
---
title: 文章标题
module: branch
date: 2026-12-18
order: 30
summary: 一句话摘要
tags: [分支预测, 实验]
---

# 文章标题
```

## 原站同步

普通构建只从 src/data 读取原站题库。课程快照用于差异检查，中文模块由 modules_zh.py 维护。新抓取结果不会自动覆盖本地内容。

```sh
python3 tools/upstream.py
python3 tools/leetcpu-scraper/main.py --mode static --outdir /tmp/leetcpu-upstream
python3 tools/upstream.py --from-dir /tmp/leetcpu-upstream
```

第一条命令在线检查，后两条用于抓取并对比本地候选快照。检查发现变化时列出新增、删除或变化字段并返回非零状态。复核候选文件后执行导入。

```sh
python3 tools/upstream.py --from-dir /tmp/leetcpu-upstream --apply
python3 src/build.py
```

导入只写入两份原站快照。请核对变动题目的中文题面、代码解读、正确性翻译和课程映射。如果新增原站题号与本站分析题相撞，修改分析题编号并同步正文中的题号引用，保留 slug 以延续已有链接和学习记录。

## 验证

```sh
python3 -m unittest discover -s tests
python3 tools/leetcpu-scraper/tests/test_js_literal.py
node --check src/static/app.js
node --check src/static/labs.js
node --check src/static/lab-view.js
node --test tests/labs.test.js
```

构建检查重复题号与 slug、缺失翻译、空代码块、空表格、站内链接和锚点。GitHub Actions 在推送和拉取请求时运行测试、编译 C 示例并检查生成产物。每周一北京时间 09:17 和手动运行时还会联网检查上游，差异显示在任务日志中。

## 来源

原站编程题、指标及代码版权归原作者所有。中文讲解、分析题、实践指南和教学实验由本站整理与补充，仅用于学习交流。
