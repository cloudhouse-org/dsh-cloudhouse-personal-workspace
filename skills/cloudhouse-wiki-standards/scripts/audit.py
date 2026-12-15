#!/usr/bin/env python3
"""Read-only wiki audit: traverse nodes, measure doc bodies, classify pages.

Usage:
  python3 audit.py --space-id <SPACE_ID> --out manifest.tsv
  python3 audit.py --node-token <WIKI_URL> [--include-children] --out manifest.tsv
  python3 audit.py --all-team --exclude-space-id <EXCLUDE_SPACE_ID> --out manifest.tsv
"""

import argparse
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys

LARK = os.environ.get("LARK_CLI", "lark-cli")
WIKI_LINK_RE = re.compile(r"/wiki/([A-Za-z0-9_-]+)")
PLACEHOLDER_MARKERS = (
    "在首页你可以对空间进行说明",
    "这里你可以描述知识空间建设的目标和意义",
)


def run(args, timeout=90):
    exe = shutil.which(LARK) or LARK
    try:
        p = subprocess.run(
            [exe] + args, capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        return None, "timeout"
    except OSError:
        return None, "lark-cli unavailable"
    if p.returncode != 0:
        return None, f"lark-cli exit {p.returncode}"
    try:
        result = json.loads(p.stdout)
    except json.JSONDecodeError:
        return None, "invalid json"
    if not isinstance(result, dict) or result.get("ok") is not True or not isinstance(result.get("data"), dict):
        return None, "missing or unsuccessful result"
    return result["data"], None


def list_all(command, field, flags=None):
    args = ["wiki", command, "--as", "user", "--format", "json",
            "--page-all", "--page-limit", "0"] + (flags or [])
    data, err = run(args)
    if err or not isinstance(data.get(field), list) or data.get("has_more"):
        raise RuntimeError(f"{command} failed: {err or 'incomplete page'}")
    return data[field]


def list_spaces():
    return {str(s["space_id"]): s for s in list_all("+space-list", "spaces")}


def list_nodes(space_id, parent=""):
    flags = ["--space-id", space_id]
    if parent:
        flags += ["--parent-node-token", parent]
    return list_all("+node-list", "nodes", flags)


def get_node(token):
    node, err = run(["wiki", "+node-get", "--node-token", token, "--as", "user", "--format", "json"])
    if err or not node.get("space_id") or not node.get("node_token"):
        raise RuntimeError(f"node-get failed: {err or 'missing node or space'}")
    return node


def traverse(space, nodes=None, parent="", depth=0, out=None, seen=None):
    if out is None:
        out = []
    if seen is None:
        seen = set()
    for node in nodes if nodes is not None else list_nodes(space, parent):
        token = node.get("node_token")
        if not token or token in seen:
            raise RuntimeError("missing or repeated node token, check for a cycle")
        if str(node.get("space_id", space)) != space or (parent and node.get("parent_node_token") != parent):
            raise RuntimeError("node outside requested space or parent")
        seen.add(token)
        out.append(dict(node, depth=depth, space_id=space))
        if node.get("has_child"):
            traverse(space, parent=token, depth=depth + 1, out=out, seen=seen)
    return out


def fetch_document(node):
    if node.get("obj_type") != "docx":
        return "", None
    token = node.get("obj_token")
    if not token:
        return "", "missing document token"
    data, err = run(["docs", "+fetch", "--doc", token, "--as", "user",
                     "--doc-format", "markdown", "--format", "json"])
    if err:
        return "", err
    document = data.get("document")
    if not isinstance(document, dict) or not isinstance(document.get("content"), str):
        return "", "missing document content"
    if data.get("has_more") or document.get("has_more") or document.get("truncated"):
        return "", "incomplete document"
    return document["content"], None


def text_without_markup(content):
    text = re.sub(r"<title>.*?</title>", " ", content, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def has_sentence(text):
    return bool(re.search(r"[。！？；.!?;]", text))


def classify(node, body_chars, content, descendants):
    title = node.get("title", "")
    obj_type = node.get("obj_type", "")
    if obj_type != "docx":
        return "content", "non_docx", "skip"
    if body_chars is None:
        return "unknown", "broken", "blocked"
    if any(marker in content for marker in PLACEHOLDER_MARKERS):
        return "home", "template", "overwrite"
    if body_chars <= 12:
        short_body = re.sub(r"^#\s+" + re.escape(title) + r"\s*$", "", content, flags=re.M).strip()
        if short_body and short_body != title and short_body.upper() not in ("TBD", "TBD."):
            return "content", "thin", "skip"
        page_type = "directory" if node.get("has_child") else "content"
        if title == "首页":
            page_type = "home"
        return page_type, "blank", "overwrite"
    text = text_without_markup(content)
    if body_chars <= 160 and ("TBD" in content.upper() or (len(text) < 40 and not has_sentence(text))):
        page_type = "directory" if node.get("has_child") else "content"
        if title == "首页":
            page_type = "home"
        return page_type, "effectively_blank", "review"
    if title == "首页":
        return "home", "normal", "review"
    if node.get("has_child"):
        return "directory", "thin" if body_chars < 200 else "normal", "skip"
    if any(k in title for k in ("日志", "记录", "待处理")):
        return "record", "normal", "skip"
    return "content", "thin" if body_chars < 200 else "normal", "skip"


def detect_index_kind(node, content):
    """Classify navigation pages: home / pure_index / semi_index / none."""
    if node.get("title") == "首页" and not node.get("parent_node_token"):
        return "home", "home", 40
    if not content or node.get("obj_type") != "docx":
        return "none", "", ""
    parts = re.split(r"^##\s+(.+?)\s*$", content, flags=re.M)
    if len(parts) < 5:
        return "none", "", ""
    sections = {}
    for i in range(1, len(parts) - 1, 2):
        title = re.sub(r"[*_`#]+", "", parts[i]).strip()
        if title:
            sections[title] = parts[i + 1]
    if "子页面索引" not in sections or "页面结构" not in sections:
        return "none", "", ""
    preamble = re.sub(r"^#\s+.*$", "", parts[0], flags=re.M)
    preamble = re.sub(r"^>\s*本页为索引页\s*$", "", preamble, flags=re.M).strip()
    pure = {"页面指引", "子页面索引", "页面结构"}
    guide = sections.get("页面指引", "")
    guide_blocks = [b for b in re.split(r"\n\s*\n", guide.strip()) if b.strip()]
    guide_has_extra = bool(
        len(guide_blocks) > 1
        or re.search(r"^\s*\|.*\|\s*$", guide, re.M)
        or re.search(r"^\s*(?:[-*+]|\d+\.)\s+", guide, re.M)
        or re.search(r"^###", guide, re.M)
        or "<table" in guide
        or "<figure" in guide
        or "![" in guide
    )
    if not preamble and "页面指引" in sections and set(sections) <= pure and not guide_has_extra:
        return "pure_index", "pure", 50
    return "semi_index", "semi", 30


def index_status(node, content, all_nodes):
    if not content:
        return ""
    actual = set(WIKI_LINK_RE.findall(content))
    if node.get("title") == "首页":
        expected = {n["node_token"] for n in all_nodes if n.get("title") != "首页"}
    elif node.get("has_child"):
        expected = {
            n["node_token"] for n in all_nodes
            if node["node_token"] in n.get("_path", [])
            and n["node_token"] != node["node_token"]
        }
    else:
        return ""
    if actual == expected:
        return "ok"
    missing = expected - actual
    extra = actual - expected
    return f"outdated(missing={len(missing)},extra={len(extra)})"


def build_paths(nodes):
    by_token = {n["node_token"]: n for n in nodes}
    for n in nodes:
        path = []
        cur = n
        seen = set()
        while cur:
            path.append(cur["node_token"])
            parent = cur.get("parent_node_token")
            if not parent or parent in seen:
                break
            seen.add(parent)
            cur = by_token.get(parent)
        n["_path"] = path


def main():
    ap = argparse.ArgumentParser()
    scope = ap.add_mutually_exclusive_group(required=True)
    scope.add_argument("--space-id", action="append", default=[])
    scope.add_argument("--all-team", action="store_true")
    scope.add_argument("--node-token", help="One Wiki URL or token; never expands to the whole space")
    ap.add_argument("--include-children", action="store_true", help="Also traverse the requested node's subtree")
    ap.add_argument("--exclude-space-id", action="append", default=[])
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--check-index", action="store_true")
    args = ap.parse_args()

    if args.include_children and not args.node_token:
        ap.error("--include-children requires --node-token")
    if args.exclude_space_id and not args.all_team:
        ap.error("--exclude-space-id requires --all-team")
    if args.workers < 1:
        ap.error("--workers must be positive")
    if args.out.lower().endswith(".json"):
        ap.error("--out must identify the TSV, a separate JSON file is also created")
    root = None
    if args.node_token:
        root = get_node(args.node_token)
        sid = str(root["space_id"])
        spaces = {sid: {"space_id": sid}}
    else:
        known = list_spaces()
        if args.all_team:
            spaces = {sid: s for sid, s in known.items()
                      if sid not in args.exclude_space_id and "示例" not in s.get("name", "")}
        else:
            spaces = {sid: known.get(sid, {"space_id": sid}) for sid in args.space_id}
    if not spaces:
        raise SystemExit("no matching spaces")
    rows = []
    for sid, space in spaces.items():
        space_name = space.get("name", sid)
        if root and not args.include_children:
            nodes = [dict(root, space_id=sid, depth=0)]
        else:
            nodes = traverse(sid, [root] if root else None)
        build_paths(nodes)
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
            documents = list(pool.map(fetch_document, nodes))

        for node, (content, err) in zip(nodes, documents):
            chars = None if err else len(content)
            limited = bool(root and (not args.include_children or node.get("title") == "首页"))
            page_type, status, action = classify(node, chars, content, nodes)
            index_kind, mindmap_preset, mindmap_cap = (
                detect_index_kind(node, content) if args.check_index else ("", "", "")
            )
            rows.append({
                "space_id": sid,
                "space_name": space_name,
                "node_token": node["node_token"],
                "obj_token": node.get("obj_token", ""),
                "parent_node_token": node.get("parent_node_token", ""),
                "title": node.get("title", ""),
                "depth": node.get("depth", 0),
                "has_child": bool(node.get("has_child")),
                "obj_type": node.get("obj_type", ""),
                "body_chars": "" if chars is None else chars,
                "page_type": page_type,
                "status": status,
                "action": action,
                "description": "",
                "expected_rows": "" if limited else len([
                    n for n in nodes
                    if node["node_token"] in n.get("_path", [])
                    and n["node_token"] != node["node_token"]
                ]) if node.get("has_child") else 0,
                "expected_links": "",
                "index_status": ("scope_limited" if limited else index_status(node, content, nodes))
                if args.check_index and not err else "",
                "index_kind": index_kind,
                "mindmap_preset": mindmap_preset,
                "mindmap_cap": mindmap_cap,
                "revision_id": "",
                "history_anchor": "",
                "verified": "",
                "notes": err or "",
            })
        print(f"{space_name}: {len(nodes)} nodes", file=sys.stderr)

    fields = list(rows[0].keys()) if rows else []
    out_json = os.path.splitext(args.out)[0] + ".json"
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write("\t".join(fields) + "\n")
        for row in rows:
            f.write("\t".join(
                str(row.get(k, "")).replace("\t", " ").replace("\n", " ")
                for k in fields
            ) + "\n")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({"spaces": spaces, "nodes": rows}, f, ensure_ascii=False, indent=2)
    print(f"wrote {args.out} and {out_json}", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, KeyError, ValueError, TypeError, AttributeError) as exc:
        sys.exit(f"Wiki 巡检未完成，{exc}")
