#!/usr/bin/env python3
"""按消息 ID 和清单逐条回读卡片。可传发送日志核对收件人与幂等键。"""
import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path


def expected_by_id(ids, entries, log):
    if not isinstance(ids, list) or not ids or not all(isinstance(mid, str) and mid for mid in ids):
        raise ValueError("无有效消息 ID")
    if not isinstance(entries, list) or len(ids) != len(entries) or len(set(ids)) != len(ids):
        raise ValueError("清单与消息 ID 数量不一致或含重复 ID")
    markers = [entry.get("expect") for entry in entries]
    if not all(isinstance(s, str) and s.strip() for s in markers) or len(set(markers)) != len(markers):
        raise ValueError("清单缺少可唯一辨认的核对文本")
    if not log:
        return {}
    sent = {}
    keys = {entry["key"]: entry for entry in entries}
    if len(keys) != len(entries):
        raise ValueError("清单含重复幂等键")
    for line in log.read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        mid = record.get("message_id")
        if record.get("ok") is not True or mid not in ids:
            continue
        entry = keys.get(record["key"])
        if not entry or entry["open_id"] != record["open_id"] or mid in sent:
            raise ValueError("收件人、幂等键或消息 ID 与发送日志不一致")
        sent[mid] = entry["expect"]
    if set(sent) != set(ids) or set(sent.values()) != set(markers):
        raise ValueError("发送日志未完整覆盖清单")
    return sent


def messages(chunk):
    exe = shutil.which("lark-cli") or "lark-cli"
    try:
        result = subprocess.run(
            [exe, "im", "+messages-mget", "--message-ids", ",".join(chunk),
             "--as", "bot", "--format", "json", "--no-reactions"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("回读超时") from exc
    except OSError as exc:
        raise ValueError("未找到 lark-cli，请确认已安装并加入 PATH") from exc
    if result.returncode != 0:
        raise ValueError(f"lark-cli 回读失败，退出码 {result.returncode}")
    data = json.loads(result.stdout)
    rows = data["data"]["messages"]
    if (data.get("ok") is not True or not isinstance(rows, list) or len(rows) != len(chunk)
            or {m["message_id"] for m in rows} != set(chunk)):
        raise ValueError("回读记录缺失、重复或出现未知消息 ID")
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--log", type=Path, help="send_cards.py 的发送日志")
    ap.add_argument("--sender-prefix", default="小云")
    a = ap.parse_args()
    ids = json.loads(a.ids.read_text(encoding="utf-8"))
    entries = json.loads(a.manifest.read_text(encoding="utf-8"))
    expected = expected_by_id(ids, entries, a.log)
    markers = {entry["expect"] for entry in entries}
    matched = set()
    for i in range(0, len(ids), 50):
        for m in messages(ids[i:i + 50]):
            mid, body = m["message_id"], m["content"]
            sender = m["sender"]
            if (not a.sender_prefix or not sender["name"].startswith(a.sender_prefix)
                    or sender.get("sender_type", sender.get("type", "bot")) not in ("bot", "app")
                    or m.get("deleted") is not False or m.get("msg_type") != "interactive"
                    or not isinstance(body, str)):
                raise ValueError("回读身份、撤回状态或消息类型异常")
            hits = [value for value in markers if value in body]
            # A shorter name can be a prefix of a longer member name.
            strongest = [s for s in hits if not any(s != other and s in other for other in hits)]
            if (len(strongest) != 1 or strongest[0] in matched
                    or (expected and expected[mid] != strongest[0])):
                raise ValueError("卡片内容与清单不一一对应")
            matched.add(strongest[0])
    if matched != markers:
        raise ValueError("未覆盖所有预期卡片")
    print(f"核验通过 {len(matched)}/{len(entries)}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, AttributeError, TypeError, KeyError) as exc:
        sys.exit(f"核验失败，{exc}")
