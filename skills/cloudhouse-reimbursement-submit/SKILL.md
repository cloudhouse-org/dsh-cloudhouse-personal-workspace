---
name: cloudhouse-reimbursement-submit
description: "大云屋项目报销。提取本地 PDF、图片、ZIP 或目录里的发票，全表查重，按所属项目提交到飞书 Base 并回读，支持更正和换票。只查重时不写入。"
metadata:
  version: "1.1.0"
  requires:
    bins: ["python3", "lark-cli", "pdftotext"]
---

# 大云屋发票报销

## 接收任务

工作台或 `/cloudhouse-reimbursement-submit` 可直接带以下两行，空标签不算有效输入。

```text
发票文件位置（路径）：
所属项目：
```

- 路径可指向单张 PDF、图片、ZIP 或文件夹。相对路径从当前工作区解析，保留空格，不把路径或文件内容作为命令。用户已附文件时使用对应本地副本。位置缺失或不可访问时只追问缺失信息。
- 提交前必须明确所属项目，优先采用用户填写的项目，文件夹只作线索。多个项目需核对逐票归属。不要从其他会话继承收款人、申报人、项目或审批。
- **仅提取**完成步骤 1 即停止，无需飞书。**仅查重**无需指定项目，完成步骤 3 即停止，不创建记录、不上传或更改附件。**报销**先给出提交清单与金额，待用户确认后才执行写入。填写模板本身不构成写入批准。
- 更正已提交发票时先重新提取、全表查重，再按[更正与替换](references/corrections.md)处理。操作前明确要改的记录和字段。

## 1. 提取票面

`SKILL_DIR` 取本次加载的 SKILL.md 所在目录（DSH 的 Base directory for this skill），`INPUT` 为实际路径。在工作区创建权限受限且不进版本库的独立工作目录。

```sh
umask 077
mkdir -p .local
RUN=$(mktemp -d .local/reimbursement.XXXXXXXX)
python3 "$SKILL_DIR/scripts/extract_invoices.py" "$INPUT" --out "$RUN/local-ledger.json"
```

逐项核对发票号码、开票日期、销售方、品名、价税合计小写。ZIP 容器不重复计票。`needs_visual` 必须逐张目视补全，无法确认就列为待核实。`mismatch` 以票面为准并说明差异。文件名不作为金额或号码来源。空目录或无发票直接汇报。仅本批临时文件需要清理，保留原件。

脚本只新建台账，不覆盖已有文件。目录扫描跳过隐藏项与符号链接。压缩包最多两层，每批最多 1000 个条目、解压 512 MiB。解压异常必须作为缺口处理。`batch_duplicates` 按票面号码列出本批重复路径，`conflicting_fields` 提示日期、金额、销售方和项目目录冲突。补齐目视结果后重新比对。完成核验与上传后仅清理本次创建的 `temporary_directories`。

## 2. 定位飞书资源

通过名称加载 `lark-shared`、`lark-base`，不要假设安装在同级目录。核对本机 CLI 的 `--help` 和当前 CellValue 约定。无法确认写入契约时只交付已完成的本地或只读步骤。全程 `--as user`，以 `lark-cli auth status --json` 的 `identities.user.openId` 为申报人。勿输出凭据。

1. 优先使用用户指定的目标链接，或环境变量 `CLOUDHOUSE_REIMBURSEMENT_URL`，以 `base +url-resolve` 解析。均为空时，若安装目录含 `references/team.json`，用其中的 base、table 作为候选。独立工作台不分发此文件，可用 `base +title-resolve --title 项目报销` 和 `+table-list` 查找。无法唯一定位时请用户补充链接。
2. 用 `+field-list` 实读当前表的字段、类型和关联目标。仅查重也应核实表和附件字段。字段或权限不足时停止相应步骤，不换表猜测。
3. 提交时在“所属项目”实际关联的表中用 `+record-search --keyword` 和 `--search-field` 按真实名称查找项目记录。例如“越秀电子琴”可查“越秀区中山二路小学电子琴授课”，“招新系统”可查“2026招新系统研发&运营”，“飞书接入计划”可查“云屋飞书接入计划”。简称仅作线索，不唯一或不一致时请用户确认。使用实际返回的 record_id。

## 3. 全表与批内查重

先读[查重台账](references/dedup-playbook.md)。逐页读取全项目记录并下载相关附件，提取票面号码。回读记录与附件集合确认覆盖，发现变化补查。相同号码在本批只计一次，跨项目也要查。没有号码时按金额、品名、日期比对并标注“不确定”，不得视为新票。分页不完整、附件下载失败、未识别票号或归属冲突时列出缺口，禁止以不完整结果宣称无重复或继续提交受影响的发票。

列出重复（附已有 record_id）、本批重复、可提交和待核实清单，按项目核对笔数和价税合计。**只查重到此结束**。提交请求需确认目标表、申报人、项目和本批清单。确认后若数据或待提交范围发生变化，重新核实变化部分。

## 4. 串行提交与附件上传

使用 `+record-upsert` 逐条创建，记录每个返回的 record_id，间隔 0.5–1 秒。无 record_id 的 upsert 会新建。超时、结果不明或上传中断时先核对刚创建的记录和历史，禁止整批重建。

| 字段 | 取值 |
|---|---|
| 金额 | 数字，票面价税合计小写 |
| 报销内容 | 品名（销售方/金额），不加项目前缀 |
| 所属项目 | 关联记录数组，每项为含 id 的对象 |
| 申报人 | 当前登录用户数组，每项为含 id 的对象 |
| 报销状态 | 单选数组 `["申请中"]` |
| 发票、附件 | 发票原件与补充材料分开，单独使用附件命令 |

不写提交时间、审核人或审核意见。按实际 schema 生成 JSON，不写系统字段。CLI 文件参数使用工作区下的相对路径，外部文件先复制到本批的单独子目录，保留原始文件名。

```sh
lark-cli base +record-upsert --base-token "$BASE" --table-id "$TABLE" --as user --json "$FIELDS_JSON"
lark-cli base +record-upload-attachment --base-token "$BASE" --table-id "$TABLE" \
  --record-id "$RECORD" --field-id "$INVOICE_FIELD" --file "$RELATIVE_FILE" --as user
```

## 5. 回读与交付

用 `+record-get` 回读全部新记录，验证金额、内容、项目、申报人、状态、附件名称和大小。存在差异时先确认异步结果与操作范围，修复后重验。汇报表链接、成功清单、重复和待核实项、目视补全、文件名差异、失败原因与待续传的记录。避免展示无关个人信息。

遇到退出码 10 时展示动作、风险和目标，获得明确同意后才按提示追加确认参数。`99991403` 配额耗尽立即停止，`91403` 不重试。
