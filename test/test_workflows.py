"""Offline acceptance of the three Feishu workflows. No credentials or network."""
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / ("skills" if (ROOT / "skills").exists() else "cloudhouse-lark")
INVOICES = SKILLS / "cloudhouse-reimbursement-submit" / "scripts"
ATTENDANCE = SKILLS / "cloudhouse-attendance-push" / "scripts"
WIKI = SKILLS / "cloudhouse-wiki-standards" / "scripts"


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def dump(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def bundle(entries):
    dest = io.BytesIO()
    with zipfile.ZipFile(dest, "w") as z:
        for name, data in entries:
            z.writestr(name, data)
    return dest.getvalue()


class Isolated(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.env = {
            "HOME": str(self.folder),
            "USERPROFILE": str(self.folder),
            "TMPDIR": str(self.folder),
            "TEMP": str(self.folder),
            "TMP": str(self.folder),
            "PATH": str(self.folder),
            "PYTHONUTF8": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        if os.name == "nt":
            for key in ("SYSTEMROOT", "COMSPEC", "PATHEXT"):
                if key in os.environ:
                    self.env[key] = os.environ[key]
        # Only this stub is visible on PATH, even if lark-cli is installed on the host.
        self.stub("lark-cli", """
import sys, json
from pathlib import Path
a = sys.argv[1:]
with open("calls.ndjson", "a", encoding="utf-8") as f:
    f.write(json.dumps(a) + "\\n")
rules = json.loads(Path("fixtures.json").read_text(encoding="utf-8"))
if a[0] == "api" and a[1] == "GET":
    key = a[2].split("/")[-1]
elif a[1] == "+messages-send":
    key = "send/" + a[a.index("--user-id") + 1]
elif a[1] == "+fetch":
    key = "fetch/" + a[a.index("--doc") + 1]
elif a[1] == "+node-list" and "--parent-node-token" in a:
    key = "nodes/" + a[a.index("--parent-node-token") + 1]
else:
    key = a[1]
reply = rules[key]
if "exit" in reply:
    print("sensitive-error-placeholder", file=sys.stderr)
    sys.exit(reply["exit"])
if reply.get("bad-json"):
    print("not-json")
else:
    print(json.dumps(reply))
""")

    def stub(self, name, body):
        if os.name == "nt":
            script = self.folder / f"_{name}.py"
            script.write_text(body, encoding="utf-8")
            wrapper = self.folder / f"{name}.cmd"
            wrapper.write_text(f'@echo off\r\n"{sys.executable}" -B "%~dp0_{name}.py" %*\r\n', encoding="utf-8")
            return
        path = self.folder / name
        path.write_text("#!" + sys.executable + "\n" + body, encoding="utf-8")
        path.chmod(0o700)

    def run_script(self, script, *args, ok=True):
        proc = subprocess.run([sys.executable, "-B", str(script), *map(str, args)], cwd=self.folder,
                              capture_output=True, text=True, encoding="utf-8", errors="replace",
                              timeout=20, env=self.env)
        self.assertEqual(proc.returncode == 0, ok, proc.stdout + proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)
        self.assertNotIn("sensitive-error-placeholder", proc.stdout + proc.stderr)
        return proc

    def calls(self):
        f = self.folder / "calls.ndjson"
        return [json.loads(row) for row in f.read_text(encoding="utf-8").splitlines()] if f.exists() else []

    def fixtures(self, **values):
        dump(self.folder / "fixtures.json", values)


def success(**data):
    return {"ok": True, "data": data}


class InvoiceTest(Isolated):
    script = INVOICES / "extract_invoices.py"
    invoice = ("发票号码：12345678901234567890\n开票日期：2026 年 1 月 9 日\n"
               "购买方名称：测试单位 销售方名称：模拟公司\n*服务*技术服务\n（小写）￥1,200.00\n")

    def test_single_path_spaces_excludes_neighbours(self):
        self.stub("pdftotext", "import sys\nprint(open(sys.argv[2]).read())")
        pdf = self.folder / "测试 1200.00.pdf"
        pdf.write_text(self.invoice)
        (self.folder / "other.png").write_bytes(b"neighbour")
        ledger = json.loads(self.run_script(self.script, pdf).stdout)
        self.assertEqual(ledger["summary"]["total"], 1)
        row = ledger["entries"][0]
        self.assertEqual((row["total"], row["invoice_no"], row["seller"], row["date"]),
                         ("1200.00", "12345678901234567890", "模拟公司", "2026-01-09"))
        self.assertFalse(row["needs_visual"])
        self.assertEqual(pdf.read_text(), self.invoice)

    def test_ambiguity_and_invalid_date_require_review(self):
        mod = load(self.script)
        data, reasons = mod.parse_invoice(self.invoice.replace("1 月", "13 月")
                                          + "00000000000000000000\n(小写)¥34.50")
        self.assertTrue(reasons)
        self.assertIsNone(data["date"])
        self.assertIsNone(data["invoice_no"])
        self.assertIsNone(data["total"])
        self.assertIsNone(mod.parse_invoice("(小写)￥1,23.42")[0]["total"])

    def test_unreadable_pdf_never_trusts_filename(self):
        pdf = self.folder / "12345678901234567890-185.00.pdf"
        pdf.write_bytes(b"no text")
        row = json.loads(self.run_script(self.script, pdf).stdout)["entries"][0]
        self.assertIsNone(row["invoice_no"])
        self.assertIsNone(row["total"])
        self.assertTrue(row["needs_visual"])

    def test_nested_zip_with_same_names_retains_original_files_and_deduplicates(self):
        self.stub("pdftotext", "import sys\nprint(open(sys.argv[2]).read())")
        outer = self.folder / "资料" / "项目 1"
        outer.mkdir(parents=True)
        attachment = outer / "发票.zip"
        attachment.write_bytes(bundle([
            ("内层.zip", bundle([("a/同名.pdf", self.invoice), ("b/同名.pdf", self.invoice.replace("1,200", "1,201"))])),
            ("__MACOSX/ignored.png", b"ignored"), ("收据.jpg", b"image")]))
        (outer / ".hidden").mkdir()
        (outer / ".hidden" / "old.jpg").write_bytes(b"old")
        (outer / "linked.zip").symlink_to(attachment)
        self.run_script(self.script, outer.parent, "--out", "ledger.json")
        data = read(self.folder / "ledger.json")
        self.assertEqual(data["summary"]["pdf"], 2)
        self.assertEqual(data["summary"]["image"], 1)
        self.assertEqual(data["summary"]["batch_duplicate_groups"], 1)
        self.assertEqual(data["batch_duplicates"][0]["conflicting_fields"], ["total"])
        paths = [Path(s) for s in data["batch_duplicates"][0]["paths"]]
        self.assertEqual([p.name for p in paths], ["同名.pdf"] * 2)
        self.assertNotEqual(paths[0].read_bytes(), paths[1].read_bytes())
        self.assertTrue(all(e["project_folder"] == "项目 1" for e in data["entries"]))
        self.assertTrue(all(Path(d).parent == self.folder for d in data["temporary_directories"]))

    def test_invalid_zip_traversal_limits_and_corruption(self):
        archive = self.folder / "test.zip"
        for bad in (b"broken", bundle([("../escape.png", b"x")]), bundle([("C:\\bad.png", b"x")]),
                    bundle([("a.zip", bundle([("b.zip", bundle([("a.png", b"x")]))]))])):
            archive.write_bytes(bad)
            data = json.loads(self.run_script(self.script, archive).stdout)
            self.assertGreater(data["summary"]["needs_visual"], 0)
            self.assertEqual(data["summary"]["image"], 0)
            self.assertFalse((self.folder / "escape.png").exists())
        mod = load(self.script)
        archive.write_bytes(bundle([("item.pdf", b"large")]))
        for budget in ({"files": 0, "bytes": 100}, {"files": 10, "bytes": 1}):
            with self.assertRaises(ValueError):
                mod.extract_zip(archive, self.folder, budget)

    def test_unknown_input_and_no_overwrite(self):
        self.run_script(self.script, "missing", ok=False)
        original = self.folder / "report.pdf"
        original.write_bytes(b"unchanged")
        hard = self.folder / "hard.json"
        os.link(original, hard)
        link = self.folder / "link.json"
        link.symlink_to(original)
        for path in (original, hard, link, self.folder / "missing" / "out.json"):
            self.run_script(self.script, original, "--out", path, ok=False)
        self.assertEqual(original.read_bytes(), b"unchanged")
        self.assertEqual(self.calls(), [])


def day(number="900", date="20261207", hours="7.5", group="26软件打卡"):
    fields = {"工号": number, "日期": date, "实际出勤时长(小时)": hours, "考勤组名称": group}
    return {"datas": [{"title": k, "value": v} for k, v in fields.items()]}


class AttendanceTest(Isolated):
    script = ATTENDANCE / "fetch_stats.py"

    def setUp(self):
        super().setUp()
        self.roster = self.folder / "roster.json"
        self.summary = self.folder / "summary.json"
        dump(self.roster, [{"name": "测试甲", "open_id": "ou_qa"}])
        self.rules = {"status": {"identities": {"user": {"openId": "ou_operator"}}},
                      "ou_operator": success(user={"employee_no": "901"}),
                      "ou_qa": success(user={"employee_no": "900"}),
                      "POST": success(user_datas=[day(), day(date="20261208", hours="-")])}

    def query(self, *args, ok=True):
        self.fixtures(**self.rules)
        return self.run_script(self.script, "--roster", self.roster, "--start", "2026-12-07",
                               "--end", "2026-12-08", "--out", self.summary, *args, ok=ok)

    def test_login_operator_and_no_messages_for_summary(self):
        self.query()
        report = read(self.summary)["people"][0]
        self.assertEqual(report["window_total"], "7.5")
        self.assertEqual(report["window_total_minutes"], 450)
        self.assertEqual(report["daily"][1]["hours_display"], "0.0")
        calls = self.calls()
        self.assertEqual(calls[0], ["auth", "status", "--json"])
        self.assertEqual([a[0] for a in calls], ["auth", "api", "api", "api"])
        self.assertEqual(calls[-1][1:3], ["POST", "/open-apis/attendance/v1/user_stats_datas/query"])
        self.assertTrue(all(a[a.index("--as") + 1] == "bot" for a in calls[1:]))
        payload = json.loads(calls[-1][calls[-1].index("--data") + 1])
        self.assertEqual((payload["user_id"], payload["user_ids"]), ("901", ["900"]))

    def test_export_groups_sort_order_and_literal_names(self):
        from openpyxl import load_workbook
        from openpyxl import __file__ as installed
        self.env["PYTHONPATH"] = str(Path(installed).resolve().parents[1])
        rows = [{"name": "测试乙", "group": "26设计打卡", "window_total": "1.2"},
                {"name": "测试甲", "group": "26软件打卡", "window_total": "7.5"},
                {"name": "=1+1", "group": "26软件打卡", "window_total": "8.0"}]
        dump(self.summary, {"people": rows})
        self.run_script(ATTENDANCE / "export_xlsx.py", "--summary", self.summary, "--out", "test.xlsx")
        wb = load_workbook(self.folder / "test.xlsx")
        self.addCleanup(wb.close)
        ws = wb.active
        self.assertEqual(list(ws.values), [("姓名", "组别", "时长（小时）"), ("=1+1", "软件组", 8),
                                           ("测试甲", "软件组", 7.5), ("测试乙", "设计组", 1.2)])
        self.assertEqual(ws["A2"].data_type, "s")
        self.assertEqual(self.calls(), [])

    def test_override_operator_skips_auth(self):
        self.rules.pop("status")
        self.query("--operator-open-id", "ou_operator")
        self.assertNotIn("auth", [a[0] for a in self.calls()])

    def test_reject_bad_roster_or_dates_before_cli(self):
        for rows in ([], [{"name": "同名", "open_id": "ou_qa"}, {"name": " 同名 ", "open_id": "ou_qb"}],
                     [{"name": "甲", "open_id": "ou_qa"}, {"name": "乙", "open_id": "ou_qa"}],
                     [{"name": "甲", "open_id": "ou_qa/other"}], [{"name": "甲"}]):
            dump(self.roster, rows)
            self.query(ok=False)
        self.query("--end", "2026-05-14", ok=False)
        self.query("--start", "bad", ok=False)
        self.query("--out", self.roster, ok=False)
        self.assertFalse(self.summary.exists())
        self.assertEqual(self.calls(), [])

    def test_missing_auth_and_duplicate_employee_numbers(self):
        self.rules["status"] = {"identities": {}}
        self.query(ok=False)
        self.assertEqual(len(self.calls()), 1)
        self.rules["ou_qb"] = success(user={"employee_no": "900"})
        dump(self.roster, [{"name": "甲", "open_id": "ou_qa"}, {"name": "乙", "open_id": "ou_qb"}])
        self.query("--operator-open-id", "ou_operator", ok=False)
        self.assertFalse(self.summary.exists())

    def test_incomplete_daily_stats_never_become_zero(self):
        for data in ([], [day()], [day(), day()], [day(number="902")], [day(hours="NaN")],
                     [day(hours="-1")], [day(hours="25")], [day(hours="文字")],
                     [day(), day(date="20261208", group="26硬件打卡")],
                     [day(group=None), day(date="20261208", group=None)],
                     [{"datas": day()["datas"][:2]}],
                     [{"datas": day()["datas"] + [day()["datas"][0]]}]):
            self.rules["POST"] = success(user_datas=data)
            self.query(ok=False)
            self.assertFalse(self.summary.exists())

    def test_cli_and_api_errors_are_not_silently_ignored(self):
        for response in ({"exit": 10}, {"bad-json": True}, {"ok": False}, success(invalid_user_list=["900"])):
            self.rules["POST"] = response
            self.query(ok=False)
            self.assertFalse(self.summary.exists())

    def test_parse_attendance_has_no_hardcoded_double_rule(self):
        from openpyxl import Workbook
        from openpyxl import __file__ as installed
        self.env["PYTHONPATH"] = str(Path(installed).resolve().parents[1])
        xlsx = self.folder / "att.xlsx"
        wb = Workbook()
        ws = wb.active
        ws.append(["姓名", "考勤组", "实际出勤时长(小时)", "班内工作时长(小时)", "打卡记录"])
        ws.append([None, None, None, None, "2026-12-07"])
        ws.append(["测试甲", "26软件打卡", 2.0, 2.0, "20:00,22:00"])
        wb.save(xlsx)
        out = self.folder / "parsed.json"
        self.run_script(ATTENDANCE / "parse_attendance.py", xlsx, "--start", "2026-12-07", "--end", "2026-12-07", "--out", out)
        person = read(out)["people"][0]
        self.assertEqual((person["window_bonus_minutes"], person["window_total"]), (0, "2.0"))
        self.run_script(ATTENDANCE / "parse_attendance.py", xlsx, "--start", "2026-12-07", "--end", "2026-12-07",
                        "--double-group", "26软件打卡", "--out", out, ok=False)
        self.run_script(ATTENDANCE / "parse_attendance.py", xlsx, "--start", "2026-12-07", "--end", "2026-12-07",
                        "--double-group", "26软件打卡", "--double-range", "20:00-23:00", "--out", out)
        person = read(out)["people"][0]
        self.assertEqual((person["window_bonus_minutes"], person["window_total"]), (120, "4.0"))


class CardTest(Isolated):
    send = ATTENDANCE / "send_cards.py"
    verify = ATTENDANCE / "verify_cards.py"

    def setUp(self):
        super().setUp()
        self.entries = []
        self.messages = []
        for i in (1, 2):
            marker = f"成员{i}"
            entry = {"label": marker, "open_id": f"ou_person{i}", "key": f"demo-{i}",
                     "expect": marker, "card": f"card{i}.json"}
            self.entries.append(entry)
            dump(self.folder / entry["card"], {"body": {"elements": [{"content": marker}]}})
            self.messages.append({"sender": {"name": "小云测试", "type": "app"}, "deleted": False,
                                  "msg_type": "interactive", "content": marker, "message_id": f"om_qa{i}"})
        dump(self.folder / "manifest.json", self.entries)
        self.rules = {"send/ou_person1": success(message_id="om_qa1"),
                      "send/ou_person2": success(message_id="om_qa2"),
                      "+messages-mget": success(messages=self.messages[::-1])}
        self.fixtures(**self.rules)

    def batch(self, *args, ok=True):
        return self.run_script(self.send, "--manifest", "manifest.json", "--delay", "0", *args, ok=ok)

    def check(self, *args, ok=True):
        return self.run_script(self.verify, "--ids", "sent_ids.json", "--manifest", "manifest.json", *args, ok=ok)

    def test_preflight_is_local_and_catches_late_errors(self):
        self.batch("--dry-run")
        self.assertFalse((self.folder / "send_log.ndjson").exists())
        self.assertFalse((self.folder / "sent_ids.json").exists())
        self.entries[1]["key"] = self.entries[0]["key"]
        dump(self.folder / "manifest.json", self.entries)
        self.batch(ok=False)
        self.entries[1]["key"] = "another-key"
        self.entries[1]["card"] = "card1.json"
        dump(self.folder / "manifest.json", self.entries)
        self.batch(ok=False)
        self.assertEqual(self.calls(), [])

    def test_reordered_complete_readback_passes_and_receipts_are_preserved(self):
        self.batch()
        self.check("--log", "send_log.ndjson")
        self.batch(ok=False)
        self.assertEqual([a[1] for a in self.calls()], ["+messages-send", "+messages-send", "+messages-mget"])
        self.assertEqual(read(self.folder / "sent_ids.json"), ["om_qa1", "om_qa2"])

    def test_failure_stops_batch_and_does_not_leak_cli_stderr(self):
        self.rules["send/ou_person1"] = {"exit": 10}
        self.fixtures(**self.rules)
        self.batch(ok=False)
        self.assertEqual(len(self.calls()), 1)
        self.assertEqual(read(self.folder / "sent_ids.json"), [])
        self.assertNotIn("sensitive-error-placeholder", (self.folder / "send_log.ndjson").read_text())
        self.check(ok=False)

    def test_partial_success_never_verifies_against_full_roster(self):
        self.rules["send/ou_person2"] = {"bad-json": True}
        self.fixtures(**self.rules)
        self.batch(ok=False)
        self.assertEqual(read(self.folder / "sent_ids.json"), ["om_qa1"])
        self.check(ok=False)
        self.assertEqual(len(self.calls()), 2)

    def test_incomplete_or_incorrect_readback_is_rejected(self):
        self.batch()
        one, two = self.messages
        for rows in ([], [one], [one, one], [one, dict(two, message_id="om_unknown")],
                     [one, dict(two, deleted=True)], [one, dict(two, sender={"name": "访客"})],
                     [one, dict(two, msg_type="text")], [one, dict(two, content="成员1")],
                     [dict(one, content="成员2"), dict(two, content="成员1")]):
            self.fixtures(**{"+messages-mget": success(messages=rows)})
            self.check("--log", "send_log.ndjson", ok=False)
        self.fixtures(**{"+messages-mget": {"exit": 1}})
        self.check(ok=False)


class WikiTest(Isolated):
    script = WIKI / "audit.py"

    def setUp(self):
        super().setUp()
        self.root = {"node_token": "Root", "obj_token": "Document", "title": "说明",
                     "space_id": "123", "obj_type": "docx", "has_child": True}
        self.child = dict(self.root, node_token="Sub", obj_token="SubDocument", title="详细",
                          parent_node_token="Root", has_child=False)
        self.rules = {
            "+node-get": success(**self.root),
            "+space-list": success(spaces=[{"space_id": "123", "name": "测试"},
                                            {"space_id": "999", "name": "other"}], has_more=False),
            "+node-list": success(nodes=[self.root], has_more=False),
            "nodes/Root": success(nodes=[self.child], has_more=False),
            "fetch/Document": success(document={"content": "子页面索引 [详细](https://test.invalid/wiki/Sub)"}),
            "fetch/SubDocument": success(document={"content": "请保留这句话。"}),
        }

    def audit(self, *args, ok=True):
        self.fixtures(**self.rules)
        self.run_script(self.script, "--out", "check.tsv", "--check-index", *args, ok=ok)
        if ok:
            self.assertTrue((self.folder / "check.tsv").exists())
            return read(self.folder / "check.json")

    def test_single_page_never_lists_siblings_or_children(self):
        report = self.audit("--node-token", "https://test.invalid/wiki/Root")
        self.assertEqual([a[1] for a in self.calls()], ["+node-get", "+fetch"])
        self.assertEqual(len(report["nodes"]), 1)
        self.assertEqual(report["nodes"][0]["index_status"], "scope_limited")
        self.assertTrue(all(a[a.index("--as") + 1] == "user" for a in self.calls()))

    def test_requested_subtree_only_fetches_in_scope_nodes_once(self):
        result = self.audit("--node-token", "Root", "--include-children")
        parent, child = result["nodes"]
        self.assertEqual(parent["expected_rows"], 1)
        self.assertEqual(parent["index_status"], "ok")
        self.assertEqual(child["action"], "skip")
        self.assertEqual(child["status"], "thin")
        self.assertEqual(sorted(a[1] for a in self.calls()), ["+fetch", "+fetch", "+node-get", "+node-list"])
        query = next(a for a in self.calls() if a[1] == "+node-list")
        self.assertEqual(query[query.index("--parent-node-token") + 1], "Root")
        self.assertEqual(query[query.index("--page-limit") + 1], "0")

    def test_unauthorized_or_truncated_document_is_not_blank(self):
        for result in ({"exit": 1}, success(document={"content": "", "truncated": True}),
                       success(document={}), {"bad-json": True}):
            self.rules["fetch/Document"] = result
            report = self.audit("--node-token", "Root")
            self.assertEqual(report["nodes"][0]["action"], "blocked")
            self.assertEqual(report["nodes"][0]["body_chars"], "")
            self.assertNotIn("sensitive-error-placeholder", str(report))

    def test_incomplete_pagination_cycle_and_out_of_scope_data_stop_audit(self):
        for data in (success(nodes=[self.child], has_more=True),
                     success(nodes=[self.root]), success(nodes=[dict(self.child, space_id="999")]),
                     success(nodes=[dict(self.child, parent_node_token="Other")])):
            self.rules["nodes/Root"] = data
            self.audit("--node-token", "Root", "--include-children", ok=False)
            self.assertFalse((self.folder / "check.json").exists())

    def test_explicit_space_hides_other_spaces_and_reports_stale_index(self):
        self.rules["fetch/Document"] = success(document={"content": "[失效](https://test.invalid/wiki/Old)"})
        self.rules["fetch/SubDocument"] = success(document={"content": ""})
        report = self.audit("--space-id", "123")
        self.assertEqual(list(report["spaces"]), ["123"])
        self.assertEqual(report["nodes"][0]["index_status"], "outdated(missing=1,extra=1)")
        self.assertEqual(report["nodes"][1]["status"], "blank")

    def test_illegal_scope_combinations_make_no_calls(self):
        for args in ((), ("--include-children", "--all-team"), ("--node-token", "Root", "--all-team"),
                     ("--node-token", "Root", "--space-id", "123"), ("--node-token", "Root", "--workers", "0")):
            self.audit(*args, ok=False)
        self.assertEqual(self.calls(), [])


if __name__ == "__main__":
    unittest.main()
