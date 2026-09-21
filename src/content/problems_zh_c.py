# -*- coding: utf-8 -*-

PROBLEMS_ZH = {
    "loop-unroll-uop-cache": {
        "zh": "前端：循环展开与微指令缓存",
        "one_liner": "计算 LSD / uop cache / L1I 的三道台阶。",
        "bottleneck": "前端取指延迟",
        "desc": [
            "基于前端文章中的“循环展开拐点”实验，已知一个无分支的紧凑循环体在展开 4 次、100 次、3000 次时，其包含的微指令数量会发生巨大变化。",
            "在现代 Intel 核心（如 Skylake/Golden Cove）中，指令交付可能来自三个层级：LSD（通常 64 条微指令）、uop cache（约 1500 条微指令）以及传统的 L1I（32KB）。",
            "请问在这三种展开因子下，主要的微指令提供者（从最少到最多展开）分别是哪个层级？"
        ],
        "prompt": "思考：三种展开因子下的微指令来源分别是？（答案详见解答）",
        "constraints": [],
        "examples": [],
        "report": {
            "summary": "通过不同的循环展开倍数，可以看到前端取指瓶颈在 LSD、uop cache、L1I 之间的逐级后退。",
            "sections": [],
            "keypoints": ["LSD 的容量限制", "uop cache 的命中率"],
            "pitfalls": ["过度展开导致 uop cache miss"]
        }
    },
    "gather-efficiency-threshold": {
        "zh": "SIMD：向量收集（Gather）的效率阈值",
        "one_liner": "评估 gather 划算与否的权衡。",
        "bottleneck": "内存带宽与微指令阻塞",
        "desc": [
            "当你试图向量化一个包含离散内存访问的循环时，编译器可以使用 Gather 指令。",
            "然而，在许多微架构上，一条 Gather 指令会被微代码拆分为多个标量加载。如果缓存未命中严重，它的延迟可能比等价的串行标量加载还要高。"
        ],
        "prompt": "思考：决定 Gather 优化是否值得的最主要条件是什么？",
        "constraints": [],
        "examples": [],
        "report": {
            "summary": "Gather 并非免费的午餐，在纯搬运场景往往表现极差，只有在计算密集型且能掩盖延迟的场景才值得使用。",
            "sections": [],
            "keypoints": ["Gather 微指令拆分代价"],
            "pitfalls": ["纯数据搬运滥用 Gather"]
        }
    },
    "single-bottleneck-rob": {
        "zh": "ROB：单瓶颈前置分析",
        "one_liner": "纯内存受限下并发访存请求数量的瓶颈分析。",
        "bottleneck": "ROB 占用率限制",
        "desc": [
            "作为三重瓶颈分析的前置，我们考察单一瓶颈：假设一个程序仅由互相独立的内存加载指令构成（纯内存瓶颈），且每次都会导致 L1 缓存未命中。",
            "在此场景下，即使 CPU 的 ROB 容量高达 200+，流水线能同时维持的最大并发内存请求数量最可能受限于哪项？"
        ],
        "prompt": "思考：并发内存请求数量受限于何种硬件结构？",
        "constraints": [],
        "examples": [],
        "report": {
            "summary": "单点瓶颈的排查：LFB 是限制未命中加载并发数的实际硬件阀门，在 LFB 满载时，更大的 ROB 也无法提供更多并行度。",
            "sections": [],
            "keypoints": ["Line Fill Buffer 容量"],
            "pitfalls": ["以为大 ROB 就能无限并发访存"]
        }
    },
    "huge-page-benefit": {
        "zh": "TLB：大页（Huge Pages）的收益判定",
        "one_liner": "大页带来的 TLB 命中率收益。",
        "bottleneck": "TLB 命中率与页表遍历",
        "desc": [
            "给定一个应用程序，它的工作集大小为 512MB，并在 512MB 内进行着密集的完全随机访问。",
            "在现代 CPU 中，普通页表通常为 4KB，大页通常为 2MB。",
            "在这种访问模式下，为什么切换到 2MB 大页能带来显著的性能提升？"
        ],
        "prompt": "思考：为何大页能大幅减少 Page Walk 开销？",
        "constraints": [],
        "examples": [],
        "report": {
            "summary": "大规模随机访问是 TLB 的梦魇，使用大页能将表项数缩减 512 倍，有效规避高昂的 Page Walk 成本。",
            "sections": [],
            "keypoints": ["TLB 覆盖范围计算"],
            "pitfalls": ["内存占用变大"]
        }
    }
}
