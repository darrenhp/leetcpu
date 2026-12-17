(() => {
  "use strict";
  const fmt = x => Number(x.toPrecision(5)).toString();
  const pct = (n, total) => (100 * n / total).toFixed(1) + "%";

  function cache({size, ways, count, stride}) {
    const sets = Array.from({length: size * 1024 / (64 * ways)}, () => []);
    const hits = [0, 0];
    let chart = "";
    for (let pass = 0; pass < 2; pass++) {
      chart += "<p>第 " + (pass + 1) + " 轮</p><div class='trace'>";
      for (let i = 0; i < count; i++) {
        const address = i * stride;
        const line = Math.floor(address / 64);
        const group = line % sets.length;
        const set = sets[group];
        const pos = set.indexOf(line);
        if (pos >= 0) {
          hits[pass]++;
          set.splice(pos, 1);
        }
        set.unshift(line);
        if (set.length > ways) set.pop();
        if (i < 64) chart += `<span class="${pos >= 0 ? "hit" : "miss"}" title="地址 ${address} · 行 ${line} · 组 ${group}">${pos >= 0 ? "✓" : "×"} ${group}</span>`;
      }
      chart += "</div>";
    }
    return [`${sets.length} 组　总命中率 ${pct(hits[0]+hits[1], count*2)}　第二轮命中 ${hits[1]} / ${count}`, chart];
  }

  function branch({bits, trace}) {
    trace = trace.toUpperCase().replace(/\s/g, "");
    if (!/^[TN]{1,64}$/.test(trace)) return ["请输入 1 至 64 个 T 或 N。", ""];
    const threshold = bits === 2 ? 2 : 1;
    let state = threshold - 1;
    let hits = 0;
    const rows = [...trace].map((actual, i) => {
      const before = state;
      const guess = state >= threshold ? "T" : "N";
      const correct = actual === guess;
      if (correct) hits++;
      state = Math.max(0, Math.min(2 * threshold - 1, state + (actual === "T" ? 1 : -1)));
      return `<tr><td>${i+1}</td><td>${before} → ${state}</td><td>${guess}</td><td>${actual}</td><td class="${correct ? "hit" : "miss"}">${correct ? "命中" : "错误"}</td></tr>`;
    });
    return [`预测准确率 ${pct(hits, trace.length)}　正确 ${hits} / ${trace.length}`,
      '<table><thead><tr><th>步</th><th>状态变化</th><th>预测</th><th>实际</th><th>结果</th></tr></thead><tbody>' + rows.join("") + "</tbody></table>"];
  }

  function roof({peak, band, intensity}) {
    const knee = peak / band;
    const bound = Math.min(peak, band * intensity);
    const limit = intensity < knee ? "带宽受限" : intensity > knee ? "计算受限" : "恰好位于拐点";
    const min = Math.min(knee, intensity) / 4;
    const max = Math.max(knee, intensity) * 4;
    const x = i => 105 + 430 * Math.log(i / min) / Math.log(max / min);
    const y = i => 206 - 160 * Math.min(1, i / knee);
    const points = Array.from({length: 151}, (_, i) => min * (max/min) ** (i/150)).concat(knee).sort((a,b)=>a-b);
    return [`${limit}　上限 ${fmt(bound)} GFLOP/s　拐点 ${fmt(knee)} FLOP/B`,
      `<svg role="img" aria-label="Roofline 曲线，当前上限 ${fmt(bound)}" viewBox="0 0 620 264">
      <path d="M105 24V206H535" fill="none" stroke="currentColor"/>
      <path d="M105 46H535 M${x(intensity)} ${y(intensity)}V206" stroke="currentColor" stroke-dasharray="4 5" opacity=".5"/>
      <polyline points="${points.map(i=>x(i)+","+y(i)).join(" ")}" stroke="var(--accent)" stroke-width="3" fill="none"/>
      <circle cx="${x(intensity)}" cy="${y(intensity)}" r="6" fill="var(--ok)"/>
      <g fill="currentColor" font-size="15" text-anchor="middle">
      <text x="54" y="22">GFLOP/s</text><text x="54" y="51">${fmt(peak)}</text>
      <text x="105" y="228">${fmt(min)}</text><text x="535" y="228">${fmt(max)}</text>
      <text x="${x(knee)}" y="32">拐点</text><text x="320" y="250">FLOP/B</text></g></svg>`];
  }

  const models = {cache, branch, roof};
  for (const panel of document.querySelectorAll(".lab")) {
    const controls = [...panel.querySelectorAll("input, select")];
    function update() {
      const args = Object.fromEntries(controls.map(c => [c.name, c.name === "trace" ? c.value : Number(c.value)]));
      const invalid = controls.find(c => !c.value || !c.validity.valid);
      const [summary, html] = invalid ? ["请按输入框要求填写有效参数。", ""] : models[panel.id](args);
      panel.querySelector("output").textContent = summary;
      panel.querySelector(".visual").innerHTML = html;
    }
    panel.addEventListener("input", update);
    update();
  }
})();
