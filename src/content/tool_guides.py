"""Real-machine workflows. Commands are examples, never executed by the site."""
from laboratory import LABS

# slug, title, prerequisites, experiment, reading, primary references
GUIDES = [
    ("profile", "整体瓶颈与热点", "Linux · 安装与内核匹配的 perf（发行版的 linux-tools 或 perf 包）。先运行 perf list 检查事件，使用有采集权限的开发机。",
     """perf stat -r 5 -e cycles,instructions,branches,branch-misses ./scan
perf record -o hot.data -g -- ./scan
perf report --stdio -i hot.data
perf stat --topdown ./scan""",
     "先看总耗时、周期与指令数，再用 Self 样本定位函数。按相同输入比较 -O2 和 -O3，分别报告每元素周期、IPC 和误预测总数。Top-Down 的后端占比上升时，同时比较槽位总量。若 PMU 不支持或计数被复用，缩小事件组，避免把缺失项当成零。",
     {"perf stat":"https://man7.org/linux/man-pages/man1/perf-stat.1.html"}),
    ("mem", "Cache Miss 与加载延迟", "Linux · 安装 perf 和 Valgrind。perf mem 需要硬件支持采样，Cachegrind 可在受支持的架构上模拟指定缓存。",
     """perf mem record -o mem.data -- ./probe shuffle
perf mem report --stdio -i mem.data
valgrind --tool=cachegrind --cache-sim=yes --cachegrind-out-file=cg.out ./probe linear
cg_annotate cg.out""",
     "在 mem report 中按数据源、指令地址和权重找高成本加载。改用 linear 后比较相同访问次数下的耗时。Cachegrind 的 D1mr 与 DLmr 分别统计一级数据读缺失和末级读缺失。模拟器没有完整硬件预取，结果不能直接换算为真实停顿。采样权重也不等于纯 DRAM 延迟。",
     {"perf mem":"https://man7.org/linux/man-pages/man1/perf-mem.1.html","Cachegrind":"https://valgrind.org/docs/manual/cg-manual.html"}),
    ("tlb", "TLB、页表遍历与缺页", "Linux · 使用 perf 和系统自带的 getconf。先查系统基础页大小和本机事件。示例程序以 4096 B 为逻辑块长。",
     """getconf PAGESIZE
perf list | grep -Ei 'dtlb|itlb|walk_completed|walk_active'
perf stat -r 5 -e dTLB-loads,dTLB-load-misses,page-faults ./probe shuffle
perf stat -r 5 -e dTLB-loads,dTLB-load-misses,page-faults ./probe linear""",
     "先按实际支持情况删去不可用事件。两次访问相同字节集合，比较每千次有效加载的翻译缺失。Page Fault 是操作系统事件，一级 DTLB 未命中还可由二级接住。另测本机 page walk 完成数，并核对实际页大小。程序包含初始化，打乱顺序还会改变数据局部性，不能仅凭耗时归因于 TLB。",
     {"事件列表":"https://man7.org/linux/man-pages/man1/perf-list.1.html","perf stat":"https://man7.org/linux/man-pages/man1/perf-stat.1.html"}),
    ("c2c", "伪共享与缓存行争用", "Linux · 安装 perf，确认 CPU 支持 c2c 所需的内存采样。准备两个不同物理核并确认缓存行大小。示例按 64 B 行设计。",
     """perf c2c record -o shared.data -- ./probe share
perf c2c report --stdio -i shared.data
perf c2c record -o padded.data -- ./probe pad
perf c2c report --stdio -i padded.data""",
     "在 Shared Data Cache Line Table 中查找 counters，比较行内偏移、访问线程和可用的 HITM 样本。share 访问相邻计数器，pad 将其拉开 64 B。若竞争仍高，先判断两线程是否在写同一地址，再核对调度位置、采样量和实际行长。HITM 不能单独证明伪共享。",
     {"perf c2c":"https://man7.org/linux/man-pages/man1/perf-c2c.1.html"}),
    ("lbr", "分支失误与控制流", "Linux · 安装 perf。分支栈需要硬件支持，Intel PT 还需要相应的 Intel 处理器、内核和追踪权限。后两行仅在 perf list 显示 intel_pt 时运行。",
     """perf stat -e branches,branch-misses ./scan
perf record -o lbr.data -e cycles:u -j any,u -- ./scan
perf report --stdio -i lbr.data --branch-history
perf record -o pt.data -e intel_pt//u -- ./scan
perf script -i pt.data --itrace=b | head -80""",
     "先对比标量与优化版本的分支总数和失误率，再用 LBR 观察热点跳转的来源和目的。PT 用来重建执行路径，不能直接读出预测器计数器。若数据条件变成了掩码运算，变化可能来自循环回边。追踪文件可能很大，优先选择短输入。",
     {"分支栈":"https://man7.org/linux/man-pages/man1/perf-record.1.html","Intel PT":"https://man7.org/linux/man-pages/man1/perf-intel-pt.1.html"}),
    ("mca", "乱序执行与端口压力", "Linux 或 macOS · 安装 LLVM 工具包并将 bin 加入 PATH。以下片段选用 x86-64 Skylake 模型，需 LLVM 包含 x86 后端。uops.info 可以直接在浏览器查询。",
     """printf '%s\\n' 'addq %rax, %rbx' 'addq %rcx, %rbx' > chain.s
printf '%s\\n' 'addq %rax, %rbx' 'addq %rcx, %rdx' > split.s
llvm-mca -mtriple=x86_64 -mcpu=skylake -iterations=12 -timeline -resource-pressure chain.s
llvm-mca -mtriple=x86_64 -mcpu=skylake -iterations=12 -timeline -resource-pressure split.s""",
     "先看 Timeline 中第二条指令何时可以执行，再查 Resource pressure 和 Total Cycles。两个片段分别模拟一条与两条累加链，后者若要得到同一归约结果，还需初始化并合并。Block RThroughput 不包含全部跨迭代依赖。用 uops.info 查对应架构与操作数形式的延迟，别把模型时间线当作真实 ROB 追踪。",
     {"LLVM-MCA":"https://llvm.org/docs/CommandGuide/llvm-mca.html","uops.info":"https://uops.info/"}),
    ("asm", "汇编、向量化与流水线", "Linux · 安装 GCC 与 GNU binutils。其他平台可在 Compiler Explorer 粘贴 scan 函数，选择相同编译器和目标架构。",
     """gcc -O3 -g -fopt-info-vec-all=vec.log scan.c -o scan
gcc -O3 -g -fno-tree-vectorize scan.c -o scalar
objdump -d -S --disassemble=scan ./scan
objdump -d -S --disassemble=scan ./scalar
./scan && ./scalar""",
     "对照循环回边、指针增量、掩码、扩宽归约与尾部。对照版也可能由编译器消除条件跳转。检查真实热点是否是被特化的函数，再用 perf stat 验证每元素周期。向量寄存器的出现不足以证明吞吐提高。",
     {"Compiler Explorer":"https://godbolt.org/","GNU objdump":"https://sourceware.org/binutils/docs/binutils/objdump.html"}),
    ("bandwidth", "内存带宽与 NUMA", "Linux · 用发行版软件包或项目源码安装 LIKWID、STREAM。Intel PCM 仅适用于支持的 Intel 平台。将 stream.c 放到当前目录，检查可用内存和可绑定核心。下例三个数组合计约 480 MB。",
     """gcc -O3 -fopenmp -DSTREAM_ARRAY_SIZE=20000000 stream.c -o stream
OMP_NUM_THREADS=1 ./stream
OMP_NUM_THREADS=4 ./stream
likwid-perfctr -a
OMP_NUM_THREADS=1 likwid-perfctr -C 0 -g MEM ./stream
pcm-memory 1""",
     "核 0 和 MEM 组需按本机修改。在另一终端开启 pcm-memory，运行足够长的负载后按 Ctrl+C 停止采样。以 STREAM Triad 为参照，比较单线程与多线程的有效 GB/s 和控制器读写量。工作集需明显大于 LLC。控制器统计包含其他进程与写分配流量，短于采样窗口的程序会被稀释。",
     {"Intel PCM":"https://github.com/intel/pcm","STREAM":"https://www.cs.virginia.edu/stream/","LIKWID":"https://github.com/RRZE-HPC/likwid/wiki/likwid-perfctr"}),
    ("vendor", "Intel VTune 与 AMD uProf", "在支持的 Linux 机器上安装对应厂商的分析套件，加载环境变量，确认驱动和采样权限。根据实际平台选择一行。",
     """vtune -collect memory-access -result-dir vtune-shuffle -- ./probe shuffle
AMDuProfCLI profile --config hotspots -g --detail -o uprof-shuffle ./probe shuffle""",
     "在 Intel 平台从 Memory Access 查看内存层次和 NUMA，在 AMD 平台从 Hotspots 调用栈定位耗时函数。将参数和输出目录都改为 linear 后重测。热点采样只说明哪段代码消耗时间，进一步归因需要同平台事件。不要跨厂商直接比较同名事件的绝对数值。",
     {"VTune":"https://www.intel.com/content/www/us/en/docs/vtune-profiler/user-guide/2026-1/run-memory-access-analysis-command-line.html","AMD uProf":"https://docs.amd.com/r/en-US/68658-uProf-getting-started-guide/Hotspots-Analysis-Using-AMD-uProf-CLI"}),
    ("trace", "eBPF 与调度采样", "Linux · 安装 bpftrace，并确认内核 BPF 支持和授权。第一个终端启动采样，第二个终端重复运行带调试符号的 scan，完成后 Ctrl+C 输出聚合结果。",
     """bpftrace -e 'profile:hz:99 /comm == "scan"/ { @[ustack] = count(); }'""",
     "按用户栈样本数找最常见的路径。分别编译 -O2 和 -O3 为 scan 做两轮采集，保持编译器参数中的帧指针选项。进程名过滤可能混入同名任务，短进程也可能没有样本。这里观察运行中的栈，不能据此推断阻塞时间。",
     {"bpftrace":"https://bpftrace.org/one-liners"}),
    ("apple", "Apple Silicon 与 Instruments", "macOS · 安装完整 Xcode，确认 xcrun 能找到 xctrace。使用 clang -O3 -g scan.c -o scan 构建原生程序。",
     """xcrun xctrace list templates
xcrun xctrace record --template 'Time Profiler' --output scan.trace --launch -- ./scan
open scan.trace""",
     "在 Call Tree 检查 Weight 和 Self Weight，展开 scan 调用者。以 -O2 重新编译并改用另一输出文件，比较相同工作量的耗时和热点。过短时增大两版 ROUNDS，重新核对结果。硬件计数器模板以当前机器列出的项目为准，Time Profiler 无法直接展示 ROB 占用。",
     {"Instruments":"https://developer.apple.com/documentation/Xcode/analyzing-cpu-profiles-with-call-tree-views"}),
    ("simulation", "ChampSim 与 gem5", "在两个项目各自的源码根目录运行。ChampSim 按 README 安装子模块、vcpkg 依赖并准备同格式 trace。gem5 按版本安装编译依赖和 SCons，以下使用包含 simple.py 的版本。",
     """./config.sh champsim_config.json
make
bin/champsim --warmup-instructions 200000 --simulation-instructions 500000 sample.champsimtrace.xz
# 切换到 gem5 源码根目录
scons build/ALL/gem5.opt -j 2
build/ALL/gem5.opt configs/learning_gem5/part1/simple.py""",
     "将 sample 文件换成实际轨迹。固定 trace 和预热长度，只改 L1D 路数后重新构建，比较 IPC 和缺失数。gem5 先用示例检查 m5out/stats.txt，再配置缓存和乱序 CPU。简单示例只验证环境，无法代表乱序核心。两套模拟器的时钟、输入和 CPU 定义不同。",
     {"ChampSim":"https://github.com/ChampSim/ChampSim","gem5":"https://www.gem5.org/getting_started/"})
]
TOPICS = {slug: title for slug, title, *_ in GUIDES}


def tool_body(template, codeblock):
    sections = []
    for slug, title, setup, command, interpretation, refs in GUIDES:
        links = "".join(f'<a href="{url}">{label} ↗</a>' for label, url in refs.items())
        labs = "".join(f'<a href="labs/{key}.html">{lab.title}</a>'
                       for key, lab in LABS.items() if lab.tool == slug)
        sections.append(f"""<section class="tool-guide" id="{slug}">
<h2>{title}</h2><p>{setup}</p>{codeblock("Shell", command)}
<p><b>怎么看结果　</b>{interpretation}</p><div class="lab-links">{labs}{links}</div></section>""")
    nav = "".join(f'<a href="#{k}">{v}</a>' for k, v in TOPICS.items())
    return template.replace("<!-- GUIDES -->", f'<nav class="lab-links">{nav}</nav>' + "".join(sections))
