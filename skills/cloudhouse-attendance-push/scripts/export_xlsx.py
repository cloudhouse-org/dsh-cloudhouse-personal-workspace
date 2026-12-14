#!/usr/bin/env python3
"""推送完成后的最后一环节：导出三列 xlsx（姓名/组别/时长 小时）。"""
import argparse
import json

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font

GROUP_DISPLAY = {
    "26创盟打卡": "创想联盟",
    "26软件打卡": "软件组",
    "26硬件打卡": "硬件组",
    "26设计打卡": "设计组",
    "26算法打卡": "算法组",
}
ORDER = ["创想联盟", "软件组", "硬件组", "设计组", "算法组"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--summary", required=True, help="当次推送使用的 summary.json（人员范围与工时同源）")
    ap.add_argument("--out", required=True, help="输出 xlsx 路径")
    a = ap.parse_args()
    with open(a.summary, encoding="utf-8") as source:
        s = json.load(source)
    rows = [{"name": p["name"],
             "group": GROUP_DISPLAY.get(p["group"], p["group"]),
             "hours": float(p["window_total"])} for p in s["people"]]
    rows.sort(key=lambda r: (ORDER.index(r["group"]) if r["group"] in ORDER else 99, -r["hours"]))
    wb = Workbook()
    ws = wb.active
    ws.title = "考勤汇总"
    ws.append(["姓名", "组别", "时长（小时）"])
    for c in ws[1]:
        c.font = Font(bold=True)
        c.alignment = Alignment(horizontal="center")
    for r in rows:
        ws.append([r["name"], r["group"], r["hours"]])
        # A display name or group from a shared roster must remain literal text.
        ws.cell(ws.max_row, 1).data_type = "s"
        ws.cell(ws.max_row, 2).data_type = "s"
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 14
    ws.column_dimensions["C"].width = 14
    wb.save(a.out)
    print(f"OK 导出 {len(rows)} 行 → {a.out}")


if __name__ == "__main__":
    main()
