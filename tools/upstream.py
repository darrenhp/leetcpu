"""Compare the public LeetCPU bundle, or import reviewed scraper snapshots."""
import argparse
import json
import sys
from pathlib import Path
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "src/data"
sys.path.insert(0, str(HERE / "leetcpu-scraper"))
from leetcpu_scraper.extractors import (
    count_placeholders, extract_bundle_datasets, extract_static_meta, pick_main_bundle,
)

SITE = "https://www.leetcpu.com/"
FILES = {"problems": "problems.json", "curriculum": "dataset_curriculum.json"}


def fetch(url):
    if not url.startswith(SITE):
        raise ValueError("无法识别原站资源地址")
    with urlopen(url, timeout=30) as response:
        return response.read().decode("utf-8")


def live():
    script = pick_main_bundle(extract_static_meta(fetch(SITE), SITE))
    if not script:
        raise ValueError("未找到原站数据包")
    print(script)
    return extract_bundle_datasets(fetch(script))


def read(directory):
    return {kind: json.loads((directory / name).read_text(encoding="utf-8"))
            for kind, name in FILES.items()}


def indexed(kind, rows):
    key = "slug" if kind == "problems" else "id"
    fields = {"title", key, "id"}
    fields.update(("solutionCode", "starterCode", "expectedOutput", "targets")
                  if kind == "problems" else ("sections", "metrics"))
    if not rows or count_placeholders(rows) or any(not fields <= row.keys() for row in rows):
        raise ValueError(f"{kind} 数据不完整，需检查抓取器")
    result = {row[key]: row for row in rows}
    if len(result) != len(rows) or len({row["id"] for row in rows}) != len(rows):
        raise ValueError(f"{kind} 有重复条目")
    return result


def compare(old, new):
    changes = []
    for kind in FILES:
        before = indexed(kind, old[kind])
        after = indexed(kind, new[kind])
        print(f"{kind}  {len(before)} → {len(after)}")
        for key in sorted(before.keys() | after.keys()):
            if key not in before:
                changes.append(f"+ {kind} {key}")
            elif key not in after:
                changes.append(f"- {kind} {key}")
            elif before[key] != after[key]:
                fields = sorted(k for k in before[key].keys() | after[key].keys()
                                if k not in before[key] or k not in after[key] or before[key][k] != after[key][k])
                changes.append(f"~ {kind} {key}  {', '.join(fields)}")
        if before == after and list(before) != list(after):
            changes.append(f"~ {kind} 顺序变化")
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-dir", type=Path, help="读取本地抓取结果，跳过联网")
    parser.add_argument("--apply", action="store_true", help="将已复核的本地快照写入 src/data")
    args = parser.parse_args()
    if args.apply and not args.from_dir:
        parser.error("--apply 需要指定 --from-dir")
    candidate = read(args.from_dir) if args.from_dir else live()
    current = read(DATA)
    changes = compare(current, candidate)
    if not changes:
        print("原站快照一致")
        return 0
    print("\n".join(changes))
    if not args.apply:
        return 1
    for kind, name in FILES.items():
        if current[kind] != candidate[kind]:
            path = DATA / name
            temp = path.with_suffix(".json.tmp")
            temp.write_text(json.dumps(candidate[kind], indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            temp.replace(path)
    print("已更新原站快照。请核对中文内容、编号与模块映射后重新构建。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
