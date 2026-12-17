/* 确定性教学模型。配置由表单和 Node 测试共用，帧中只保留展示所需的快照。 */
const LabModels = (() => {
  "use strict";
  const models = {};
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const round = (x) => +x.toFixed(3);
  const percent = (n, d) => round((n * 100) / (d || 1)) + "%";
  const hex = (n) => "0x" + n.toString(16).toUpperCase();
  const number = (label, initial, min, max, step = 1) => ({ label, initial, min, max, step });
  const choice = (label, ...items) => ({ label, initial: items[0], items });
  const input = (label, initial) => ({ label, initial });
  function define(id, fields, cases, run) {
    const base = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.initial]));
    const presets = cases.map(([a, b]) => [
      { ...base, ...a },
      { ...base, ...a, ...b },
    ]);
    models[id] = { fields, presets, run };
  }
  function tokens(s, re, limit = 128) {
    const parts = s
      .trim()
      .toUpperCase()
      .split(/[\s,，;；]+/);
    if (parts.length > limit || !parts.every((t) => re.test(t)))
      throw Error("检查输入格式，最多 " + limit + " 项");
    return parts;
  }
  function lru(entries, key, capacity) {
    const pos = entries.indexOf(key);
    if (pos >= 0) entries.splice(pos, 1);
    entries.unshift(key);
    if (entries.length > capacity) entries.pop();
    return pos >= 0;
  }
  // Cache sets keep insertion order separately from tree-PLRU direction bits.
  function hierarchy(c, scale) {
    const sets = new Map();
    const count = (c.kib * 1024 * scale) / c.line / c.ways;
    let seed = 73;
    return (line, write, allocate = true) => {
      const group = line % count;
      if (!sets.has(group)) sets.set(group, { slots: range(c.ways).map(() => null), order: [], bits: [] });
      const { slots, order, bits } = sets.get(group);
      let way = slots.findIndex((e) => e?.line === line);
      const hit = way >= 0;
      let victim;
      if (hit || allocate) {
        if (!hit) {
          way = slots.indexOf(null);
          if (way < 0) {
            way = order[0];
            if (c.policy === "Random") {
              seed = (seed * 16807) % 2147483647;
              way = seed % c.ways;
            }
            if (c.policy === "PLRU") {
              let node = 0;
              while (node < c.ways - 1) node = 2 * node + 1 + (bits[node] || 0);
              way = node - c.ways + 1;
            }
          }
          victim = slots[way];
          slots[way] = { line, dirty: false };
        }
        if (write) slots[way].dirty = true;
        if (!hit || c.policy === "LRU") {
          if (order.includes(way)) order.splice(order.indexOf(way), 1);
          order.push(way);
        }
        for (let i = way + c.ways - 1; i > 0; i = Math.floor((i - 1) / 2))
          bits[Math.floor((i - 1) / 2)] = i % 2;
      }
      return {
        group,
        hit,
        victim,
        tag: Math.floor(line / count),
        count,
        slots: slots.map((e, i) => "W" + i + " " + (e ? hex(e.line) + (e.dirty ? " *" : "") : "—")),
      };
    };
  }
  define(
    "cache",
    {
      mode: choice("序列", "跨步", "顺序", "随机", "矩阵列", "矩阵行", "自定义"),
      kib: choice("L1 KiB", 32, 4, 8, 16, 64),
      ways: choice("路数", 8, 1, 2, 4, 16),
      line: choice("行长 B", 64, 32, 128),
      policy: choice("替换", "LRU", "FIFO", "PLRU", "Random"),
      writes: choice("写命中", "写回", "直写"),
      allocate: choice("写缺失", "分配", "绕过"),
      stride: number("步长 / 行距 B", 4096, 1, 1048576),
      n: number("每轮次数 / 矩阵边长", 9, 1, 256),
      repeat: number("轮数", 2, 1, 4),
      trace: input("自定义字节地址，R/W 可选", "0 4096 0 8192 0"),
    },
    [
      [{}, { stride: 4160 }],
      [{ mode: "自定义", kib: 4, ways: 2, trace: "0 2048 0 4096 0" }, { policy: "FIFO" }],
      [{ mode: "矩阵列", n: 16 }, { mode: "矩阵行" }],
      [{ mode: "自定义", trace: "W0 W4 W8 W64 W0 W128" }, { writes: "直写" }],
    ],
    (c) => {
      const matrix = c.mode.startsWith("矩阵");
      if (matrix && (c.n > 16 || c.stride < c.n * 4)) throw Error("矩阵边长至多 16，行距至少为边长 × 4 字节");
      let seed = 37;
      const seq =
        c.mode === "自定义"
          ? tokens(c.trace, /^[RW]?(?:0X[0-9A-F]{1,10}|\d{1,12})$/)
          : range(matrix ? c.n * c.n : c.n).map((i) => {
              let addr = i * c.stride;
              if (matrix) {
                const a = i % c.n,
                  b = Math.floor(i / c.n);
                addr = c.mode === "矩阵列" ? a * c.stride + b * 4 : b * c.stride + a * 4;
              } else if (c.mode === "顺序") addr = i * 4;
              else if (c.mode === "随机") addr = ((seed = (seed * 16807) % 2147483647) % c.n) * c.stride;
              return String(addr);
            });
      const levels = [1, 4, 16].map((k) => hierarchy(c, k));
      const seen = new Set(),
        shadow = [],
        visits = new Map();
      const hits = [0, 0, 0, 0],
        miss = [0, 0, 0];
      let traffic = 0,
        total = 0;
      return range(seq.length * c.repeat).map((i) => {
        const access = seq[i % seq.length],
          write = access.startsWith("W");
        const addr = Number(access.replace(/^[RW]/, "")),
          line = Math.floor(addr / c.line);
        const bypass = write && c.allocate === "绕过";
        const first = levels[0](line, write && c.writes === "写回", !bypass);
        const fa = lru(shadow, line, (c.kib * 1024) / c.line);
        let level = 0,
          type = "命中";
        if (!first.hit) {
          level = 1;
          while (level < 3 && !levels[level](line, false, !bypass).hit) level++;
          const kind = !seen.has(line) ? 0 : fa ? 1 : 2;
          miss[kind]++;
          type = ["冷缺失", "冲突 / 策略", "容量"][kind];
        }
        seen.add(line);
        if (first.victim?.dirty || (write && (c.writes === "直写" || (bypass && !first.hit)))) traffic++;
        hits[level]++;
        total += [4, 14, 44, 224][level];
        const n = i + 1,
          g = first.group;
        visits.set(g, (visits.get(g) || 0) + 1);
        return {
          event: `第 ${Math.floor(i / seq.length) + 1} 轮 · ${write ? "写" : "读"} ${hex(addr)} · ${type} → ${["L1", "L2", "LLC", "DRAM"][level]}`,
          stats: {
            "L1 命中": percent(hits[0], n),
            AMAT: round(total / n),
            "L1 MPKI": round(((n - hits[0]) * 1000) / n),
            下游写: traffic,
          },
          flow: ["L1", "L2", "LLC", "DRAM"].map((x, j) => x + " " + hits[j]),
          active: level,
          rows: [
            ["Tag / Index / Offset", `${hex(first.tag)} / ${g} / ${addr % c.line}`],
            ["Index / Offset 位数", Math.log2(first.count) + " / " + Math.log2(c.line)],
            [
              "L2 / LLC 局部命中率",
              [1, 2]
                .map((j) => {
                  const requests = hits.slice(j).reduce((a, b) => a + b);
                  return requests ? percent(hits[j], requests) : "—";
                })
                .join(" / "),
            ],
            ["冷 / 冲突 / 容量", miss.join(" / ")],
            ["替换行", first.victim ? hex(first.victim.line) : "—"],
          ],
          bank: `组 ${g} / 共 ${first.count} 组 · 行号，* 为脏行`,
          cells: first.slots,
          heat: Array.from(visits.entries()).slice(0, 32),
          value: hits[0] / n,
        };
      });
    },
  );

  define(
    "tlb",
    {
      page: choice("页大小", 4096, 2097152, 1073741824),
      l1: number("L1 项数", 4, 1, 128),
      l2: number("STLB 项数", 8, 1, 256),
      pwc: choice("页表缓存", "启用", "关闭"),
      nested: choice("翻译", "单阶段", "两阶段"),
      trace: input(
        "虚拟字节地址，F 缺页，X 失效",
        "0 4096 8192 12288 16384 20480 0 4096 8192 12288 16384 20480",
      ),
    },
    [
      [{}, { page: 2097152 }],
      [{ pwc: "关闭" }, { pwc: "启用" }],
      [{ nested: "两阶段" }, { nested: "单阶段" }],
      [{ trace: "0 F4096 8192 0 4096 X0 0 4096" }, { pwc: "关闭" }],
    ],
    (c) => {
      const small = [],
        large = [],
        pwc = [],
        data = [];
      let misses = 0,
        walks = 0,
        reads = 0,
        faults = 0,
        refs = 0,
        cacheHits = 0;
      const bits = Math.log2(c.page),
        depth = (48 - bits) / 9;
      return tokens(c.trace, /^[FX]?(?:0X[0-9A-F]{1,12}|\d{1,14})$/).map((t) => {
        const addr = Number(t.replace(/^[FX]/, "")),
          vpn = Math.floor(addr / c.page),
          offset = addr % c.page;
        if (addr >= 2 ** 48) throw Error("地址超出 48 位范围");
        const invalid = t.startsWith("X"),
          fault = t.startsWith("F");
        const indices = range(depth).map((i) => Math.floor(addr / 2 ** (39 - 9 * i)) % 512);
        const path = [];
        let count = 0,
          hit = false;
        if (invalid || fault) {
          for (const a of [small, large]) if (a.includes(vpn)) a.splice(a.indexOf(vpn), 1);
          pwc.length = 0;
        }
        const pa = (Math.floor(vpn / 8) * 8 + ((vpn % 8) ^ 5)) * c.page + offset;
        if (!invalid) {
          refs++;
          if (fault) faults++;
          if (!lru(small, vpn, c.l1)) {
            misses++;
            if (!lru(large, vpn, c.l2)) {
              walks++;
              indices.forEach((v, i) => {
                const cached =
                  i < depth - 1 && c.pwc === "启用" && lru(pwc, indices.slice(0, i + 1).join("."), 16);
                path.push(["PML4", "PDPT", "PD", "PT"][i] + "[" + v + "] " + (cached ? "PWC" : "读"));
                if (!cached) count++;
              });
              if (c.nested === "两阶段") count += (count + 1) * depth;
              reads += count;
            }
          } else hit = true;
        }
        const cached = !invalid && lru(data, Math.floor(pa / 64), 32);
        if (cached) cacheHits++;
        return {
          event:
            hex(addr) +
            " · " +
            (invalid
              ? "Shootdown 完成"
              : (fault ? "缺页处理后 · " : "") + (hit ? "L1 命中" : path.length ? "遍历页表" : "STLB 命中")),
          stats: { "L1 缺失": misses, "Page Walk": walks, 页表读取: reads, 缺页: faults },
          flow: ["L1 TLB", "STLB", ...path],
          active: invalid ? -1 : hit ? 0 : 1 + path.length,
          rows: [
            ["VPN / Offset", hex(vpn) + " / " + hex(offset)],
            ["分级索引", indices.join(" → ")],
            [
              "VA 二进制",
              indices
                .map((v) => v.toString(2).padStart(9, "0"))
                .concat(offset.toString(2).padStart(bits, "0"))
                .join(" · "),
            ],
            ["物理地址", invalid ? "—" : hex(pa)],
            ["本次页表读取", count],
            ["数据缓存", invalid ? "—" : cached ? "命中" : "未命中"],
            ["累计数据命中", cacheHits],
            ["STLB 最近页", large.slice(0, 12).map(hex).join(" ") || "—"],
          ],
          bank: "L1 TLB · 最近使用在前",
          cells: small.map(hex),
          value: misses / (refs || 1),
        };
      });
    },
  );

  const predictors = ["Bimodal", "1 位", "静态 N", "GShare", "Local", "Tournament", "TAGE", "BTB", "RAS"];
  const update = (v, t) => Math.max(0, Math.min(3, v + (t ? 1 : -1)));
  define(
    "branch",
    {
      predictor: choice("预测器", ...predictors),
      size: choice("表项数", 16, 4, 8, 32, 64),
      penalty: number("冲刷周期", 12, 1, 60),
      sequence: input("分支序列", "TTTNTTTNTTTN"),
    },
    [
      [{ predictor: "1 位" }, { predictor: "Bimodal" }],
      [
        { predictor: "GShare", sequence: "0:T 4:N 0:N 4:N 0:T 4:T 0:N 4:N 0:T 4:N 0:N 4:N 0:T 4:T 0:N 4:N" },
        { predictor: "Local" },
      ],
      [{ predictor: "Tournament", sequence: "TTNTNNNTTTNTNNNTTTNTNNNTTTNTNNNT" }, { predictor: "TAGE" }],
      [
        { predictor: "BTB", sequence: "0:C:20 20:C:40 44:R:24 44:R:4 0:C:20 20:C:40 44:R:24 44:R:4" },
        { predictor: "RAS" },
      ],
    ],
    (c) => {
      const s = c.sequence.toUpperCase().trim();
      const seq = tokens(/^[TN]+$/.test(s) ? [...s].join(" ") : s, /^(?:\d{1,6}:)?[TNCR](?::\d{1,6})?$/);
      const size = c.size,
        mask = size - 1;
      const table = (init = 1) => range(size).map(() => init);
      const base = table(),
        global = table(),
        local = table(),
        history = table(0),
        choose = table(),
        last = table(false);
      const banks = [2, 4, 8].map((length) => ({ length, entries: table(null) }));
      const btb = table(null),
        stack = [];
      let gh = 0,
        errors = 0,
        evaluated = 0;
      const targetMode = ["BTB", "RAS"].includes(c.predictor);
      return seq.map((token, i) => {
        const [, p, op, dest] = token.match(/^(?:(\d+):)?([TNCR])(?::(\d+))?$/);
        const pc = Number(p || 0),
          target = Number(dest ?? pc + 8),
          taken = op !== "N";
        const idx = (pc >>> 2) & mask,
          g = (idx ^ gh) & mask,
          l = history[idx] & mask;
        let guess = false,
          source = "",
          after = "";
        const counters = { GShare: [global, g], Local: [local, l], Bimodal: [base, idx] };
        if (targetMode) {
          guess =
            op === "R" && c.predictor === "RAS"
              ? stack.at(-1)
              : btb[idx]?.pc === pc
                ? btb[idx].target
                : undefined;
          if (op === "C") {
            stack.push(pc + 4);
            if (stack.length > 4) stack.shift();
          }
          if (op === "R") stack.pop();
          if (taken) btb[idx] = { pc, target };
          source = op === "R" && c.predictor === "RAS" ? "RAS" : "BTB[" + idx + "]";
          after = "栈 " + (stack.join(" / ") || "空");
        } else if (c.predictor === "TAGE") {
          const candidates = banks.map(({ length, entries }) => {
            const h = gh & ((1 << length) - 1),
              index = (idx ^ h ^ (h >>> 3)) & mask,
              tag = ((pc >>> 2) ^ h ^ (h << 2)) & 255;
            return { length, entries, index, tag, entry: entries[index] };
          });
          const provider = candidates.filter((x) => x.entry?.tag === x.tag).at(-1);
          const old = provider ? provider.entry.value : base[idx];
          guess = old >= 2;
          source = provider ? "历史 " + provider.length + " 位 · 标签 " + provider.tag : "基础表";
          if (provider) provider.entry.value = update(old, taken);
          else base[idx] = update(old, taken);
          after = old + " → " + update(old, taken);
          if (guess !== taken) {
            const alloc = candidates.find((x) => x.length > (provider?.length || 0));
            if (alloc) alloc.entries[alloc.index] = { tag: alloc.tag, value: taken ? 2 : 1 };
          }
        } else if (c.predictor === "Tournament") {
          const a = local[l] >= 2,
            b = global[g] >= 2,
            old = choose[idx];
          guess = old >= 2 ? b : a;
          if (a !== b) choose[idx] = update(old, b === taken);
          local[l] = update(local[l], taken);
          global[g] = update(global[g], taken);
          source = old >= 2 ? "全局" : "局部";
          after = "选择器 " + old + " → " + choose[idx];
        } else if (c.predictor === "1 位") {
          guess = last[idx];
          last[idx] = taken;
          source = "上一次方向";
          after = Number(guess) + " → " + Number(taken);
        } else if (counters[c.predictor]) {
          const [tab, k] = counters[c.predictor],
            old = tab[k];
          guess = old >= 2;
          tab[k] = update(old, taken);
          source = "PHT[" + k + "]";
          after = old + " → " + tab[k];
        } else source = "固定不跳转";
        const miss = targetMode ? taken && guess !== target : guess !== taken;
        if (!targetMode || taken) evaluated++;
        if (miss) errors++;
        gh = ((gh << 1) + Number(taken)) & 255;
        history[idx] = ((history[idx] << 1) + Number(taken)) & mask;
        const n = i + 1;
        const prediction = targetMode
          ? taken
            ? (guess ?? "未知") + " → " + target
            : "未跳转，跳过目标比较"
          : (guess ? "T" : "N") + " → " + (taken ? "T" : "N");
        const storage = {
          "静态 N": 0,
          "1 位": size,
          Bimodal: 2 * size,
          GShare: 2 * size + 8,
          Local: size * (2 + Math.log2(size)),
          Tournament: size * (6 + Math.log2(size)) + 8,
          TAGE: size * 35 + 8,
          BTB: size * 65,
          RAS: size * 65 + 128,
        };
        return {
          event: "PC " + pc + " · " + prediction + " · " + (miss ? "冲刷" : "正确"),
          stats: {
            准确率: evaluated ? percent(evaluated - errors, evaluated) : "—",
            MPKI: round((errors * 1000) / n),
            损失周期: errors * c.penalty,
            模型位数: storage[c.predictor],
          },
          flow: ["取指", source, "解析", miss ? "恢复" : "继续"],
          active: 3,
          rows: [
            ["预测 → 实际", prediction],
            ["更新", after || "—"],
            ["局部历史", history[idx].toString(2)],
            ["错误 / 已预测", errors + " / " + evaluated],
          ],
          bank: "全局方向历史 · 右侧最新",
          cells: gh
            .toString(2)
            .padStart(8, "0")
            .split("")
            .map((x) => (x === "1" ? "T" : "N")),
          value: evaluated ? (evaluated - errors) / evaluated : 0,
        };
      });
    },
  );

  // Small register language shared by the pipeline and out-of-order views.
  function decode(source) {
    const reg = /^R(?:[0-9]|1[0-5])$/,
      addr = /^\[[A-Z0-9]{1,6}\]$/;
    const lines = source
      .trim()
      .toUpperCase()
      .split(/[;；\n]+/);
    if (lines.length > 24) throw Error("至多 24 条指令");
    return lines.map((line, i) => {
      const [op, d, a, b, ...extra] = line.trim().split(/[\s,，]+/);
      const ok =
        op === "BR"
          ? !d
          : op === "ST"
            ? addr.test(d) && reg.test(a) && !b
            : op === "LD"
              ? reg.test(d) && addr.test(a) && !b
              : ["ADD", "SUB", "MUL"].includes(op) && reg.test(d) && reg.test(a) && reg.test(b);
      if (!ok || extra.length) throw Error("第 " + (i + 1) + " 条格式不正确。示例见下方指令说明。");
      return {
        i,
        text: line.trim(),
        op,
        dst: ["ST", "BR"].includes(op) ? null : d,
        src: [a, b].filter((s) => reg.test(s)),
        addr: op === "LD" ? a : op === "ST" ? d : null,
      };
    });
  }
  const code = "LD R1,[A]; ADD R2,R1,R3; MUL R4,R5,R6; ADD R7,R4,R8; ST [B],R2";
  define(
    "pipeline",
    { code: input("指令", code), forward: choice("旁路", "开启", "关闭") },
    [
      [{ code: "ADD R1,R2,R3; ADD R4,R1,R2; ADD R5,R4,R1", forward: "关闭" }, { forward: "开启" }],
      [{}, { forward: "关闭" }],
      [
        { code: "ADD R1,R2,R3; BR; ADD R4,R1,R3; LD R5,[A]" },
        { code: "ADD R1,R2,R3; ADD R4,R1,R3; LD R5,[A]" },
      ],
      [{}, { code: "LD R1,[A]; MUL R4,R5,R6; ADD R2,R1,R3; ADD R7,R4,R8; ST [B],R2" }],
    ],
    (c) => {
      const ins = decode(c.code);
      const frames = [],
        line = ins.map(() => "");
      let next = 0,
        stalls = 0,
        retired = 0,
        flush = 0,
        slots = [ins[next++], null, null, null, null];
      while (slots.some(Boolean)) {
        const [f, d, e, m, w] = slots;
        const conflict = (j) => j?.dst && d?.src.includes(j.dst);
        const wait = c.forward === "开启" ? e?.op === "LD" && conflict(e) : conflict(e) || conflict(m);
        const clear = e?.op === "BR";
        if (w) retired++;
        if (clear) flush += Number(!!f) + Number(!!d);
        else if (wait) stalls++;
        ins.forEach((inst, i) => {
          const k = slots.indexOf(inst);
          line[i] += k < 0 ? " " : clear && k < 2 ? "×" : wait && k === 1 ? "·" : "FDEMW"[k];
        });
        frames.push({
          event: clear ? "误预测 · 重取正确路径" : wait ? "RAW 相关 · 译码等待" : "流水线推进",
          stats: { 退休: retired, 停顿: stalls, 作废槽位: flush, IPC: round(retired / (frames.length + 1)) },
          flow: slots.map((x, k) => "FDEMW"[k] + " " + (x ? x.i + 1 : "—")),
          active: clear ? 2 : wait ? 1 : 4,
          timeline: [...line],
          names: ins.map((j) => j.text),
          rows: [["CPI", retired ? round((frames.length + 1) / retired) : "—"]],
          value: retired / (frames.length + 1),
        });
        if (clear) {
          next = e.i + 1;
          slots = [null, null, null, e, m];
        } else if (wait) slots = [f, d, null, e, m];
        else slots = [null, f, d, e, m];
        if (!slots[0] && next < ins.length) slots[0] = ins[next++];
      }
      return frames;
    },
  );

  define(
    "ooo",
    {
      code: input("指令", code),
      order: choice("发射", "乱序", "顺序"),
      rob: number("ROB 项数", 8, 1, 24),
      width: number("分配 / 发射 / 退休宽度", 2, 1, 4),
      latency: number("加载周期", 8, 1, 30),
    },
    [
      [{}, { order: "顺序" }],
      [{ rob: 2, latency: 12, code: code + "; ADD R8,R3,R5; MUL R6,R7,R8" }, { rob: 8 }],
      [{ code: "LD R1,[A]; ADD R3,R1,R2; ADD R1,R4,R5; MUL R7,R1,R6" }, { order: "顺序" }],
      [
        { code: "LD R1,[A]; ST [B],R1; LD R2,[B]; ADD R3,R2,R4" },
        { code: "LD R1,[A]; ST [B],R1; LD R2,[C]; ADD R3,R2,R4" },
      ],
    ],
    (c) => {
      const ins = decode(c.code);
      if (ins.some((j) => j.op === "BR")) throw Error("BR 仅用于五级流水线实验");
      const rat = range(16),
        pending = new Map(),
        rob = [],
        frames = [],
        edges = [];
      const free = range(c.rob).map((i) => i + 16);
      const history = ins.map(() => "");
      let next = 0,
        retired = 0,
        full = 0;
      for (let cycle = 1; retired < ins.length; cycle++) {
        if (cycle > 1000) throw Error("超出周期上限");
        const tags = ins.map(() => " "),
          ports = new Map(),
          completed = [];
        for (let k = 0; k < c.width && rob[0]?.done; k++) {
          const j = rob.shift();
          if (j.dst) free.push(j.old);
          retired++;
          tags[j.i] = "C";
          completed.push(j.i + 1);
        }
        for (const j of rob) {
          if (j.finish === cycle) {
            if (j.dst) pending.delete(j.phys);
            j.done = true;
            tags[j.i] = "W";
          } else tags[j.i] = j.done ? "H" : j.finish ? "E" : "·";
        }
        for (const j of rob) {
          if (j.finish) continue;
          const port = j.addr ? "MEM" : j.op === "MUL" ? "MUL" : "ALU";
          if (ports.size === c.width) break;
          if (ports.has(port) || j.deps.some((d) => !d.done)) {
            if (c.order === "顺序") break;
            continue;
          }
          ports.set(port, j.i + 1);
          tags[j.i] = "E";
          j.finish = cycle + (j.op === "LD" ? c.latency : j.op === "MUL" ? 3 : 1);
        }
        if (next < ins.length && rob.length === c.rob) full++;
        for (let k = 0; k < c.width && next < ins.length && rob.length < c.rob; k++) {
          const j = ins[next++];
          j.sources = j.src.map((r) => rat[+r.slice(1)]);
          const prev = j.addr && rob.filter((x) => x.addr === j.addr).at(-1);
          j.deps = [...new Set([...j.sources.map((p) => pending.get(p)), prev].filter(Boolean))];
          for (const d of j.deps) edges.push([d.i, j.i]);
          if (j.dst) {
            const r = +j.dst.slice(1);
            j.old = rat[r];
            j.phys = rat[r] = free.shift();
            pending.set(j.phys, j);
          }
          tags[j.i] = "R";
          rob.push(j);
        }
        tags.forEach((x, i) => (history[i] += x));
        const waiting = rob.filter((j) => !j.finish);
        const names = (list) => list.map((j) => "#" + (j.i + 1) + " " + j.op).join(" · ") || "—";
        frames.push({
          event: completed.length
            ? "按序退休 #" + completed.join("、#")
            : rob[0]
              ? "队首 #" + (rob[0].i + 1) + " · " + (rob[0].done ? "下一周期可退休" : "尚未完成")
              : "完成",
          stats: {
            IPC: round(retired / cycle),
            已退休: retired,
            "ROB 占用": rob.length + "/" + c.rob,
            满窗阻塞: full,
          },
          flow: ["ALU", "MUL", "MEM"].map((p) => p + " " + (ports.has(p) ? "#" + ports.get(p) : "—")),
          timeline: [...history],
          names: ins.map((j) => j.text),
          edges: [...edges],
          rows: [
            [
              "RAT 映射",
              rat
                .map((p, i) => (p !== i ? "R" + i + "→P" + p : ""))
                .filter(Boolean)
                .join("  ") || "初始映射",
            ],
            ["PRF 空闲", free.length],
            ["PRF 待写", [...pending.keys()].map((p) => "P" + p).join(" ") || "—"],
            [
              "IQ / 保留站",
              waiting
                .map((j) => "#" + (j.i + 1) + " 读 " + j.sources.map((p) => "P" + p).join(","))
                .join(" · ") || "—",
            ],
            ["LQ", names(rob.filter((j) => j.op === "LD" && !j.done))],
            ["SQ", names(rob.filter((j) => j.op === "ST"))],
          ],
          bank: "ROB · 左侧为队首",
          cells: rob.map((j) => "#" + (j.i + 1) + " " + tags[j.i]),
          value: rob.length / c.rob,
        });
      }
      return frames;
    },
  );

  define(
    "ilp",
    {
      chains: number("累加链", 1, 1, 16),
      latency: number("延迟", 4, 1, 12),
      ports: number("端口", 2, 1, 4),
      fixed: number("每 8 条限 P0", 0, 0, 8),
      n: number("操作数", 32, 8, 128),
    },
    [
      [{}, { chains: 4 }],
      [{ chains: 4 }, { chains: 8 }],
      [{ chains: 8, fixed: 5 }, { fixed: 3 }],
      [{ chains: 8 }, { chains: 16 }],
    ],
    (c) => {
      const ready = range(c.chains).fill(0),
        queue = range(c.n),
        finishes = [],
        frames = [];
      let used = 0;
      for (let cycle = 0; queue.length || finishes.some((t) => t > cycle); cycle++) {
        const slots = range(c.ports).fill("—");
        for (const p of range(c.ports)) {
          const i = queue.findIndex((id) => ready[id % c.chains] <= cycle && (!p || id % 8 >= c.fixed));
          if (i < 0) continue;
          const id = queue.splice(i, 1)[0];
          ready[id % c.chains] = cycle + c.latency;
          finishes.push(cycle + c.latency);
          slots[p] = "#" + (id + 1);
          used++;
        }
        const n = cycle + 1,
          done = finishes.filter((t) => t <= n).length;
        frames.push({
          event: "周期 " + n + " · " + (slots.every((v) => v === "—") ? "等待结果" : "端口发射"),
          stats: {
            已完成: done,
            "操作 / 周期": round(done / n),
            利用率: percent(used, n * c.ports),
            周期: n,
          },
          flow: slots.map((v, p) => "P" + p + " " + v),
          bank: "各链剩余等待周期",
          cells: ready.map((t, i) => "链" + i + " · " + Math.max(0, t - n)),
          rows: [
            ["待发射", queue.length],
            ["延迟与端口给出的吞吐上界", round(Math.min(c.ports, c.chains / c.latency))],
          ],
          value: used / (n * c.ports),
        });
      }
      return frames;
    },
  );

  define(
    "memory",
    {
      slots: number("MSHR", 2, 1, 16),
      banks: choice("Bank", 4, 1, 2, 8),
      delay: number("换行周期", 16, 5, 60),
      gap: number("需求间隔", 2, 1, 32),
      ahead: number("预取距离", 0, 0, 24),
      policy: choice("调度", "FIFO", "行命中优先"),
      trace: input("访问行号", "0 1 2 3 4 5 6 7 8 9 10 11"),
    },
    [
      [{}, { slots: 8 }],
      [{ slots: 8 }, { trace: "0 4 8 12 16 20 24 28 32 36 40 44" }],
      [{ slots: 8, gap: 8 }, { ahead: 3 }],
      [{ slots: 12, banks: 1, trace: "0 4 1 5 2 6 3 7" }, { policy: "行命中优先" }],
    ],
    (c) => {
      const trace = tokens(c.trace, /^\d{1,7}$/, 48).map(Number);
      const banks = range(c.banks).map(() => ({ row: -1 })),
        pending = [],
        loaded = new Set(),
        frames = [];
      let i = 0,
        cycle = 0,
        next = 0,
        hits = 0,
        early = 0,
        late = 0,
        last = -1;
      function request(index) {
        const line = trace[index];
        pending.push({ index, line, bank: line % c.banks, row: Math.floor(line / (4 * c.banks)) });
      }
      while (i < trace.length || pending.length) {
        const action = [];
        for (const r of [...pending])
          if (r.finish === cycle) {
            pending.splice(pending.indexOf(r), 1);
            loaded.add(r.index);
            action.push("返回 #" + (r.index + 1));
            last = cycle;
          }
        if (i < trace.length && cycle >= next) {
          const inflight = pending.some((r) => r.index === i);
          if (loaded.has(i) || inflight || pending.length < c.slots) {
            if (loaded.has(i)) early++;
            else if (inflight) late++;
            else request(i);
            action.push("需求 #" + (i + 1));
            last = cycle;
            if (c.ahead && i + c.ahead < trace.length && pending.length < c.slots) {
              request(i + c.ahead);
              action.push("预取 #" + (i + c.ahead + 1));
            }
            i++;
            next = cycle + c.gap;
          }
        }
        banks.forEach((b, id) => {
          const queue = pending.filter((r) => r.bank === id);
          if (!queue.length || queue.some((r) => r.finish)) return;
          const r = (c.policy !== "FIFO" && queue.find((x) => x.row === b.row)) || queue[0];
          const hit = r.row === b.row;
          hits += Number(hit);
          b.row = r.row;
          r.finish = cycle + (hit ? 4 : c.delay);
          action.push("B" + id + (hit ? " 行命中" : " 打开行 ") + r.row);
        });
        if (action.length)
          frames.push({
            event: "周期 " + cycle + " · " + action.join("，"),
            stats: { 已发需求: i, 行命中: hits, 及时预取: early, 当前周期: last },
            flow: banks.map((b, k) => "B" + k + " · " + (b.row < 0 ? "—" : b.row)),
            bank: "MSHR · 请求编号和完成周期",
            cells: pending.map((r) => "#" + (r.index + 1) + " @" + (r.finish ?? "排队")),
            rows: [
              ["迟到的预取", late],
              ["已满足需求", trace.slice(0, i).filter((_, j) => loaded.has(j)).length],
              [
                "累计需求吞吐（条 / 周期）",
                round(trace.slice(0, i).filter((_, j) => loaded.has(j)).length / Math.max(1, cycle)),
              ],
            ],
            value: pending.length / c.slots,
          });
        cycle++;
      }
      return frames;
    },
  );

  define(
    "coherence",
    { protocol: choice("协议", "MESI", "MOESI"), trace: input("核心 R/W 字节地址", "0R0 1R0 2R0 0R0") },
    [
      [{}, { trace: "0R0 1R64 2R128 0R0" }],
      [{ trace: "0R0 1R0 2R0 1W0" }, { trace: "0R0 1R64 2R128 1W64" }],
      [{ trace: "0W0 1W8 0W0 1W8 0W0 1W8" }, { trace: "0W0 1W64 0W0 1W64 0W0 1W64" }],
      [{ trace: "0W0 1R0 2R0 1W0" }, { protocol: "MOESI" }],
    ],
    (c) => {
      const lines = new Map();
      let inv = 0,
        transfers = 0,
        writes = 0,
        bus = 0;
      return tokens(c.trace, /^[012][RW]\d{1,9}$/).map((t, i) => {
        const core = +t[0],
          write = t[1] === "W",
          line = Math.floor(Number(t.slice(2)) / 64);
        const states = lines.get(line) || ["I", "I", "I"],
          before = [...states];
        const others = [0, 1, 2].filter((j) => j !== core && states[j] !== "I");
        const dirty = others.find((j) => ["M", "O"].includes(states[j]));
        let event = "本地命中";
        if (write) {
          if (!["M", "E"].includes(states[core])) {
            bus++;
            event = states[core] === "I" ? "BusRdX" : "BusUpgr";
            if (dirty !== undefined && states[core] === "I") transfers++;
            inv += others.length;
            others.forEach((j) => (states[j] = "I"));
          }
          states[core] = "M";
        } else if (states[core] === "I") {
          bus++;
          event = "BusRd";
          if (dirty !== undefined) {
            transfers++;
            if (c.protocol === "MESI") writes++;
          }
          others.forEach((j) => (states[j] = j === dirty && c.protocol === "MOESI" ? "O" : "S"));
          states[core] = others.length ? "S" : "E";
        }
        lines.set(line, states);
        return {
          event: t + " · 行 " + line + " · " + event,
          stats: { 失效: inv, 总线请求: bus, 脏行转发: transfers, 内存写回: writes },
          flow: states.map((v, k) => "核 " + k + " · " + before[k] + " → " + v),
          active: core,
          rows: [
            ["有效副本", states.filter((v) => v !== "I").length],
            [
              "脏数据所有者",
              states.findIndex((v) => ["M", "O"].includes(v)) < 0
                ? "无"
                : "核 " + states.findIndex((v) => ["M", "O"].includes(v)),
            ],
          ],
          bank: "缓存行目录 · 核 0 / 1 / 2",
          cells: [...lines].map(([k, v]) => k + " · " + v.join(" ")),
          value: bus / (i + 1),
        };
      });
    },
  );

  define(
    "simd",
    {
      width: choice("向量位数", 256, 128, 512),
      n: number("元素数", 103, 1, 1024),
      stride: number("间距 B", 4, 4, 4096, 4),
      offset: number("基址偏移 B", 0, 0, 60, 4),
      mask: input("循环掩码", "1"),
    },
    [
      [{ width: 128 }, { width: 512 }],
      [{}, { n: 104 }],
      [{ n: 32 }, { stride: 64 }],
      [{ mask: "1101", offset: 16 }, { offset: 0 }],
    ],
    (c) => {
      if (!/^[01]{1,32}$/.test(c.mask)) throw Error("掩码应为 1 至 32 个二进制位");
      const lanes = c.width / 32,
        all = new Set();
      let accesses = 0,
        used = 0;
      return range(Math.ceil(c.n / lanes)).map((i) => {
        const lines = new Set();
        const cells = range(lanes).map((k) => {
          const j = i * lanes + k;
          if (j >= c.n) return "尾部";
          if (c.mask[j % c.mask.length] === "0") return "屏蔽";
          used++;
          const addr = j * c.stride + c.offset;
          lines.add(Math.floor(addr / 64));
          all.add(Math.floor(addr / 64));
          return hex(addr);
        });
        accesses += lines.size;
        return {
          event: "第 " + (i + 1) + " 批 · 触及 " + lines.size + " 行",
          stats: {
            批次: i + 1,
            利用率: percent(used, (i + 1) * lanes),
            累计触行: accesses,
            不同缓存行: all.size,
          },
          bank: "各通道的字节地址",
          cells,
          rows: [
            ["本批行号", [...lines].join(" / ") || "—"],
            ["有效读字节", used * 4],
          ],
          value: used / ((i + 1) * lanes),
        };
      });
    },
  );

  define(
    "performance",
    {
      mode: choice("模型", "Roofline", "Amdahl", "Top-Down", "IPC"),
      peak: number("峰值 GFLOP/s", 800, 1, 100000),
      bandwidth: number("带宽 GB/s", 100, 1, 10000),
      intensity: number("强度 FLOP/B", 16, 0.01, 10000, 0.01),
      serial: number("串行占比 %", 10, 0, 100),
      cores: number("最大核心数", 16, 1, 128),
      dataset: input("每行一组计数", "300 100 200 400\n100 50 50 300"),
    },
    [
      [{}, { bandwidth: 50 }],
      [{ mode: "Amdahl" }, { serial: 25 }],
      [{ mode: "Top-Down" }, { dataset: "300 100 200 400\n300 100 200 600" }],
      [{ mode: "IPC", dataset: "1200 600 6\n600 400 4.8" }, { dataset: "1200 600 6\n1100 500 3" }],
    ],
    (c) => {
      if (c.mode === "Roofline")
        return range(32).map((i) => {
          const ai = ((i + 1) * c.intensity) / 32,
            bound = Math.min(c.peak, ai * c.bandwidth);
          return {
            event: ai * c.bandwidth === c.peak ? "拐点" : bound < c.peak ? "带宽受限" : "计算受限",
            stats: {
              强度: round(ai),
              "GFLOP/s": round(bound),
              拐点: round(c.peak / c.bandwidth),
              峰值占比: percent(bound, c.peak),
            },
            rows: [
              ["带宽上限 GFLOP/s", round(ai * c.bandwidth)],
              ["计算上限 GFLOP/s", c.peak],
            ],
            value: bound / c.peak,
          };
        });
      if (c.mode === "Amdahl")
        return range(c.cores).map((i) => {
          const n = i + 1,
            time = c.serial / 100 + (1 - c.serial / 100) / n;
          return {
            event: n + " 核 · 固定规模加速",
            stats: {
              核心数: n,
              加速比: round(1 / time),
              效率: percent(1 / time, n),
              相对耗时: percent(time, 1),
            },
            rows: [["极限加速比", c.serial ? round(100 / c.serial) : "无穷"]],
            value: 1 / time / n,
          };
        });
      const top = c.mode === "Top-Down",
        rows = c.dataset.trim().split(/[;\n]+/);
      if (rows.length > 64) throw Error("最多 64 组");
      let baseline;
      return rows.map((row, i) => {
        const data = row
          .trim()
          .split(/[ ,，]+/)
          .map(Number);
        const [a, b, d] = data,
          sum = data.reduce((x, y) => x + y, 0);
        if (
          data.length !== (top ? 4 : 3) ||
          data.some((x) => !Number.isFinite(x) || x < 0 || x > 1e15) ||
          !sum ||
          (!top && (!a || !b))
        )
          throw Error(
            top ? "每组输入四类非负槽位数，总和大于零" : "每组输入指令、周期与分支误预测数，前两项大于零",
          );
        if (!i) baseline = b;
        const labels = ["退休", "错误推测", "前端", "后端"];
        return top
          ? {
              event: "第 " + (i + 1) + " 组 · 共 " + sum + " 个槽位",
              stats: Object.fromEntries(labels.map((k, j) => [k, percent(data[j], sum)])),
              rows: labels.map((k, j) => [k, data[j]]),
              value: data[3] / sum,
            }
          : {
              event: "第 " + (i + 1) + " 组 · 对照第一组",
              stats: { IPC: round(a / b), MPKI: round((d * 1000) / a), 加速比: round(baseline / b), 周期: b },
              rows: [
                ["指令总量", a],
                ["误预测总量", d],
              ],
              value: b / baseline,
            };
      });
    },
  );
  return models;
})();
if (typeof module !== "undefined") module.exports = LabModels;
