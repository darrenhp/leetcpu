const { test } = require("node:test");
const assert = require("node:assert/strict");
const models = require("../src/static/models.js");

function simulate(name, options = {}, preset = 0, side = 0) {
  const model = models[name];
  return model.run({ ...model.presets[preset][side], ...options });
}
const end = (...args) => simulate(...args).at(-1).stats;
const pair = (name, preset, key) => [0, 1].map((side) => end(name, {}, preset, side)[key]);

test("all 40 pairs have deterministic, distinct and finite traces", () => {
  assert.equal(Object.keys(models).length, 10);
  for (const model of Object.values(models)) {
    assert.equal(model.presets.length, 4);
    for (const pair of model.presets) {
      const [a, b] = pair.map((config) => {
        const frames = model.run(config);
        assert.ok(frames.length >= 2);
        for (const frame of frames) {
          assert.ok(Number.isFinite(frame.value));
          assert.doesNotMatch(JSON.stringify(frame.stats), /NaN|Infinity|null/);
        }
        assert.deepEqual(model.run(config), frames);
        return frames;
      });
      assert.notDeepEqual(a, b);
    }
  }
});

test("3C classification, associativity, replacement and writes", () => {
  const seq = simulate("cache");
  assert.equal(seq.at(-1).rows.find((r) => r[0].includes("冷"))[1], "9 / 9 / 0");
  assert.deepEqual(pair("cache", 0, "L1 命中"), ["0%", "50%"]);
  assert.deepEqual(pair("cache", 1, "L1 命中"), ["50%", "30%"]);
  assert.deepEqual(pair("cache", 3, "下游写"), [0, 12]);
  for (const policy of ["FIFO", "PLRU", "LRU", "Random"]) {
    const c = { policy, kib: 4, ways: 1, mode: "自定义", trace: "0 0 4096 0", repeat: 1 };
    assert.equal(end("cache", c)["L1 命中"], "25%");
  }
  assert.equal(end("cache", { mode: "自定义", trace: "W0 W0", allocate: "绕过", repeat: 1 })["下游写"], 2);
  assert.throws(() => simulate("cache", { mode: "矩阵行", n: 17 }));
});

test("TLB miss, nested walk, invalidation and OS fault are distinct", () => {
  assert.deepEqual(pair("tlb", 0, "Page Walk"), [6, 1]);
  assert.deepEqual(pair("tlb", 3, "页表读取"), [13, 16]);
  assert.equal(end("tlb", { trace: "0", nested: "两阶段" })["页表读取"], 24);
  assert.equal(end("tlb", { trace: "0 X0 0" })["缺页"], 0);
  assert.equal(end("tlb", { trace: "F0 0" })["缺页"], 1);
  assert.equal(end("tlb", { trace: "0 64 128", page: 1073741824 })["页表读取"], 2);
});

test("branch state, direction and target prediction", () => {
  assert.deepEqual(pair("branch", 3, "准确率"), ["25%", "75%"]);
  assert.equal(end("branch", { predictor: "Bimodal", sequence: "TNTN" })["准确率"], "0%");
  assert.equal(end("branch", { predictor: "BTB", sequence: "N T T" })["准确率"], "50%");
  assert.throws(() => simulate("branch", { sequence: "<bad>" }));
});

test("pipeline forwarding and redirect", () => {
  assert.deepEqual(pair("pipeline", 0, "停顿"), [4, 0]);
  assert.equal(end("pipeline", {}, 1)["停顿"], 1);
  assert.equal(end("pipeline", {}, 2)["作废槽位"], 2);
  assert.equal(end("pipeline", {}, 2)["退休"], 4);
});

test("out-of-order issue respects RAW, retirement and memory dependencies", () => {
  const frames = simulate("ooo");
  const last = frames.at(-1);
  assert.ok(last.timeline[2].indexOf("E") < last.timeline[1].indexOf("E"));
  assert.ok(last.timeline[2].indexOf("C") >= last.timeline[1].indexOf("C"));
  assert.deepEqual(last.edges, [
    [0, 1],
    [2, 3],
    [1, 4],
  ]);
  assert.deepEqual(simulate("ooo", {}, 2).at(-1).edges, [
    [0, 1],
    [2, 3],
  ]);
  assert.ok(simulate("ooo", {}, 3).length > simulate("ooo", {}, 3, 1).length);
  assert.equal(end("ooo", { rob: 1 })["已退休"], 5);
  assert.throws(() => simulate("ooo", { code: "ADD R20,R1,R2" }));
});

test("port saturation and DRAM scheduling", () => {
  assert.equal(simulate("ilp").length, 128);
  assert.equal(simulate("ilp", {}, 1, 1).length, 19);
  assert.deepEqual(pair("memory", 3, "当前周期"), [128, 56]);
  assert.deepEqual(pair("memory", 2, "及时预取"), [0, 9]);
});

test("MESI and MOESI transitions", () => {
  assert.deepEqual(pair("coherence", 2, "失效"), [5, 0]);
  assert.deepEqual(pair("coherence", 3, "内存写回"), [1, 0]);
  assert.deepEqual(simulate("coherence", { trace: "0W0 1R0", protocol: "MOESI" }).at(-1).cells, [
    "0 · O S I",
  ]);
});

test("vector masks suppress unused lanes", () => {
  assert.equal(simulate("simd").at(-1).cells.at(-1), "尾部");
  assert.equal(end("simd", { mask: "0" })["累计触行"], 0);
  assert.deepEqual(pair("simd", 2, "不同缓存行"), [2, 32]);
});

test("performance model denominators", () => {
  assert.equal(end("performance", { intensity: 2 })["GFLOP/s"], 200);
  assert.equal(end("performance", { serial: 100 }, 1)["加速比"], 1);
  assert.deepEqual(pair("performance", 2, "后端"), ["60%", "50%"]);
  assert.equal(end("performance", {}, 3)["加速比"], 1.5);
  assert.throws(() => simulate("performance", { dataset: "0 0 0" }, 3));
});
