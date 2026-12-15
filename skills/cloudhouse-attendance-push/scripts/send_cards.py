#!/usr/bin/env python3
"""预检并串行发送已获批准的考勤卡片，失败时保留已完成的消息 ID。"""
import argparse
import json
import math
import shutil
import subprocess
import sys
import time
from pathlib import Path


def preflight(manifest):
    entries = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not entries:
        raise ValueError("推送清单为空或格式错误")
    keys, recipients = set(), set()
    for i, entry in enumerate(entries, 1):
        required = ("label", "open_id", "key", "card", "expect")
        if not isinstance(entry, dict) or not all(
                isinstance(entry.get(k), str) and entry[k].strip() for k in required):
            raise ValueError(f"清单第 {i} 条缺少有效字段")
        key, recipient = entry["key"], entry["open_id"]
        if key in keys or len(key) > 50 or recipient in recipients or not recipient.startswith("ou_"):
            raise ValueError(f"清单第 {i} 条收件人或幂等键无效或重复")
        keys.add(key)
        recipients.add(recipient)
        card = Path(entry["card"])
        if card.is_absolute() or Path.cwd() not in card.resolve().parents:
            raise ValueError(f"第 {i} 张卡片须使用工作目录内的相对路径")
        payload = json.loads(card.read_text(encoding="utf-8"))
        if (not isinstance(payload, dict) or not (payload.get("body") or {}).get("elements")
                or entry["expect"] not in json.dumps(payload, ensure_ascii=False)):
            raise ValueError(f"第 {i} 张卡片格式或核对文本不匹配")
    return entries


def send(entry):
    exe = shutil.which("lark-cli") or "lark-cli"
    try:
        result = subprocess.run(
            [exe, "im", "+messages-send", "--as", "bot",
             "--user-id", entry["open_id"], "--msg-type", "interactive",
             "--content", f"@{entry['card']}", "--idempotency-key", entry["key"]],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "发送超时，结果待核对"}
    except OSError:
        return {"ok": False, "error": "未找到 lark-cli，请确认已安装并加入 PATH"}
    if result.returncode != 0:
        return {"ok": False, "error": f"lark-cli 退出码 {result.returncode}"}
    try:
        data = json.loads(result.stdout)
        message_id = data["data"]["message_id"]
        if data["ok"] is True and isinstance(message_id, str) and message_id.strip():
            return {"ok": True, "message_id": message_id}
    except (ValueError, TypeError, KeyError):
        pass
    return {"ok": False, "error": "无法确认消息 ID，需核实结果"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--log", type=Path, default=Path("send_log.ndjson"))
    ap.add_argument("--ids-out", type=Path, default=Path("sent_ids.json"))
    ap.add_argument("--delay", type=float, default=0.6)
    ap.add_argument("--dry-run", action="store_true", help="仅检查清单和卡片，不发送也不生成发送记录")
    a = ap.parse_args()
    if not math.isfinite(a.delay) or a.delay < 0:
        ap.error("发送间隔不能为负数或无效值")
    entries = preflight(a.manifest)
    if a.dry_run:
        print(f"预检通过，共 {len(entries)} 张，未发送")
        return
    outputs = {a.log.resolve(), a.ids_out.resolve()}
    inputs = {a.manifest.resolve(), *(Path(e["card"]).resolve() for e in entries)}
    if len(outputs) != 2 or outputs & inputs or a.log.is_symlink() or a.ids_out.is_symlink():
        ap.error("发送记录和消息 ID 必须独立保存，不得覆盖输入文件或写入符号链接")
    ids = []
    with a.log.open("a", encoding="utf-8") as log, a.ids_out.open("x", encoding="utf-8") as receipt:
        for index, entry in enumerate(entries, 1):
            record = {key: entry[key] for key in ("label", "open_id", "key")}
            record.update(send(entry))
            if record.get("message_id") in ids:
                record.update(ok=False, error="返回了重复的消息 ID")
            log.write(json.dumps(record, ensure_ascii=False) + "\n")
            log.flush()
            if not record["ok"]:
                print(f"第 {index} 条停止，{record['error']}。先核对结果，勿整批重发。", file=sys.stderr)
                break
            ids.append(record["message_id"])
            if index < len(entries):
                time.sleep(a.delay)
        json.dump(ids, receipt)
    print(f"已确认发送 {len(ids)}/{len(entries)}")
    if len(ids) != len(entries):
        raise SystemExit(1)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, AttributeError) as exc:
        sys.exit(f"推送中止，{exc}")
