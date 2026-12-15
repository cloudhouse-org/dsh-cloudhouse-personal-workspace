#!/usr/bin/env python3
"""API 直取考勤统计（默认数据源）：roster(open_id) → employee_no → 查询统计数据 → summary.json（与 parse_attendance.py 同构）。"""
import argparse
import json
import re
import shutil
import subprocess
import sys
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

WEEKDAY = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
STATS_PATH = "/open-apis/attendance/v1/user_stats_datas/query"


def cli(args):
    exe = shutil.which("lark-cli") or "lark-cli"
    try:
        result = subprocess.run(
            [exe, *args], capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=90)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"lark-cli {args[0]} 超时，请检查服务后重试") from exc
    except OSError as exc:
        raise RuntimeError("未找到 lark-cli，请确认已安装并加入 PATH") from exc
    if result.returncode:
        try:
            error = json.loads(result.stderr).get("error", {})
        except (ValueError, AttributeError):
            error = {}
        code = error.get("code", result.returncode) if isinstance(error, dict) else result.returncode
        raise RuntimeError(f"lark-cli {args[0]} 失败 ({code})，请核实身份与权限")
    try:
        data = json.loads(result.stdout)
    except ValueError as exc:
        raise RuntimeError("lark-cli 响应无法解析") from exc
    if not isinstance(data, dict) or (args[0] == "api" and data.get("ok") is not True):
        raise RuntimeError(f"lark-cli {args[0]} 未返回成功结果")
    return data


def current_operator():
    status = cli(["auth", "status", "--json"])
    user = (status.get("identities") or {}).get("user") or {}
    operator = str(user.get("openId") or "").strip()
    if not operator:
        raise RuntimeError("未找到登录用户，请检查飞书登录或指定 --operator-open-id")
    return operator


def get_employee_no(open_id):
    if not isinstance(open_id, str) or not re.fullmatch(r"ou_[A-Za-z0-9_-]+", open_id):
        raise ValueError("无效的成员或操作者 open_id")
    d = cli(["api", "GET", f"/open-apis/contact/v3/users/{open_id}", "--as", "bot",
             "--params", json.dumps({"user_id_type": "open_id"})])
    no = ((d.get("data") or {}).get("user") or {}).get("employee_no")
    if not str(no or "").strip():
        raise RuntimeError(f"通讯录缺少工号: {open_id}")
    return str(no).strip()


def q1(dec):
    return str(dec.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--roster", required=True, help="JSON 列表 [{name, open_id}]")
    ap.add_argument("--start", required=True, help="周一起 YYYY-MM-DD")
    ap.add_argument("--end", required=True, help="周日止 YYYY-MM-DD")
    ap.add_argument("--operator-open-id",
                    help="操作者 open_id，默认取当前登录用户，再从通讯录查工号")
    ap.add_argument("--exclude", action="append", default=[], help="排除的姓名（如离职成员），可重复")
    ap.add_argument("--out", default="summary.json")
    a = ap.parse_args()

    start, end = date.fromisoformat(a.start), date.fromisoformat(a.end)
    if not 0 <= (end - start).days < 31:
        ap.error("统计窗口须在 1~31 天")
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    dates = {day.strftime("%Y%m%d") for day in days}

    if Path(a.out).resolve() == Path(a.roster).resolve() or Path(a.out).is_symlink():
        ap.error("汇总结果不能覆盖名册或符号链接")
    with open(a.roster, encoding="utf-8") as f:
        source = json.load(f)
    if not isinstance(source, list) or any(
            not isinstance(p, dict) or not isinstance(p.get("name"), str) or not p["name"].strip()
            for p in source):
        ap.error("名册格式错误或缺少姓名")
    roster = [dict(p, name=p["name"].strip()) for p in source if p["name"].strip() not in a.exclude]
    if not 1 <= len(roster) <= 200:
        ap.error("名册应有 1~200 人，超过上限请分批核对")
    if len({p["name"] for p in roster}) != len(roster):
        ap.error("名册含同名成员，需消歧后再汇总")
    if any(not isinstance(p.get("open_id"), str)
           or not re.fullmatch(r"ou_[A-Za-z0-9_-]+", p["open_id"]) for p in roster):
        ap.error("名册存在无效或缺失的 open_id")
    if len({p["open_id"] for p in roster}) != len(roster):
        ap.error("名册中多个成员使用同一个 open_id")
    operator = a.operator_open_id or current_operator()
    no_by_name, name_by_no = {}, {}
    for p in roster:
        no = get_employee_no(p["open_id"])
        if no in name_by_no:
            ap.error("同一工号映射到多位成员，需核实名册")
        no_by_name[p["name"]] = no
        name_by_no[no] = p["name"]
    operator_no = get_employee_no(operator)

    body = {"locale": "zh", "stats_type": "daily",
            "start_date": int(start.strftime("%Y%m%d")), "end_date": int(end.strftime("%Y%m%d")),
            "user_ids": list(no_by_name.values()), "user_id": operator_no}
    d = cli(["api", "POST", STATS_PATH, "--as", "bot",
             "--params", json.dumps({"employee_type": "employee_no"}),
             "--data", json.dumps(body, ensure_ascii=False)])
    data = d.get("data") or {}
    invalid = data.get("invalid_user_list") or []
    if invalid:
        raise ValueError(f"invalid_user_list 非空，需核对 {len(invalid)} 个工号")

    daily = {name: {} for name in no_by_name}   # name -> {date: Decimal hours}
    group_of = {}
    for ud in data.get("user_datas") or []:
        cells = {}
        for cell in ud.get("datas") or []:
            title = cell.get("title")
            if title in ("工号", "日期", "实际出勤时长(小时)", "考勤组名称") and title in cells:
                raise ValueError(f"统计响应存在重复列 {title}")
            cells[title] = cell
        no = str((cells.get("工号") or {}).get("value") or "").strip()
        name = name_by_no.get(no)
        if not name:
            raise ValueError("统计响应中出现未知或缺失的工号")
        day = str((cells.get("日期") or {}).get("value") or "").strip()
        if day not in dates or day in daily[name]:
            raise ValueError(f"{name} 的出勤日期缺失、重复或超出窗口")
        field = cells.get("实际出勤时长(小时)")
        if field is None or "value" not in field:
            raise ValueError(f"{name} {day} 缺少实际出勤时长列")
        value = str(field["value"] if field["value"] is not None else "").strip()
        try:
            hours = Decimal("0" if value in ("", "-") else value)
        except InvalidOperation as exc:
            raise ValueError(f"{name} {day} 工时不是数字") from exc
        if not hours.is_finite() or hours < 0 or hours > 24:
            raise ValueError(f"{name} {day} 工时异常")
        daily[name][day] = hours
        g = (cells.get("考勤组名称") or {}).get("value")
        if g and name in group_of and g != group_of[name]:
            raise ValueError(f"{name} 在统计窗口内考勤组变动，需先确认归属")
        if g:
            group_of[name] = g

    gaps = {name: len(dates - rows.keys()) for name, rows in daily.items() if dates != rows.keys()}
    if gaps:
        raise ValueError(f"统计响应缺少成员或日期，未生成汇总。缺失天数 {gaps}")
    if len(group_of) != len(roster):
        raise ValueError("统计响应中有成员缺少考勤组，需先核对名册")
    people = []
    for i, p in enumerate(roster):
        name = p["name"]
        entries, total_minutes = [], Decimal("0")
        for day in days:
            h = daily[name][day.strftime("%Y%m%d")]
            total_minutes += h * 60
            entries.append({"date": day.strftime("%m-%d"), "weekday": WEEKDAY[day.weekday()],
                            "minutes": int((h * 60).quantize(Decimal("1"))),
                            "hours_display": q1(h), "bonus_minutes": 0, "bonus_display": "0.0"})
        total = total_minutes / 60
        people.append({"row": i + 3, "name": name, "group": group_of.get(name, ""),
                       "daily": entries,
                       "window_raw_minutes": int(total_minutes.quantize(Decimal("1"))),
                       "window_bonus_minutes": 0, "window_bonus": "0.0",
                       "window_total_minutes": int(total_minutes.quantize(Decimal("1"))),
                       "window_total": q1(total),
                       "zero_in_window": total == 0,
                       "full_total": float(q1(total))})

    result = {"source": "attendance_stats_api",
              "window": {"start": a.start, "end": a.end},
              "people": people, "audit_odd_punches": [], "validation": []}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    zero = [p["name"] for p in people if p["zero_in_window"]]
    totals = [float(p["window_total"]) for p in people]
    print(f"OK {len(people)}人（API直取）; 总工时范围 {min(totals)}~{max(totals)}; 零工时={zero}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError) as exc:
        sys.exit(f"ERROR {exc}")
