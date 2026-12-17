/* Shared replay controls. Only the immutable snapshots come from the model. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const lab = $("workbench").dataset.lab;
  const { fields, presets, run } = LabModels[lab];
  const buttons = [...document.querySelectorAll(".case-list a")];
  const escape = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const labels = {
    cache: "累计 L1 命中率",
    tlb: "累计 L1 TLB 缺失率",
    branch: "累计准确率",
    pipeline: "累计 IPC",
    ooo: "ROB 占用率",
    ilp: "端口利用率",
    memory: "MSHR 占用率",
    coherence: "请求总线的比例",
    simd: "通道利用率",
    Roofline: "峰值占比 · 横轴为算术强度",
    Amdahl: "并行效率 · 横轴为核数",
    "Top-Down": "后端占比",
    IPC: "相对周期数",
  };
  let frames = [],
    step = 0,
    max = 0,
    timer,
    selected = 0;
  const forms = [$("form-a"), $("form-b")];
  function controls(form, c) {
    form.replaceChildren();
    for (const [key, spec] of Object.entries(fields)) {
      const label = document.createElement("label");
      const multi = ["trace", "code", "dataset", "sequence"].includes(key);
      if (multi) label.className = "multiline";
      label.textContent = spec.label;
      const el = document.createElement(spec.items ? "select" : multi ? "textarea" : "input");
      if (spec.items) spec.items.forEach((x) => el.add(new Option(x, x)));
      if (spec.min !== undefined)
        Object.assign(el, { type: "number", min: spec.min, max: spec.max, step: spec.step });
      if (multi) {
        el.rows = key === "code" ? 5 : 2;
        el.maxLength = 2500;
      }
      el.value = key === "code" ? c[key].replaceAll("; ", "\n") : c[key];
      el.name = key;
      el.required = true;
      label.append(el);
      form.append(label);
    }
    form.onsubmit = (e) => e.preventDefault();
    form.oninput = () => rebuild(step === max);

    form.parentNode.open = false;
  }
  function read(form) {
    const config = {};
    for (const [key, spec] of Object.entries(fields)) {
      const el = form.elements[key];
      const mode = form.elements.mode?.value;
      let hide = false;
      if (lab === "performance") {
        hide =
          key !== "mode" &&
          !{
            Roofline: ["peak", "bandwidth", "intensity"],
            Amdahl: ["serial", "cores"],
            "Top-Down": ["dataset"],
            IPC: ["dataset"],
          }[mode].includes(key);
        if (key === "dataset")
          el.parentNode.firstChild.textContent =
            mode === "IPC" ? "指令、周期、误预测（每行一组）" : "退休、错误推测、前端、后端（每行一组）";
      }
      if (lab === "cache") {
        if (key === "trace") hide = mode !== "自定义";
        if (key === "n") hide = mode === "自定义";
        if (key === "stride") hide = ["顺序", "自定义"].includes(mode);
      }
      el.parentNode.hidden = hide;
      if (!hide && !el.validity.valid) throw Error(spec.label + " · " + el.validationMessage);
      config[key] = typeof spec.initial === "number" ? Number(el.value) : el.value;
    }
    return config;
  }

  function trend(series, n, label) {
    const data = series.map((f) => f.value),
      high = Math.max(1, ...data);
    const x = (i) => 3 + (i * 394) / Math.max(1, data.length - 1),
      y = (v) => 55 - (50 * v) / high;
    return `<div class="trend"><span>${label}</span><b>${+(data[n] * 100).toFixed(1)}%</b></div>
      <svg class="spark" viewBox="0 0 400 60" preserveAspectRatio="none" aria-label="${label}">
      <path d="M3 5H397 M3 30H397 M3 55H397" stroke="var(--border)" fill="none"/>
      <polyline points="${data.map((v, i) => x(i) + "," + y(v)).join(" ")}" fill="none" stroke="currentColor" stroke-width="2"/>
      <path d="M${x(n)} 1V59" stroke="var(--text-soft)" stroke-dasharray="3 3"/>
      <circle cx="${x(n)}" cy="${y(data[n])}" r="4" fill="currentColor"/></svg>`;
  }
  function timing(f) {
    const end = f.timeline[0].length,
      start = Math.max(0, end - 14);
    const header = [...f.timeline[0].slice(start)].map((_, i) => `<i>${start + i + 1}</i>`).join("");
    const rows = f.timeline.map(
      (line, i) =>
        `<div><b>${i + 1} ${escape(f.names[i])}</b>${[...line.slice(start)].map((key) => `<i data-stage="${key}">${key}</i>`).join("")}</div>`,
    );
    return `<div class="cycles"><div><b>周期</b>${header}</div>${rows.join("")}</div>`;
  }
  function graph(f) {
    const len = f.names.length;
    const x = (i) => 26 + i * 62;
    return `<div class="deps">依赖图 · 指令编号，箭头指向消费者
      <svg viewBox="0 0 ${len * 62} 110" width="${len * 62}" height="110">
      ${f.edges
        .map(([i, j]) => {
          const h = Math.min(84, 18 + (j - i) * 12);
          return `<path d="M${x(i)} 79 C${x(i)} ${87 - h} ${x(j)} ${87 - h} ${x(j)} 75 m-4 -6 l4 7 4 -7" stroke="currentColor" fill="none" stroke-width="1.6"/>`;
        })
        .join("")}
      ${f.timeline.map((t, i) => `<circle cx="${x(i)}" cy="93" r="13" fill="${t.trim() ? "currentColor" : "var(--text-dim)"}"/><text x="${x(i)}" y="97" text-anchor="middle" fill="var(--panel)">${i + 1}</text>`).join("")}</svg></div>`;
  }
  function panel(series, k) {
    const n = Math.min(step, series.length) - 1,
      f = series[n];
    const cells = (f.cells || []).map((v) => `<span>${escape(v)}</span>`).join("");
    const flow = (f.flow || [])
      .map((v, i) => `<span class="${i === f.active ? "current" : ""}">${escape(v)}</span>`)
      .join("");
    const heat = f.heat
      ? `<div class="bank">组访问热力图 · 前 32 个不同组</div><div class="blocks">${f.heat.map(([g, count]) => `<span style="background:color-mix(in srgb,currentColor ${Math.min(38, 6 + count * 4)}%,var(--panel))">${g} × ${count}</span>`).join("")}</div>`
      : "";
    const view = $("view-" + k);
    view.innerHTML = `<p class="current-event">${escape(f.event)}<small>${n + 1} / ${series.length}</small></p>
    <div class="measures">${Object.entries(f.stats)
      .map(([key, v]) => `<div><small>${escape(key)}</small><strong>${escape(v)}</strong></div>`)
      .join("")}</div>
    <div class="signal">${flow}</div>
    ${f.timeline ? timing(f) : ""}
    ${f.bank ? `<div class="bank">${escape(f.bank)}</div><div class="blocks">${cells || "空"}</div>` : ""}
    <dl>${f.rows.map(([a, b]) => `<dt>${escape(a)}</dt><dd>${escape(b)}</dd>`).join("")}</dl>
    ${heat}${f.edges ? graph(f) : ""}
    ${trend(series, n, labels[lab] || labels[forms[k].elements.mode.value])}`;
    const cycle = view.querySelector(".cycles");
    if (cycle) cycle.scrollLeft = cycle.scrollWidth;
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    $("play").textContent = "播放";
  }
  function show(next) {
    step = Math.min(max, Math.max(1, next));
    $("position").value = step;
    $("counter").textContent = step + " / " + max;
    $("back").disabled = step === 1;
    $("next").disabled = step === max;
    frames.forEach(panel);
    if (step === max) pause();
  }
  function comparePredictors(config) {
    const target = ["BTB", "RAS"].includes(config.predictor);
    const choices = fields.predictor.items.filter((x) => ["BTB", "RAS"].includes(x) === target);
    const rows = choices.map((predictor) => {
      const trace = run({ ...config, predictor });
      const stats = trace.at(-1).stats;
      const warm = trace[Math.min(7, trace.length - 1)].stats;
      return (
        "<tr><td>" +
        [predictor, warm["准确率"], stats["准确率"], stats.MPKI, stats["模型位数"]].join("</td><td>") +
        "</td></tr>"
      );
    });
    $("predictors").innerHTML =
      '<h2>同一序列，横向比较</h2><p>使用 A 的全部输入，方向与目标分开比较。预热列取前 8 步或整段中较短者。</p><div class="table-scroll"><table><thead><tr><th>预测器</th><th>预热准确率</th><th>最终准确率</th><th>MPKI</th><th>模型位数</th></tr></thead><tbody>' +
      rows.join("") +
      "</tbody></table></div>";
  }
  function rebuild(end) {
    pause();
    let side = 0;
    try {
      const configs = forms.map((form, k) => {
        side = k;
        return read(form);
      });
      frames = configs.map((c, k) => {
        side = k;
        return run(c);
      });
      if (lab === "branch") comparePredictors(configs[0]);
      max = Math.max(...frames.map((f) => f.length));
      $("position").max = max;
      $("warning").textContent = "";
      $("transport").disabled = false;
      forms.forEach((form, k) => {
        const cfg = configs[k];
        const diff = Object.keys(fields).filter(
          (key) => !form.elements[key].parentNode.hidden && configs[0][key] !== configs[1][key],
        );
        const changes = diff
          .map((key) => fields[key].label.split("，")[0] + " " + String(cfg[key]).slice(0, 24))
          .join(" · ");
        $("diff-" + k).textContent = changes || "参数相同";
      });
      show(end ? max : step);
    } catch (err) {
      $("warning").textContent = (side ? "B" : "A") + " · " + err.message;
      $("transport").disabled = true;
      $("predictors")?.replaceChildren();
      for (const k of [0, 1]) $("view-" + k).replaceChildren();
    }
  }
  function preset() {
    selected = buttons.findIndex((a) => a.hash === location.hash);
    if (selected < 0) selected = 0;
    buttons.forEach((a, i) => a.setAttribute("aria-current", i === selected ? "true" : "false"));
    $("task").textContent = buttons[selected].dataset.task;
    forms.forEach((form, i) => controls(form, presets[selected][i]));
    rebuild(true);
  }
  $("reset").onclick = preset;
  $("back").onclick = () => {
    pause();
    show(step - 1);
  };
  $("next").onclick = () => {
    pause();
    show(step + 1);
  };
  $("first").onclick = () => {
    pause();
    show(1);
  };
  $("last").onclick = () => {
    pause();
    show(max);
  };
  $("position").oninput = (e) => {
    pause();
    show(+e.target.value);
  };
  $("play").onclick = () => {
    if (timer) return pause();
    if (step === max) show(1);
    $("play").textContent = "暂停";
    timer = setInterval(() => show(step + 1), +$("speed").value);
  };
  $("speed").onchange = () => {
    if (timer) {
      pause();
      $("play").click();
    }
  };
  $("copy-settings").onclick = () => {
    for (const [key, el] of Object.entries(fields))
      forms[1].elements[key].value = forms[0].elements[key].value;
    forms[1].parentNode.open = true;
    rebuild(true);
  };
  buttons.forEach((button) =>
    button.addEventListener("click", (event) => {
      event.preventDefault();
      if (button.hash !== location.hash) history.pushState(null, "", button.hash);
      preset();
    }),
  );
  window.addEventListener("hashchange", preset);
  window.addEventListener("pagehide", pause);
  preset();
})();
