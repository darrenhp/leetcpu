/* LeetCPU 中文站 —— 搜索、主题切换、代码高亮与复制 */
(() => {
  "use strict";

  /* ---------- 主题 ---------- */
  const THEME_KEY = "leetcpu-theme";
  let saved;
  try { saved = localStorage.getItem(THEME_KEY); } catch {}
  // 默认浅色主题：不跟随系统的 prefers-color-scheme，仅在用户手动切换后记住选择。
  document.documentElement.dataset.theme = saved || "light";

  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem(THEME_KEY, next); } catch {}
    });
  });

  /* ---------- C 代码高亮 ---------- */
  const KEYWORDS = new Set(["if", "else", "for", "while", "do", "return", "break", "continue",
    "switch", "case", "default", "goto", "sizeof", "typedef", "struct", "union", "enum",
    "const", "static", "inline", "volatile", "restrict", "unsigned", "signed", "register"]);
  const TYPES = new Set(["int", "long", "short", "char", "float", "double", "void", "bool",
    "size_t", "int8_t", "int16_t", "int32_t", "int64_t", "uint8_t", "uint16_t", "uint32_t",
    "uint64_t", "unsigned int", "unsigned long", "unsigned char", "long long", "Node", "Particle"]);

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function highlight(src) {
    // 一次性扫描：注释 / 字符串 / 预处理 / 数字 / 标识符
    const out = [];
    let i = 0;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      // 行注释
      if (c === "/" && src[i + 1] === "/") {
        let j = src.indexOf("\n", i); if (j < 0) j = n;
        out.push(`<span class="k-com">${esc(src.slice(i, j))}</span>`); i = j; continue;
      }
      // 块注释
      if (c === "/" && src[i + 1] === "*") {
        let j = src.indexOf("*/", i + 2); j = j < 0 ? n : j + 2;
        out.push(`<span class="k-com">${esc(src.slice(i, j))}</span>`); i = j; continue;
      }
      // 预处理
      if (c === "#") {
        let j = i; while (j < n && src[j] !== "\n") j++;
        const line = src.slice(i, j);
        const m = line.match(/^#\s*\w+/);
        if (m) {
          out.push(`<span class="k-pre">${esc(m[0])}</span>` + esc(line.slice(m[0].length)));
        } else out.push(esc(line));
        i = j; continue;
      }
      // 字符串 / 字符
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < n && src[j] !== c) { if (src[j] === "\\") j++; j++; }
        j = Math.min(j + 1, n);
        out.push(`<span class="k-str">${esc(src.slice(i, j))}</span>`); i = j; continue;
      }
      // 数字
      if (/[0-9]/.test(c) && !/[A-Za-z_]/.test(src[i - 1] || "")) {
        let j = i; while (j < n && /[0-9a-fA-FxXuUlL.]/.test(src[j])) j++;
        out.push(`<span class="k-num">${esc(src.slice(i, j))}</span>`); i = j; continue;
      }
      // 标识符 / 关键字
      if (/[A-Za-z_]/.test(c)) {
        let j = i; while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j);
        // 函数调用：标识符后紧跟 (
        let k = j; while (k < n && src[k] === " ") k++;
        if (KEYWORDS.has(w)) out.push(`<span class="k-key">${esc(w)}</span>`);
        else if (TYPES.has(w)) out.push(`<span class="k-type">${esc(w)}</span>`);
        else if (src[k] === "(") out.push(`<span class="k-fn">${esc(w)}</span>`);
        else out.push(esc(w));
        i = j; continue;
      }
      out.push(esc(c)); i++;
    }
    return out.join("");
  }

  document.querySelectorAll("pre[data-code]").forEach((pre) => {
    pre.innerHTML = "<code>" + highlight(pre.getAttribute("data-code")) + "</code>";
  });

  /* ---------- 复制 ---------- */
  document.querySelectorAll(".copybtn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pre = btn.closest(".codeblock").querySelector("pre");
      const text = pre.getAttribute("data-code") || pre.innerText;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "已复制";
      } catch (e) {
        btn.textContent = "复制失败";
      }
      setTimeout(() => (btn.textContent = "复制"), 1600);
    });
  });

  /* ---------- 搜索 ---------- */
  const input = document.querySelector("#q");
  const box = document.querySelector("#results");
  let index = null;

  async function loadIndex() {
    if (index) return index;
    // 优先用构建期内嵌的索引（这样直接 file:// 打开也能搜索）
    if (window.__INDEX__) { index = window.__INDEX__; return index; }
    try {
      const root = document.body.dataset.root || "";
      const r = await fetch(root + "assets/search.json");
      index = await r.json();
    } catch (e) { index = []; }
    return index;
  }

  function render(q) {
    const terms = q.split(/\s+/);
    const items = index.map(it => {
      const title = (it.title + " " + it.zh).toLowerCase();
      const summary = [title, it.mod, it.bottleneck, it.sum].join(" ").toLowerCase();
      const body = (it.text || "").toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 10;
        else if (summary.includes(term)) score += 4;
        else if (body.includes(term)) score++;
        else return null;
      }
      return {it, score};
    }).filter(Boolean).sort((a,b) => b.score - a.score).map(match => match.it);
    if (!items.length) { box.innerHTML = '<div class="empty">没有匹配的内容</div>'; return; }
    // 索引里的 url 是相对站点根的，子页面（如 problems/xxx.html）要补上 data-root
    const root = document.body.dataset.root || "";
    box.innerHTML = items.map((it) => `
      <a href="${root}${it.url}">
        <div class="t">${esc(it.zh)}</div>
        <div class="d"><span class="kind" data-kind="${it.kind}">${it.kind}</span>${it.mod ? " · " + esc(it.mod) : ""}${it.bottleneck ? " · " + esc(it.bottleneck) : ""}</div>
      </a>`).join("");
  }

  if (input && box) {
    let timer = null;
    input.addEventListener("input", async () => {
      clearTimeout(timer);
      const q = input.value.trim().toLowerCase();
      if (!q) { box.classList.remove("show"); return; }
      await loadIndex();
      timer = setTimeout(() => { render(q); box.classList.add("show"); }, 90);
    });
    input.addEventListener("keydown", e => {
      if (e.key === "Escape") { clearTimeout(timer); box.classList.remove("show"); }
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".searchbox")) { clearTimeout(timer); box.classList.remove("show"); }
    });
    input.addEventListener("focus", async () => {
      if (input.value.trim()) { await loadIndex(); render(input.value.trim().toLowerCase()); box.classList.add("show"); }
    });
  }

  const root = document.body.dataset.root;
  const catalog = window.__INDEX__ || [];
  const key = "leetcpu-study-v1:" + new URL(root || "./", location.href).pathname;
  const labels = {done: "已完成", star: "收藏", later: "稍后读"};
  function readState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(key));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
    return {};
  }
  let state = readState();
  const flags = item => state[item.url] || {};
  function save(item, fields) {
    state = readState();
    state[item.url] = {...flags(item), ...fields};
    try { localStorage.setItem(key, JSON.stringify(state)); }
    catch {
      if (!document.querySelector("#storage-error")) {
        document.querySelector("main").insertAdjacentHTML("afterbegin", '<p id="storage-error">浏览器未允许存储，无法保存本次记录。</p>');
      }
    }
  }
  const current = catalog.find(item => new URL(root + item.url, location.href).pathname === location.pathname);
  const progress = document.querySelector("#progress");
  function renderStudy() {
    if (current) {
      const bar = document.querySelector("#actions");
      bar.replaceChildren();
      for (const [flag, title] of Object.entries(labels)) {
        const button = document.createElement("button");
        button.type = "button";
        const active = !!flags(current)[flag];
        button.textContent = (active ? "✓ " : "") + (flag === "done" && !active ? "标记完成" : title);
        button.setAttribute("aria-pressed", String(active));
        button.onclick = () => {
          save(current, {[flag]: !active});
          renderStudy();
          document.querySelectorAll("#actions button")[Object.keys(labels).indexOf(flag)].focus();
        };
        bar.append(button);
      }
    }
    if (!progress) return;
    const problems = catalog.filter(it => it.kind === "题目");
    const done = problems.filter(it => flags(it).done).length;
    progress.innerHTML = `<h2>完成 ${done} / ${problems.length} 题</h2><progress value="${done}" max="${problems.length}"></progress>`;
    for (const [flag, title] of Object.entries({visited:"最近访问", ...labels})) {
      const list = catalog.filter(it => flags(it)[flag]).sort((a,b) => flags(b).visited - flags(a).visited);
      const shown = flag === "visited" ? list.slice(0,10) : list;
      const heading = document.createElement("h2");
      heading.textContent = title + " · " + shown.length;
      progress.append(heading);
      if (!shown.length) progress.insertAdjacentHTML("beforeend", '<p class="sub">暂无记录</p>');
      for (const it of shown) {
        const link = document.createElement("a");
        link.href = it.url;
        link.textContent = it.kind + "　" + it.zh;
        progress.append(link);
      }
    }
  }
  if (current) {
    document.querySelector("main h1").insertAdjacentHTML("afterend", '<div id="actions" class="controls"></div>');
    save(current, {visited: Date.now()});
  }
  renderStudy();

  const filterBar = document.querySelector("#filters");
  let selectedModule = "all";
  function filterProblems() {
    if (!filterBar) return;
    const kind = document.querySelector("#kind").value;
    const level = document.querySelector("#level").value;
    const status = document.querySelector("#status").value;
    let count = 0;
    for (const row of document.querySelectorAll("#plist tr")) {
      const link = row.querySelector("a");
      const record = state[link.getAttribute("href")] || {};
      link.classList.toggle("completed", !!record.done);
      row.hidden = (selectedModule !== "all" && selectedModule !== row.dataset.mod) ||
        (kind && kind !== row.dataset.kind) || (level && level !== row.dataset.level) ||
        (status && (status === "todo" ? !!record.done : !record[status]));
      if (!row.hidden) count++;
    }
    document.querySelector("#match").textContent = "匹配 " + count + " 题";
    for (const btn of filterBar.querySelectorAll("button")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === selectedModule));
    }
  }
  if (filterBar) {
    filterBar.addEventListener("click", e => {
      const btn = e.target.closest("button[data-filter]");
      if (!btn) return;
      selectedModule = btn.dataset.filter;
      filterProblems();
    });
    document.querySelectorAll("main select").forEach(el => el.addEventListener("change", filterProblems));
    filterProblems();
  }

  function refresh() {
    state = readState();
    renderStudy();
    filterProblems();
  }
  window.addEventListener("storage", refresh);
  window.addEventListener("pageshow", refresh);

  for (const cmd of document.querySelectorAll(".commands code")) {
    const btn = document.createElement("button");
    btn.textContent = "复制";
    btn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(cmd.textContent);
        btn.textContent = "已复制";
      } catch { btn.textContent = "请手动复制"; }
      setTimeout(() => btn.textContent = "复制", 1600);
    };
    cmd.after(btn);
  }
  for (const table of document.querySelectorAll("main table")) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    table.before(scroll);
    scroll.append(table);
  }
  function openAnswer() {
    const section = document.getElementById(location.hash.slice(1));
    const answer = section?.closest("details.answer");
    if (answer) {
      answer.open = true;
      section.scrollIntoView();
    }
  }
  window.addEventListener("hashchange", openAnswer);
  openAnswer();

  /* ---------- 侧边栏交互 ---------- */
  // 1. 点击分组标题链接直接跳转，不触发 <summary> 折叠
  document.querySelectorAll(".sidebar .side-title").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.stopPropagation();
    });
  });

  // 2. 侧边栏折叠手风琴联动：打开一个时自动收起其他
  document.querySelectorAll(".sidebar details.side-group").forEach((group) => {
    group.addEventListener("toggle", () => {
      if (group.open) {
        document.querySelectorAll(".sidebar details.side-group").forEach((other) => {
          if (other !== group && other.open) {
            other.open = false;
          }
        });
      }
    });
  });
})();
