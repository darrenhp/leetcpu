"""专题、实验任务与教学关联。每个任务按顺序对应 models.js 中的一组参数。"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Lab:
    title: str
    module: str
    reading: str
    tool: str
    problems: str
    question: str
    limits: str
    cases: tuple


LABS = {
    "cache": Lab("Cache 与缓存缺失", "cache", "cache-hierarchy-complete-guide", "mem",
        "cache-set-stride matrix-multiply-tiling row-major-cache-locality streaming-stores",
        "同样读九条缓存行，为什么多跨 64 字节就能全部命中？",
        "按字节寻址，行号取模选组。L2、LLC 分别为 L1 容量的 4、16 倍，采用相同路数与替换策略。各级独立保留副本，按 4、14、44、224 周期估算串行读取总延迟。写回只统计 L1 向下游发送的事务，忽略下游写争用。3C 按等容量全相联 LRU 对照分类，非 LRU 下冲突项还含策略影响。MPKI 假设每次访问对应一条指令。",
        (("组冲突", "看第二轮第一个地址落在哪组。将步长从 4096 改成 4160，比较 L1 命中率。"),
         ("替换策略", "访问同一组，重复触碰最老的一条线，再引入新行。比较 FIFO 和 LRU 的牺牲行。"),
         ("矩阵列遍历", "按列访问行主序矩阵，再按行访问。比较冷缺失数与重用距离。"),
         ("写入流量", "W 前缀表示写入。对比写回、直写，以及写缺失时是否分配。"))),
    "tlb": Lab("TLB 与地址转换", "tlb", "tlb-address-translation-guide", "tlb",
        "huge-page-benefit gather-reorder-cache-clustering",
        "一条加载要先查多少次页表？大页在哪一步节省开销？",
        "使用 48 位虚拟地址和四级页表，页大小决定叶子层。两级 TLB 均为完全相联 LRU。上层页表项可缓存在 16 项 PWC。教学映射将页号异或 5，数据缓存仅跟踪 32 条 64 B 行。嵌套翻译假定每次访存均需完整的第二阶段遍历，不计合并。F 表示该页原先不在内存，计一次缺页并完成映射。X 表示完成跨核失效通知，只展示本核状态。",
        (("TLB 覆盖范围", "观察第二轮 L1 未命中时 STLB 能否接住请求，比较普通页和大页。"),
         ("页表缓存", "连续访问相邻页，比较页表上层项的复用次数。"),
         ("两阶段转换", "比较一次冷加载所需的页表读取次数，留意最终数据地址还需要一次二阶段翻译。"),
         ("缺页与失效", "观察 F 和 X 之后的首次访问，分辨数据命中、翻译缺失与缺页。"))),
    "branch": Lab("分支预测与恢复", "branch", "branch-prediction-guide", "lbr",
        "sort-branch-break-even indirect-targets branchless-score-window stable-partition-branches",
        "预测方向正确，为什么仍会跳到错误的目标？",
        "T/N 为实际方向，可用 0:T:8 指定十进制 PC、方向和目标，C/R 表示调用和返回，返回地址按 PC+4 计算。方向表为两位饱和计数器。简化 TAGE 仅使用 2/4/8 位历史、短标签和最长匹配，不模拟实际分配老化。BTB 直接映射，RAS 深度 4，只有跳转时才计目标预测准确率。表项存储按方向位、历史位、简化标签或 32 位地址估算，不计实现开销。冲刷损失按错误次数乘固定惩罚估算，每项视作一条指令。",
        (("计数器预热", "对比 1 位和 2 位预测器遇到偶发 N 后的恢复过程。"),
         ("全局与局部历史", "两条分支交错时，比较 PC 异或历史与逐 PC 历史的训练速度。"),
         ("混合预测器", "切换 Tournament 和 TAGE，检查选择器与命中的历史长度。"),
         ("BTB 与返回栈", "嵌套调用共用返回指令，比较最近目标和后进先出预测。"))),
    "pipeline": Lab("流水线与冒险", "frontend", "frontend-and-instruction-cache", "asm",
        "loop-unroll-uop-cache bottleneck-triage",
        "一条相关指令在什么时候可以读到前一条的结果？",
        "单发射顺序五级流水线。F 取指、D 译码、E 执行、M 访存、W 写回。允许同周期先写后读。BR 表示已知误预测，在 E 级末清空两个年轻槽位，输入列出正确路径，冲刷后从正确路径重新取指。",
        (("RAW 冒险", "跟踪连续两次读取刚写入寄存器的指令，对比旁路开关。"),
         ("加载后使用", "加载结果在 M 结束才可用，记录 D 级等待周期。"),
         ("分支冲刷", "找到 BR 到达 E 的周期，观察 F 和 D 中的工作如何作废。"),
         ("调度填空", "把独立运算移到加载和消费者之间，观察总周期。"))),
    "ooo": Lab("乱序执行与 ROB", "rob", "rob-out-of-order-complete-guide", "mca",
        "single-bottleneck-rob bottleneck-triage histogram-dependency-chains",
        "长延迟加载阻塞退休时，后面的独立指令还能走多远？",
        "采用 Tomasulo 风格标签唤醒。每周期依次按序退休、广播完成结果、选择就绪指令、重命名入队。R 分配，· 等待，E 执行，W 广播，H 等待退休，C 退休。每类端口每周期接收一条指令，乘法 3 周期、加减和存储 1 周期。所有加载共用设置的延迟，访存按地址检查依赖，同址访问串行。物理寄存器按需分配，旧映射在退休时释放。忽略分支、异常、缓存一致性和总线争用。",
        (("跨过慢加载", "观察独立 MUL 在 ADD 之前完成，并等待最老的加载退休。"),
         ("ROB 填满", "缩小窗口，比较阻塞分配的周期与可并行指令数。"),
         ("寄存器重命名", "同一个架构寄存器连续写入，追踪旧读者持有的物理标签。"),
         ("访存消歧", "对比读相同地址和不同地址时的等待队列与发射顺序。"))),
    "ilp": Lab("依赖链与执行端口", "ilp", "ilp-and-pipeline-complete-guide", "mca",
        "port-pressure recurrence-chains dot-product-eight-accumulators reduction-tree-ilp",
        "增加累加器，何时能把执行端口喂满？",
        "按就绪时间贪心发射，假定所有操作已进入无限窗口。端口可逐周期接受新操作，每条链的下次更新需等待上次结果。只计循环体，不含装载、归约和溢出。",
        (("单链延迟", "增加独立链，比较等待结果与端口闲置。"), ("展开与吞吐", "把链数增至延迟乘端口数，观察稳态吞吐。"),
         ("端口偏置", "限制每组前几条操作只能用 P0，比较总吞吐与 P0 压力。"), ("边际收益", "继续增加展开倍数，判断端口是否已经饱和。"))),
    "memory": Lab("内存并行与 DRAM", "memory", "memory-hierarchy-latency-hiding", "bandwidth",
        "prefetch-distance interleaved-pointer-chasing strided-sum-prefetch numa-first-touch",
        "更多在途请求能否抵消 DRAM 行切换的代价？",
        "时间线仅列出发生事件的周期，两侧按事件序号对照。每项为独立的缓存行请求，重复地址也按新请求计。行号取模分配 bank，每个 bank 的一行含四条线，开放行命中耗时 4 周期，其他访问使用设置的总延迟。每 bank 串行，跨 bank 并行，完成时释放 MSHR。预取只在空闲槽位投递，假设返回的数据始终保留。未模拟共享总线、刷新和真实地址散列。",
        (("MSHR 上限", "增加槽位，检查吞吐是否受到 bank 数限制。"), ("行缓冲命中", "改动步长让请求集中到同一 bank，观察排队。"),
         ("预取距离", "比较预取完成与需求到达的先后，识别太晚的预取。"), ("请求调度", "在同一 bank 的队列里让行命中优先，检查是否牺牲最老请求。"))),
    "coherence": Lab("MESI 与多核一致性", "cache", "memory-order-and-lock-free", "c2c",
        "false-sharing atomic-contention publish-acquire",
        "两个线程没有写同一变量，为什么还会相互失效？",
        "格式为核心号、R/W、字节地址，如 0W8。三个核心使用 64 B 行，总线按序执行，每次操作展示一次稳定态转换。M 修改、E 独占、S 共享、I 无效、O 脏共享所有者。忽略瞬态、替换和网络时延。脏行转发次数不能直接等同于具体 PMU 的 HITM 计数。",
        (("共享读取", "第一次读取得 E，第二个核加入后观察两份副本。"), ("写入失效", "共享者写入时，哪些核心要丢弃副本？"),
         ("伪共享与填充", "比较地址 0 和 8、0 和 64 的写入流量。"), ("脏行转发", "比较 MESI 与 MOESI 中读到其他核脏行后的写回次数。"))),
    "simd": Lab("SIMD 与数据布局", "simd", "simd-vectorization-complete-guide", "asm",
        "vector-tail vector-alignment gather-efficiency-threshold saxpy-auto-vectorize",
        "向量更宽，为什么每次加载触及的缓存行反而更多？",
        "每个通道处理一个 4 B 元素，按实际启用的通道统计地址与 64 B 行。掩码按元素序号循环，尾部无效通道禁止访存。触及行数不等于缺失数，模型不预测 Gather 延迟或频率变化。",
        (("向量宽度", "固定数据量，比较指令批次数。"), ("尾部掩码", "观察第 103 个元素之后的通道。"),
         ("离散 Gather", "比较连续加载与跨行收集的行数。"), ("对齐与过滤", "同时检查首地址偏移与稀疏掩码带来的空槽。"))),
    "performance": Lab("综合性能建模", "rob", "topdown-practice", "profile",
        "perf-diagnosis streaming-stores bottleneck-triage",
        "IPC 下降时，如何用相同工作量判断性能是否改善？",
        "Roofline 按 min(峰值, 带宽 × 强度) 估算。Amdahl 忽略调度开销。Top-Down 使用输入的四类互斥槽位数，依次为退休、错误推测、前端、后端。计数器对比假设同频、同一工作量。所有默认值均为演算数据。",
        (("Roofline", "逐步增加算术强度，找出带宽和计算上限的交点。"), ("Amdahl", "增加核心数，观察加速比与串行比例的关系。"),
         ("Top-Down", "观察后端占比上升时，绝对损失是否也增加。"), ("IPC 与 MPKI", "对照周期和误预测总数，判断哪个版本更快。"))),
}
