---
title: "从 C 到汇编：判断分支和向量化是否生效"
module: "simd"
date: "2026-12-18"
order: 23
summary: "把 GCC 和 Clang 的优化报告与最终机器码对照，识别数据相关跳转、向量归约与尾部路径。"
tags: ["GCC","Clang","objdump","SIMD"]
---

# 从 C 到汇编：判断分支和向量化是否生效

[scan.c](../assets/scan.c) 的热点只有一句 `if (a[i] >= threshold) sum += a[i];`。源码写了 if，机器执行时就一定要预测这个条件吗？用下面的办法分清循环控制、数据选择和边界处理。

## 1. 保留编译证据

在 Linux 上用 GCC 编译一个允许向量化的版本，再编译一个关闭树级循环与 SLP 向量化的对照版本。先核对两者都输出 `6584622808884`。

```sh
gcc -O3 -g -fopt-info-vec-all=vec.log scan.c -o scan
gcc -O3 -g -fno-tree-loop-vectorize -fno-tree-slp-vectorize scan.c -o scalar
./scan
./scalar
cat vec.log
objdump -d -S --disassemble=scan ./scan
objdump -d -S --disassemble=scan ./scalar
```

Clang 可用 `clang -O3 -g -Rpass=loop-vectorize -Rpass-missed=loop-vectorize -Rpass-analysis=loop-vectorize scan.c -o scan-clang`。报告里可能同时出现成功和失败的尝试。按文件行号找到 scan 内的循环，区分初始化循环、外层调用和真正的扫描。

若符号被特化，先用 `nm -n ./scan | grep scan` 列出候选，再结合 [perf report](perf-practice.html) 定位实际执行的版本。`-S` 产生的编译期汇编适合学习，链接后的二进制更接近最终运行路径。

## 2. 沿循环回边读指令

下面是 x86-64 Intel 语法的手写示意。假定 rdi 指向当前元素、rsi 指向结尾、edx 保存阈值、rcx 保存总和，入口已处理空数组。GNU objdump 在 x86 上可加 `-Mintel` 选项。

```asm
loop_body:
    mov eax, DWORD PTR [rdi]
    cmp eax, edx
    jb skip
    add rcx, rax
skip:
    add rdi, 4
    cmp rdi, rsi
    jne loop_body
```

从最后一条向后跳转的 jne 找回循环头。jb 按无符号比较结果跳过累加，依赖输入数据。jne 看指针是否到达末尾，它与数组中有多少元素超过阈值没有直接关系。若比较结果改为驱动条件移动或掩码，数据相关分支就可能消失，循环回边仍在。关闭向量化不保证编译器保留 jb。

## 3. 找到向量主循环与尾部

读取一次迭代的指针增量，再结合展开份数计算每轮处理几个元素。比如每轮前进 32 字节，对 4 字节元素就是 8 个。观察是否出现并行比较、按位选择、扩宽和向量累加，最后有没有把多条通道合并成一个总和。只看到向量寄存器不足以证明多元素并行。

通用函数的 n 不一定能整除向量宽度。检查主循环之后走向标量代码还是掩码访存，并验证长度小于一个向量时的路径。试做[尾部边界题](../problems/vector-tail.html)。示例程序传入固定的 2²⁰，特化版本可能直接省去余数路径。

## 4. 编译成功之后如何验收

对两个版本分别统计耗时、每元素周期和分支失误总数。如果退休指令下降却没变快，用[Top-Down 指南](topdown-practice.html)检查内存和执行资源。若关闭向量化后结果不同，先核对整数扩宽、尾部和越界，再谈性能。

也可以在 [Compiler Explorer](https://godbolt.org/) 单独粘贴公开的 scan 函数及头文件，固定编译器和目标 ISA 对照。选项说明见 [GCC 优化报告](https://gcc.gnu.org/onlinedocs/gcc/Developer-Options.html)、[Clang 用户手册](https://clang.llvm.org/docs/UsersManual.html) 和 [GNU objdump](https://sourceware.org/binutils/docs/binutils/objdump.html)。
