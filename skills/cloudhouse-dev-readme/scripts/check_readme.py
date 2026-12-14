#!/usr/bin/env python3
"""Offline structural and link checks for CloudHouse README files.

Only the Python standard library is used. The checker intentionally does not
access GitHub or other network services; semantic checks remain the agent's
responsibility.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Optional
from urllib.parse import unquote, urlsplit


MAX_GITHUB_BYTES = 500 * 1024
TOC_LINE_THRESHOLD = 100

SEVERITY_ORDER = {"error": 0, "warning": 1, "info": 2}

HEADING_ALIASES = {
    "table of contents": "toc",
    "目录": "toc",
    "security": "security",
    "安全": "security",
    "background": "background",
    "背景": "background",
    "install": "install",
    "installation": "install",
    "安装": "install",
    "usage": "usage",
    "使用": "usage",
    "api": "api",
    "maintainer": "maintainers",
    "maintainers": "maintainers",
    "维护者": "maintainers",
    "thanks": "thanks",
    "credits": "thanks",
    "acknowledgements": "thanks",
    "acknowledgments": "thanks",
    "致谢": "thanks",
    "contributing": "contributing",
    "contribution": "contributing",
    "贡献": "contributing",
    "license": "license",
    "许可证": "license",
}

SECTION_RANK = {
    "security": 0,
    "background": 1,
    "install": 2,
    "usage": 3,
    "api": 4,
    "maintainers": 5,
    "thanks": 6,
    "contributing": 7,
    "license": 8,
}

REQUIRED_SECTIONS = {"contributing", "license"}
CODE_REQUIRED_SECTIONS = {"install", "usage"}

FENCE_OPEN_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
HEADING_RE = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.+?)\s*$")
TOC_ITEM_RE = re.compile(
    r"^\s*(?:[-*+]|\d+[.)])\s+\[([^\]]+)\]\(#([^)\s]+)\)\s*$"
)
INLINE_LINK_RE = re.compile(
    r"(!?)\[([^\]]*)\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+[\"'][^\"']*[\"'])?\s*\)"
)
REFERENCE_LINK_RE = re.compile(r"(!?)\[([^\]]+)\]\[([^\]]*)\]")
REFERENCE_DEF_RE = re.compile(r"^ {0,3}\[([^\]]+)\]:\s*(<[^>]+>|\S+)")
PLACEHOLDER_RE = re.compile(
    r"<(?:项目|仓库|文档|徽章|language|VARIABLE_NAME|SPDX|LICENSE|版权|姓名|团队|"
    r"Issue|CONTRIBUTING|CoC|安全|可|一句|用|列|说明|是否)[^>]*>|"
    r"\b(?:TODO|TBD|FIXME)\b|待补充|待定",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Heading:
    level: int
    text: str
    line: int
    anchor: str


@dataclass(frozen=True)
class Diagnostic:
    severity: str
    code: str
    message: str
    line: Optional[int] = None

    def as_dict(self) -> dict:
        result = {
            "severity": self.severity,
            "code": self.code,
            "message": self.message,
        }
        if self.line is not None:
            result["line"] = self.line
        return result


def strip_html_comments(text: str) -> str:
    """Remove HTML comments while preserving line numbers."""

    def replace(match: re.Match[str]) -> str:
        return "\n" * match.group(0).count("\n")

    return re.sub(r"<!--.*?-->", replace, text, flags=re.DOTALL)


def fence_map(lines: Iterable[str]) -> tuple[list[bool], list[tuple[int, str]]]:
    """Return a code-fence mask and unclosed fence diagnostics."""

    masked: list[bool] = []
    unclosed: list[tuple[int, str]] = []
    active_char: Optional[str] = None
    active_length = 0
    opening_line = 0

    for number, line in enumerate(lines, start=1):
        if active_char is None:
            match = FENCE_OPEN_RE.match(line)
            if match:
                marker = match.group(1)
                active_char = marker[0]
                active_length = len(marker)
                opening_line = number
                masked.append(True)
            else:
                masked.append(False)
            continue

        masked.append(True)
        closing = re.match(r"^ {0,3}([`~]+)[ \t]*$", line)
        if (
            closing
            and closing.group(1)[0] == active_char
            and len(closing.group(1)) >= active_length
        ):
            active_char = None
            active_length = 0

    if active_char is not None:
        unclosed.append((opening_line, active_char))
    return masked, unclosed


def mask_inline_code(line: str) -> str:
    """Mask inline code spans so their contents are not parsed as Markdown."""

    result: list[str] = []
    index = 0
    while index < len(line):
        if line[index] != "`":
            result.append(line[index])
            index += 1
            continue
        end = index
        while end < len(line) and line[end] == "`":
            end += 1
        run_length = end - index
        closing = line.find("`" * run_length, end)
        if closing == -1:
            result.append(line[index:end])
            index = end
            continue
        result.append(" " * (closing + run_length - index))
        index = closing + run_length
    return "".join(result)


def github_slug(text: str) -> str:
    """Approximate GitHub's heading slug algorithm for local anchor checks."""

    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.lower()

    kept: list[str] = []
    for char in text:
        category = unicodedata.category(char)
        if char in "-_" or char.isspace() or category[0] in {"L", "N"}:
            kept.append(char)
        elif category in {"Mn", "Mc", "Me"}:
            kept.append(char)
    return re.sub(r"\s", "-", "".join(kept).strip())


def visible_heading_text(text: str) -> str:
    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("`", "")
    text = re.sub(r"[*_~]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def canonical_heading(text: str) -> Optional[str]:
    normalized = visible_heading_text(text).lower()
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return HEADING_ALIASES.get(normalized)


def parse_headings(lines: list[str], masked: list[bool]) -> list[Heading]:
    headings: list[Heading] = []
    anchor_counts: Counter[str] = Counter()
    for number, (line, in_code) in enumerate(zip(lines, masked), start=1):
        if in_code:
            continue
        match = HEADING_RE.match(line)
        if not match:
            continue
        text = re.sub(r"\s+#+\s*$", "", match.group(2)).strip()
        base_anchor = github_slug(text)
        count = anchor_counts[base_anchor]
        anchor_counts[base_anchor] += 1
        anchor = base_anchor if count == 0 else f"{base_anchor}-{count}"
        headings.append(Heading(len(match.group(1)), text, number, anchor))
    return headings


def infer_repo_root(readme_path: Path) -> Path:
    start = readme_path.parent.resolve()
    for candidate in (start, *start.parents):
        if (candidate / ".git").exists():
            return candidate
    return start


def find_package_json(readme_path: Path, repo_root: Path) -> Optional[Path]:
    start = readme_path.parent.resolve()
    root = repo_root.resolve()
    for candidate in (start, *start.parents):
        if (candidate / "package.json").is_file():
            return candidate / "package.json"
        if candidate == root:
            break
    return None


def line_without_visible_content(line: str) -> bool:
    stripped = line.strip()
    if not stripped:
        return True
    if stripped.startswith("<!--") or stripped.startswith("-->"):
        return True
    if stripped.startswith("[![") or stripped.startswith("!["):
        return True
    if re.fullmatch(r"!?\[[^\]]*\]\([^)]*\)", stripped):
        return True
    if re.fullmatch(r"!\[[^\]]*\]\[[^\]]*\]", stripped):
        return True
    if re.fullmatch(r"<img\b[^>]*>", stripped, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"<a\b[^>]*>\s*<img\b[^>]*>\s*</a>", stripped, flags=re.IGNORECASE):
        return True
    return False


def find_short_description(
    lines: list[str], masked: list[bool], title: Heading, first_h2_line: Optional[int]
) -> Optional[tuple[int, str]]:
    end_line = first_h2_line if first_h2_line is not None else len(lines) + 1
    for index in range(title.line, end_line - 1):
        if masked[index]:
            continue
        line = lines[index].strip()
        if line_without_visible_content(line):
            continue
        return index + 1, line
    return None


def section_bodies(
    lines: list[str], headings: list[Heading]
) -> dict[str, tuple[int, int]]:
    bodies: dict[str, tuple[int, int]] = {}
    h2s = [heading for heading in headings if heading.level == 2]
    for index, heading in enumerate(h2s):
        end = h2s[index + 1].line - 1 if index + 1 < len(h2s) else len(lines)
        bodies.setdefault(heading.anchor, (heading.line, end))
    return bodies


def has_fenced_code(lines: list[str], start: int, end: int) -> bool:
    for line in lines[start:end]:
        if FENCE_OPEN_RE.match(line):
            return True
    return False


def body_has_content(lines: list[str], start: int, end: int) -> bool:
    for line in lines[start:end]:
        if line.strip() and not line.strip().startswith("<!--"):
            return True
    return False


def parse_reference_definitions(lines: list[str], masked: list[bool]) -> dict[str, str]:
    definitions: dict[str, str] = {}
    for line, in_code in zip(lines, masked):
        if in_code:
            continue
        match = REFERENCE_DEF_RE.match(mask_inline_code(line))
        if match:
            label = re.sub(r"\s+", " ", match.group(1).strip()).lower()
            definitions[label] = match.group(2).strip("<>")
    return definitions


def iter_link_targets(
    lines: list[str], masked: list[bool], references: dict[str, str]
) -> Iterable[tuple[int, str]]:
    for number, (raw_line, in_code) in enumerate(zip(lines, masked), start=1):
        if in_code:
            continue
        line = mask_inline_code(raw_line)
        for match in INLINE_LINK_RE.finditer(line):
            target = match.group(3).strip("<>")
            yield number, target
        for match in REFERENCE_LINK_RE.finditer(line):
            label = (match.group(3) or match.group(2)).strip().lower()
            label = re.sub(r"\s+", " ", label)
            if label in references:
                yield number, references[label]


def resolve_local_target(
    target: str, readme_path: Path, repo_root: Path
) -> tuple[Optional[Path], Optional[str]]:
    parts = urlsplit(target)
    if parts.scheme or parts.netloc:
        return None, None
    path = unquote(parts.path)
    anchor = unquote(parts.fragment) if parts.fragment else None
    if not path:
        return readme_path.resolve(), anchor or None
    if path.startswith("/"):
        resolved = (repo_root / path.lstrip("/")).resolve()
    else:
        resolved = (readme_path.parent / path).resolve()
    return resolved, anchor or None


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def check_readme(
    path: Path, repo_root: Path, repo_type: str
) -> tuple[list[Diagnostic], dict]:
    diagnostics: list[Diagnostic] = []
    path = path.resolve()
    try:
        raw = read_text(path)
    except UnicodeDecodeError:
        return [
            Diagnostic("error", "encoding", "README 必须是 UTF-8 文本。")
        ], {"path": str(path), "line_count": 0}
    except OSError as exc:
        return [
            Diagnostic("error", "read-failed", f"无法读取文件：{exc}")
        ], {"path": str(path), "line_count": 0}

    lines = raw.splitlines()
    cleaned = strip_html_comments(raw)
    cleaned_lines = cleaned.splitlines()
    # Preserve a one-to-one line mapping when the source has no trailing newline.
    if len(cleaned_lines) < len(lines):
        cleaned_lines.extend([""] * (len(lines) - len(cleaned_lines)))
    masked, unclosed = fence_map(cleaned_lines)
    headings = parse_headings(cleaned_lines, masked)
    h1s = [heading for heading in headings if heading.level == 1]
    h2s = [heading for heading in headings if heading.level == 2]

    if path.name != "README.md" and not re.fullmatch(
        r"README\.[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*\.md", path.name
    ):
        diagnostics.append(
            Diagnostic(
                "error",
                "filename",
                "CloudHouse README 必须命名为 README.md；多语言版本使用 README.<BCP 47>.md。",
            )
        )

    file_size = path.stat().st_size
    if file_size > MAX_GITHUB_BYTES:
        diagnostics.append(
            Diagnostic(
                "error",
                "file-too-large",
                f"文件为 {file_size} 字节，超过 GitHub 500 KiB 展示限制。",
            )
        )

    for line_number, marker in unclosed:
        diagnostics.append(
            Diagnostic(
                "error",
                "unclosed-code-fence",
                f"代码块未闭合（起始标记 {marker}）。",
                line_number,
            )
        )

    if len(h1s) != 1:
        diagnostics.append(
            Diagnostic(
                "error",
                "title-count",
                f"README 必须且只能有一个一级标题；当前为 {len(h1s)} 个。",
                h1s[0].line if h1s else 1,
            )
        )

    title = h1s[0] if h1s else None
    if title:
        first_content_line = next(
            (
                number
                for number, line in enumerate(cleaned_lines, start=1)
                if line.strip()
            ),
            None,
        )
        if first_content_line != title.line:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "title-position",
                    "一级标题必须是正文第一个可见元素。",
                    title.line,
                )
            )

    first_h2_line = h2s[0].line if h2s else None
    short_description = None
    if title:
        short_description = find_short_description(
            cleaned_lines, masked, title, first_h2_line
        )
    if not short_description:
        diagnostics.append(
            Diagnostic("error", "short-description-missing", "缺少标题后的独立短描述。")
        )
    else:
        short_line, short_text = short_description
        if short_text.startswith(">"):
            diagnostics.append(
                Diagnostic(
                    "error",
                    "short-description-quote",
                    "短描述不能以 > 开头。",
                    short_line,
                )
            )
        if len(short_text) >= 120:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "short-description-length",
                    f"短描述为 {len(short_text)} 个字符，必须少于 120 个字符。",
                    short_line,
                )
            )
        if re.match(r"^(?:[-*+]|\d+[.)])\s+", short_text):
            diagnostics.append(
                Diagnostic(
                    "error",
                    "short-description-list",
                    "短描述必须是独立句子，不能使用列表。",
                    short_line,
                )
            )
        next_index = short_line
        if (
            next_index < len(cleaned_lines)
            and cleaned_lines[next_index].strip()
            and not masked[next_index]
            and not line_without_visible_content(cleaned_lines[next_index].strip())
            and (first_h2_line is None or next_index + 1 < first_h2_line)
        ):
            diagnostics.append(
                Diagnostic(
                    "error",
                    "short-description-multiline",
                    "短描述必须单独占一行，与后续正文之间留空行。",
                    short_line,
                )
            )

    package_json = find_package_json(path, repo_root)
    package_description: Optional[str] = None
    if package_json:
        try:
            package_data = json.loads(read_text(package_json))
            if isinstance(package_data, dict):
                value = package_data.get("description")
                if isinstance(value, str) and value.strip():
                    package_description = value.strip()
        except (OSError, json.JSONDecodeError):
            diagnostics.append(
                Diagnostic(
                    "warning",
                    "package-description-unreadable",
                    f"无法读取 {package_json.name} 的 description，请人工核对短描述。",
                )
            )
    if short_description and package_description:
        if short_description[1] != package_description:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "description-mismatch",
                    "短描述必须与 package.json 的 description 完全一致。",
                    short_description[0],
                )
            )

    canonical_h2: list[tuple[Heading, Optional[str]]] = [
        (heading, canonical_heading(heading.text)) for heading in h2s
    ]
    known_counts = Counter(
        canonical for _, canonical in canonical_h2 if canonical is not None
    )
    for canonical, count in known_counts.items():
        if count > 1:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "duplicate-section",
                    f"章节 {canonical} 出现了 {count} 次。",
                )
            )

    toc_heading = next(
        (heading for heading, canonical in canonical_h2 if canonical == "toc"), None
    )
    if toc_heading and h2s[0] is not toc_heading:
        diagnostics.append(
            Diagnostic(
                "error",
                "toc-position",
                "目录必须是第一个二级标题。",
                toc_heading.line,
            )
        )
    if len(lines) >= TOC_LINE_THRESHOLD and toc_heading is None:
        diagnostics.append(
            Diagnostic(
                "error",
                "toc-required",
                f"README 达到 {TOC_LINE_THRESHOLD} 行，必须提供手工目录。",
            )
        )

    required = set(REQUIRED_SECTIONS)
    if repo_type == "code":
        required |= CODE_REQUIRED_SECTIONS
    present = {canonical for _, canonical in canonical_h2 if canonical is not None}
    for section in sorted(required - present):
        diagnostics.append(
            Diagnostic(
                "error",
                "required-section-missing",
                f"缺少必填章节：{section}。",
            )
        )

    previous_rank: Optional[int] = None
    seen_usage = False
    extra_sections_closed = False
    for heading, canonical in canonical_h2:
        if canonical == "toc":
            continue
        if canonical == "security" and seen_usage and not extra_sections_closed:
            # Standard Readme allows Security to be an extra section after Usage.
            continue
        if canonical is None:
            if not seen_usage or extra_sections_closed:
                diagnostics.append(
                    Diagnostic(
                        "error",
                        "extra-section-position",
                        "额外章节必须放在“使用”之后、“API/维护者”之前。",
                        heading.line,
                    )
                )
            continue
        rank = SECTION_RANK[canonical]
        if previous_rank is not None and rank < previous_rank:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "section-order",
                    f"章节 {canonical} 的顺序不正确。",
                    heading.line,
                )
            )
        if canonical == "usage":
            seen_usage = True
        if canonical in {"api", "maintainers", "thanks", "contributing", "license"}:
            extra_sections_closed = True
        previous_rank = max(previous_rank, rank) if previous_rank is not None else rank

    license_heading = next(
        (heading for heading, canonical in canonical_h2 if canonical == "license"), None
    )
    if license_heading and h2s and h2s[-1] is not license_heading:
        diagnostics.append(
            Diagnostic(
                "error",
                "license-not-last",
                "许可证必须是最后一个二级章节。",
                license_heading.line,
            )
        )

    bodies = section_bodies(cleaned_lines, headings)
    heading_by_canonical = {
        canonical: heading
        for heading, canonical in canonical_h2
        if canonical is not None
    }
    for section in sorted(required & present):
        heading = heading_by_canonical[section]
        start, end = bodies[heading.anchor]
        if not body_has_content(cleaned_lines, start, end):
            diagnostics.append(
                Diagnostic(
                    "error",
                    "required-section-empty",
                    f"必填章节 {section} 没有内容。",
                    heading.line,
                )
            )
        elif section in CODE_REQUIRED_SECTIONS and not has_fenced_code(
            cleaned_lines, start, end
        ):
            diagnostics.append(
                Diagnostic(
                    "error",
                    "example-code-missing",
                    f"章节 {section} 必须包含代码示例。",
                    heading.line,
                )
            )

    if toc_heading:
        toc_start, toc_end = bodies[toc_heading.anchor]
        toc_entries: list[tuple[str, str, int]] = []
        for line_number in range(toc_start + 1, toc_end + 1):
            match = TOC_ITEM_RE.match(cleaned_lines[line_number - 1])
            if match:
                toc_entries.append((match.group(1), match.group(2), line_number))
        if not toc_entries:
            diagnostics.append(
                Diagnostic(
                    "error",
                    "toc-empty",
                    "目录必须使用链接列出章节。",
                    toc_heading.line,
                )
            )
        else:
            after_toc = [heading for heading in h2s if heading.line > toc_heading.line]
            if after_toc and toc_entries[0][1] != after_toc[0].anchor:
                diagnostics.append(
                    Diagnostic(
                        "error",
                        "toc-start",
                        "目录必须从目录后的第一个章节开始。",
                        toc_entries[0][2],
                    )
                )
            toc_targets = {target for _, target, _ in toc_entries}
            if title and title.anchor in toc_targets:
                diagnostics.append(
                    Diagnostic(
                        "error",
                        "toc-includes-title",
                        "目录不能收录一级标题。",
                        toc_heading.line,
                    )
                )
            if toc_heading.anchor in toc_targets:
                diagnostics.append(
                    Diagnostic(
                        "error",
                        "toc-includes-self",
                        "目录不能收录自身。",
                        toc_heading.line,
                    )
                )
            for heading in after_toc:
                if heading.anchor not in toc_targets:
                    diagnostics.append(
                        Diagnostic(
                            "error",
                            "toc-missing-section",
                            f"目录缺少章节：{heading.text}",
                            heading.line,
                        )
                    )

    for number, line in enumerate(cleaned_lines, start=1):
        if masked[number - 1]:
            continue
        if PLACEHOLDER_RE.search(line):
            diagnostics.append(
                Diagnostic(
                    "warning",
                    "placeholder",
                    "可能存在未替换的占位符或待补充标记。",
                    number,
                )
            )
            break

    badge_count = 0
    if title:
        for line in cleaned_lines[title.line : first_h2_line or len(cleaned_lines)]:
            if re.search(r"!\[[^\]]*\]\([^)]*\)", line):
                badge_count += 1
    if badge_count > 6:
        diagnostics.append(
            Diagnostic(
                "warning",
                "too-many-badges",
                f"检测到 {badge_count} 个徽章/图片，建议精简。",
            )
        )

    references = parse_reference_definitions(cleaned_lines, masked)
    heading_cache: dict[Path, set[str]] = {path.resolve(): {h.anchor for h in headings}}
    for line_number, target in iter_link_targets(cleaned_lines, masked, references):
        resolved, anchor = resolve_local_target(target, path, repo_root)
        if resolved is None:
            continue
        if not resolved.exists():
            diagnostics.append(
                Diagnostic(
                    "error",
                    "broken-local-link",
                    f"本地链接目标不存在：{target}",
                    line_number,
                )
            )
            continue
        if anchor and resolved.suffix.lower() in {".md", ".markdown"}:
            if resolved not in heading_cache:
                try:
                    target_raw = strip_html_comments(read_text(resolved))
                    target_lines = target_raw.splitlines()
                    target_masked, _ = fence_map(target_lines)
                    heading_cache[resolved] = {
                        heading.anchor
                        for heading in parse_headings(target_lines, target_masked)
                    }
                except (OSError, UnicodeDecodeError):
                    heading_cache[resolved] = set()
            if anchor not in heading_cache[resolved]:
                diagnostics.append(
                    Diagnostic(
                        "error",
                        "broken-anchor",
                        f"本地链接锚点不存在：{target}",
                        line_number,
                    )
                )

    metadata = {
        "path": str(path),
        "line_count": len(lines),
        "file_size": file_size,
        "repo_type": repo_type,
        "heading_count": len(headings),
    }
    return diagnostics, metadata


def display_path(path: Path, repo_root: Path) -> str:
    resolved = path.resolve()
    try:
        return str(resolved.relative_to(repo_root.resolve()))
    except ValueError:
        return str(resolved)


def print_text_report(
    results: list[tuple[Path, list[Diagnostic], dict]], repo_root: Path
) -> None:
    total = Counter()
    for path, diagnostics, metadata in results:
        counts = Counter(item.severity for item in diagnostics)
        total.update(counts)
        print(
            f"{display_path(path, repo_root)}: "
            f"{counts['error']} error(s), {counts['warning']} warning(s), "
            f"{counts['info']} info(s)"
        )
        for diagnostic in sorted(
            diagnostics,
            key=lambda item: (
                SEVERITY_ORDER[item.severity],
                item.line or 0,
                item.code,
            ),
        ):
            location = f":{diagnostic.line}" if diagnostic.line is not None else ""
            print(
                f"  {diagnostic.severity.upper()}{location} "
                f"[{diagnostic.code}] {diagnostic.message}"
            )
    print(
        "Summary: "
        f"{total['error']} error(s), {total['warning']} warning(s), "
        f"{total['info']} info(s)"
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="检查 CloudHouse README 的 Standard Readme 结构、目录和本地链接。"
    )
    parser.add_argument("readmes", nargs="+", type=Path, help="一个或多个 README 路径")
    parser.add_argument(
        "--repo-root",
        type=Path,
        help="仓库根目录；默认从 README 向上查找 .git，找不到时使用 README 所在目录。",
    )
    parser.add_argument(
        "--repo-type",
        choices=("code", "docs"),
        default="code",
        help="代码仓库（默认）或纯文档仓库。",
    )
    parser.add_argument(
        "--format",
        choices=("text", "json"),
        default="text",
        help="输出格式，默认 text。",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="让 Warning 也导致非零退出码。",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    results: list[tuple[Path, list[Diagnostic], dict]] = []
    had_read_error = False
    for readme in args.readmes:
        repo_root = args.repo_root.resolve() if args.repo_root else infer_repo_root(readme)
        diagnostics, metadata = check_readme(readme, repo_root, args.repo_type)
        if any(item.code == "read-failed" for item in diagnostics):
            had_read_error = True
        results.append((readme, diagnostics, metadata))

    if args.format == "json":
        payload = {
            "summary": dict(
                Counter(
                    item.severity
                    for _, diagnostics, _ in results
                    for item in diagnostics
                )
            ),
            "files": [
                {
                    **metadata,
                    "diagnostics": [item.as_dict() for item in diagnostics],
                }
                for _, diagnostics, metadata in results
            ],
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print_text_report(results, args.repo_root or infer_repo_root(args.readmes[0]))

    if had_read_error:
        return 2
    has_errors = any(
        item.severity == "error"
        for _, diagnostics, _ in results
        for item in diagnostics
    )
    has_warnings = any(
        item.severity == "warning"
        for _, diagnostics, _ in results
        for item in diagnostics
    )
    if has_errors or (args.strict and has_warnings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
