"""Static landing pages, experiment instructions and cross-links."""
from html import escape
from laboratory import LABS


def cards():
    items = []
    for n, (slug, lab) in enumerate(LABS.items(), 1):
        tasks = "".join(f'<span>{name}</span>' for name, _ in lab.cases)
        items.append(f"""<a class="card lab-card" href="labs/{slug}.html">
          <small>{n:02} / {slug.upper()}</small>
          <h3>{lab.title}</h3><p>{lab.question}</p><div>{tasks}</div></a>""")
    return f"""<h1>微架构实验室</h1>
<p class="lead">从一个可复现的问题开始。选择预设，逐步观察状态变化，再调整一项参数，对照两次执行的差异。</p>
<div class="lab-intro"><b>{len(LABS)} 个专题　·　{sum(len(item.cases) for item in LABS.values())} 组对照实验</b>
<a href="labs/cache.html">从缓存缺失开始 →</a></div>
<div class="grid g2 guides">{"".join(items)}</div>
<p>模拟均在浏览器内运行，参数和输入保留在当前页面。每个专题列出模型边界。验证真实程序请使用<a href="tools.html">性能分析工具</a>。</p>"""


def related(slug, root, topics, translations, modules, articles):
    lab = LABS[slug]
    items = [(f'modules/{lab.module}.html', modules[lab.module]["zh"]),
             (f'tools.html#{lab.tool}', topics[lab.tool]),
             (f'reading/{lab.reading}.html', next(a["title"] for a in articles if a["slug"] == lab.reading))]
    items.extend((f'problems/{p}.html', translations[p]["zh"]) for p in lab.problems.split())
    return "".join(f'<a href="{root}{href}">{escape(title)}</a>' for href, title in items)


def experiment(slug, links):
    lab = LABS[slug]
    tasks = "".join(f'<a id="case-{n}" href="#case-{n}" data-task="{escape(task)}">{n}　{name}</a>'
                    for n, (name, task) in enumerate(lab.cases, 1))
    panels = "".join(f"""<section class="compare side-{side}">
      <details><summary><b>{side.upper()}</b> 调整参数 <span id="diff-{n}"></span></summary>
      <form id="form-{side}" class="controls"></form></details>
      <div id="view-{n}"></div></section>""" for n, side in enumerate("ab"))
    extra = ""
    if slug in ("ooo", "pipeline"):
        extra = """<p>每行一条指令，或用分号分隔。寄存器为 R0 到 R15。支持 <code>LD R1,[A]</code>、<code>ST [B],R2</code>、<code>ADD R2,R1,R3</code>、SUB、MUL。流水线还支持 BR。方括号中的名称表示内存地址。</p>"""
    return f"""<a class="crumb" href="../labs.html">← 微架构实验室</a>
<h1>{lab.title}</h1>
<p class="lead">{lab.question}</p>
<div id="workbench" data-lab="{slug}">
<nav class="case-list">{tasks}</nav>
<p id="task">{lab.cases[0][1]}</p>
<fieldset id="transport">
  <button id="first">起点</button><button id="back">后退</button>
  <button id="play">播放</button><button id="next">单步</button><button id="last">终点</button>
  <input type="range" aria-label="观察步骤" min="1" id="position"><output id="counter"></output>
  <select aria-label="播放速率" id="speed"><option value="1000">1 步/秒</option><option value="333" selected>3 步/秒</option><option value="100">10 步/秒</option><option value="25">40 步/秒</option></select>
</fieldset>
<div class="options"><span>初始显示最终结果，播放从第 1 步开始。较短的一侧停在终点。</span>
<button id="copy-settings">复制 A 到 B</button><button id="reset">恢复预设</button></div>
<div role="alert" id="warning"></div>
<noscript>启用 JavaScript 后可操作实验。</noscript>
<div class="comparisons">{panels}</div>
</div>
{'<div id="predictors"></div>' if slug == "branch" else ""}
<h2>如何读图</h2>
<p>{lab.limits}</p>{extra}
<h2>继续验证</h2><div class="lab-links">{links}</div>"""


def connections(active, root, mod_of):
    kind, _, value = active.partition(":")
    matches = []
    for slug, lab in LABS.items():
        if ((kind == "mod" and value == lab.module)
                or (kind == "prob" and value in lab.problems.split())
                or (kind == "art" and value == lab.reading)):
            matches.append(slug)
    if not matches and kind == "prob":
        matches = [slug for slug, lab in LABS.items() if lab.module == mod_of.get(value)]
    if not matches:
        return ""
    links = "".join(f'<a href="{root}labs/{slug}.html">{LABS[slug].title}</a>' for slug in matches)
    return f'<div class="lab-links"><b>关联实验</b>{links}<a href="{root}tools.html#{LABS[matches[0]].tool}">实测工具 →</a></div>'
