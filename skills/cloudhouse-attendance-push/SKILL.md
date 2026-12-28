---
name: cloudhouse-attendance-push
description: "大云屋上周考勤汇总与推送。按最新规则用统计 API 取数，异常时核对当周 xlsx。只要工时表时仅导出，明确要求推送时四类样板一次性发出、一次批准后统一推送成员、组长、管理群和公告。"
metadata:
  version: "1.5.0"
  requires:
    bins: ["python3", "lark-cli"]
---

# cloudhouse-attendance-push — 每周考勤推送

把考勤数据变成四类推送：**成员版**（考勤组/总工时/每日工时）、**组长版**（组内每人总时长+达标/差额）、**管理群总览**（各组整体情况）、**群公告**（@所有人 告知已推送）。数据默认经考勤统计 API 直取；口径与文案以 [`references/standards.md`](references/standards.md) 为准；计算与发送用 `scripts/` 确定性脚本。

## 会话输入与执行范围

先读 [考勤口径](references/standards.md)。`SKILL_DIR` 取本次加载的 SKILL.md 所在目录，DSH 会给出基目录。用当前工作区中仅本次使用的私有目录保存中间文件。按名称加载 `lark-shared`，缺少时用 `lark-cli ... --help` 确认命令和身份。权限不足时停止对应步骤，不自动换身份。退出码 10 需展示关键参数并获得明确批准后才重试。

- **只汇总或导出**时执行 Step 0、1 的规则和数据校验，再复用 Step 6 的导出脚本，交付 xlsx 与异常清单。不得执行 Step 2–5、发送样板或群公告。默认导出到当前工作区，用户给出目录时用指定目录。
- **推送**才执行完整流程。发起人只填写模板不等于批准发消息，样板和正式发送均按请求及下方边界执行。规则和名册链接留空时按 Step 0 查找，有歧义再问。

## 硬前置（缺一不推）

- **重读最新规则（模型实时理解，不写死）**：每次执行前必须 `docs +fetch` 重新读取最新考勤规则（RULES_URL），由模型当场阅读并理解最新文档中的达标线、打卡方式、是否存在双倍/特殊计入规则及异常处理要求；不得沿用上次口径，也不得依赖脚本内置或文档示例中的固定规则。
- **考勤负责人 API 直取**：各组组长/考勤负责人必须通过飞书考勤组 API 读取**考勤组子负责人**（`sub_group_leader_ids`），不再依赖规则文档中的负责人名单。
- **数据直取（默认，无需报表）**：每次执行前用考勤统计 API 拉取最新自然周每人每日「实际出勤时长」（`scripts/fetch_stats.py`）。API 异常（权限/接口不可用）才回退到发起人当次提供的最新周 xlsx；两者都没有 → 不推送，不得复用旧表。
- **频次**：每周一次，按自然周（周一~周日）统计。

## Step 0：运行时解析（不硬编码标识符与规则）

- **窗口**：上周自然周周一~周日，作为 `--start/--end`。
- **RULES_URL**：用户给的考勤规则 wiki 链接，或 wiki 搜"考勤规则"；`docs +fetch` 读取全文，由模型理解当次最新规则（各组每周要求、是否有双倍或例外规则等）。
- **考勤组子负责人（API 直取）**：
  1. `GET /open-apis/attendance/v1/groups?page_size=50`（`--as bot`）获取考勤组列表（`group_id`、`group_name`）。
  2. 对每个目标考勤组调用 `GET /open-apis/attendance/v1/groups/:group_id?employee_type=employee_id&dept_type=open_id`（`--as bot`），读取 `sub_group_leader_ids`（考勤组子负责人）。
  3. 用 `GET /open-apis/contact/v3/users/:user_id?user_id_type=user_id`（`--as bot`）解析子负责人的 `open_id` 与姓名。
  - 若目标考勤组 `sub_group_leader_ids` 为空或多人存在歧义，停下来向用户确认，不得擅自跳过或硬编码回退。
- **leaders.json**：`[{key,group,display,leader,open_id,req}]`；`leader`/`open_id` 取上方考勤组子负责人 API 解析结果；`req` 由模型从当次最新考勤规则文档理解后填入。
- **名册 Base**：用户给的链接，或 `drive +search --doc-types bitable` 找含 姓名/年级/组别 字段的名册表；从链接提取 base token 与表 id（用于 Step 1/2 成员范围与姓名→open_id 映射）。
- **operator 工号**：统计 API 的 `user_id`（操作者）必须与 `employee_type` 同型——用 employee_no 时传操作者工号；传 employee_id 会报 1220001。工号从通讯录 `GET contact/v3/users/:open_id` 的 `employee_no` 读取（bot 身份可读）。
- **群 chat_id**：管理群 `im +chat-search --query 管理团队 --as bot`；公告两群 `im +chat-search --query 水群 --as bot`（bot 须在群内）。运行时解析，不写入仓库。

## Step 1：数据获取

### A. API 直取（默认，无报表依赖）

```bash
# 1) 生成 roster.json（名册按年级筛选；剔除离职成员，用 --exclude 指定姓名）
#    [{ "name": "...", "open_id": "ou_..." }]
# 2) 拉取最新自然周统计数据 → 与 parse_attendance.py 同构的 summary.json
python3 "$SKILL_DIR/scripts/fetch_stats.py" --roster roster.json \
  --start <YYYY-MM-DD> --end <YYYY-MM-DD> --out summary.json
```

默认从当前登录用户解析操作者，明确指定时才传 `--operator-open-id`。核对 stdout：人数、总工时范围、零工时名单；`invalid_user_list` 非空会报错退出（核对工号）。空响应、缺行、重复工号或异常工时需先核实，不按零工时推送。周合计 = 每日系统值之和（逐日已 1 位舍入，与旧配对口径差 ≤0.1h，属正常）。

### B. 回退：xlsx（仅 API 异常时）

```bash
python3 "$SKILL_DIR/scripts/parse_attendance.py" <考勤.xlsx> \
  --start <YYYY-MM-DD> --end <YYYY-MM-DD> --out summary.json
```

脚本不内置任何双倍规则；仅当当次最新考勤规则文档明确规定了双倍计入时段和组别时，才由模型按文档传入 `--double-group <考勤组> --double-range <HH:MM-HH:MM>`。超差中止时先问用户差异原因，确认后加 `--known-correction 姓名=小时` 重跑。核对 stdout：人数、max_diff、双倍加成、零工时、奇数卡审计。

## Step 2：姓名→open_id

```bash
lark-cli base +record-list --base-token <BASE> --table-id <TABLE> \
  --field-id <姓名字段ID> --as user --format ndjson --output roster_full.ndjson   # 省略 --view-id！
python3 "$SKILL_DIR/scripts/build_mapping.py" --summary summary.json --roster roster_full.ndjson --out mapping.json
```

missing/conflicts 用 `contact +search-user --queries` 兜底、按部门消歧；仍缺问用户。齐全才继续。

## Step 3：生成四类卡片与清单

```bash
python3 "$SKILL_DIR/scripts/build_cards.py" --summary summary.json --mapping mapping.json \
  --out-dir cards --rules-url <RULES_URL>
python3 "$SKILL_DIR/scripts/build_leader_cards.py" --summary summary.json --leaders leaders.json \
  --out-dir cards --rules-url <RULES_URL>
python3 "$SKILL_DIR/scripts/build_overview_card.py" --summary summary.json --leaders leaders.json \
  --out cards/overview.json --rules-url <RULES_URL>
```

- 成员 manifest.json：每人 `{label,open_id,card:"cards/rNN.json",key:"att-<止MMDD>-rNN",expect:"**姓名**：姓名"}`。
- 组长 leader_manifest.json：key=`att-leader-<止MMDD>-<key>`，expect=考勤组值。
- 群公告用固定文案，不生成卡片（见 Step 4）。

两份清单都先做本地检查，不代表推送成功：

```bash
python3 "$SKILL_DIR/scripts/send_cards.py" --manifest manifest.json --dry-run
python3 "$SKILL_DIR/scripts/send_cards.py" --manifest leader_manifest.json --dry-run
```

## Step 4：一次样板闸门（四张样板一起发）

一次性把四张样板私聊发给请求者，连发、中途不等待：

```bash
# 成员卡样板
lark-cli im +messages-send --as bot --user-id <请求者open_id> --msg-type interactive \
  --content @cards/r<行号>.json --idempotency-key att-sample-<止MMDD>
# 组长卡样板
lark-cli im +messages-send --as bot --user-id <请求者open_id> --msg-type interactive \
  --content @cards/<组长卡>.json --idempotency-key att-leader-sample-<止MMDD>
# 管理群总览样板
lark-cli im +messages-send --as bot --user-id <请求者open_id> --msg-type interactive \
  --content @cards/overview.json --idempotency-key att-overview-sample-<止MMDD>
# 群公告文本样板
lark-cli im +messages-send --as bot --user-id <请求者open_id> --idempotency-key att-announce-sample-<止MMDD> \
  --text $'<at user_id="all"></at> 上周考勤情况已推送给各组组长和26级成员本人，请注意查收；如有疑问请联系组长。'
```

用 `im +messages-mget` 一次性回读四张样板，请求者目视后在当前会话给出**一次明确批准**。批准前不发送任何正式消息；改参后重发全部样板并重新批准。

## Step 5：一次全推 + 核验

获批后一次性推送全部四类，中间不再停顿等批准。批内串行发出（成员 → 组长 → 管理群总览 → 群公告，公告文案假定前两类已送达）：

```bash
python3 "$SKILL_DIR/scripts/send_cards.py" --manifest manifest.json --log send_log.ndjson --ids-out sent_ids.json
python3 "$SKILL_DIR/scripts/verify_cards.py" --ids sent_ids.json --manifest manifest.json --log send_log.ndjson
python3 "$SKILL_DIR/scripts/send_cards.py" --manifest leader_manifest.json --log leader_send_log.ndjson --ids-out leader_sent_ids.json
python3 "$SKILL_DIR/scripts/verify_cards.py" --ids leader_sent_ids.json --manifest leader_manifest.json --log leader_send_log.ndjson
lark-cli im +messages-send --as bot --chat-id <管理群CHAT_ID> --msg-type interactive \
  --content @cards/overview.json --idempotency-key att-overview-<止MMDD>
lark-cli im +messages-send --as bot --chat-id <CHAT_ID> --idempotency-key att-announce-<群key>-<止MMDD> \
  --text $'<at user_id="all"></at> 上周考勤情况已推送给各组组长和26级成员本人，请注意查收；如有疑问请联系组长。'
```

每类使用独立工作目录和新的消息 ID 文件。`--dry-run` 只在本机核对清单与卡片。发送或回读失败时停止后续发送，按日志核实已发送、结果未知和未发送三类。不要整批重发，保留原幂等键，只在确认范围后续传。核验覆盖所有预期消息 ID、收件人、核对文本和发送方，缺项或重复都不通过。

总览与公告用 `im +messages-mget` 回读：sender 为 bot、未撤回；总览内容含各组行与全员达标数；公告 content 含 `@_all`（@所有人 的服务端规范化）。

## Step 6：导出 xlsx（推送完成后的最后一环）

四类推送全部核验通过后，导出三列汇总表（姓名/组别/时长）并交付请求者：

```bash
python3 "$SKILL_DIR/scripts/export_xlsx.py" --summary summary.json \
  --out "${OUT:-$HOME/Downloads}/上周考勤汇总_<起YYYYMMDD>_<止YYYYMMDD>.xlsx"
```

规格：仅三列「姓名/组别/时长（小时）」；组别用显示名（创想联盟/软件组/硬件组/设计组/算法组）；排序=组别固定顺序 → 组内时长降序；人员范围与当次 summary 一致（已按裁定剔除离职成员）。导出后回读校验行数与表头。

## Step 7：汇报

成功 X/N、失败名单+原因+建议、零工时名单、各组达标 X/Y、回读核验结果、日志路径、群公告结果、导出 xlsx 路径；确认四类推送均已发出并核验。失败者修复后原键补发。

## 硬规则

- **前置缺一不推**：未重读最新规则、未成功拉取最新自然周数据（API 直取失败且无可用 xlsx），一律不执行。
- **一次闸门**：四类样板一次性发送、一次明确批准后统一推送；未批不推，改参重发样板并重新批准。
- **推送完成后必须导出三列 xlsx（姓名/组别/时长）并交付请求者**，人员范围与当次 summary 一致。
- 不加导出时点/口径/范围类标注；双倍标每日行（成员）或不标（组长/管理群）。
- 映射不齐不批量；交叉验证超差不静默；发送串行留痕；schema 必须 "2.0"。

## 脚本与参考

| 文件 | 用途 |
|---|---|
| [`scripts/fetch_stats.py`](scripts/fetch_stats.py) | **API 直取（默认）**：统计接口拉每日实际出勤时长 → summary.json |
| [`scripts/parse_attendance.py`](scripts/parse_attendance.py) | 回退：xlsx 解析+配对算时长+交叉验证门 |
| [`scripts/build_mapping.py`](scripts/build_mapping.py) | 名册精确匹配，缺失/冲突列出 |
| [`scripts/build_cards.py`](scripts/build_cards.py) | 成员卡（标准文案） |
| [`scripts/build_leader_cards.py`](scripts/build_leader_cards.py) | 组长卡（达标/差额） |
| [`scripts/build_overview_card.py`](scripts/build_overview_card.py) | 管理群各组总览卡（达标/人均） |
| [`scripts/send_cards.py`](scripts/send_cards.py) | 串行发送+幂等+留痕 |
| [`scripts/verify_cards.py`](scripts/verify_cards.py) | mget 全量回读核验 |
| [`scripts/export_xlsx.py`](scripts/export_xlsx.py) | 推送后导出姓名/组别/时长三列 xlsx |
| [`references/standards.md`](references/standards.md) | 口径权威：窗口/算法/文案/审批/陷阱 |
