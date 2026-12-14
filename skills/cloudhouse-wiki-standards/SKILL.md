---
name: cloudhouse-wiki-standards
description: "大云屋飞书知识库巡检与整理。按指定空间或页面识别空白页、薄页和过时索引。只读巡检交付报告，整理时根据真实节点修订首页、目录和页面并校验。"
metadata:
  version: "2.2.0"
  requires:
    bins: ["python3", "lark-cli"]
---

# cloudhouse-wiki-standards — 团队知识库统一规范

把飞书 Wiki 当作长期维护的团队知识库：**先盘点，再分类，最后按模板写入**。目录页和首页必须来自真实节点树，内容页只写可确认的信息；没有依据的内容写成“待补充”，不编造制度、流程、人员、日期或金额。

## 会话输入与执行范围

- “知识空间或页面链接”为空且上下文无法确定范围时，只补问链接。页面链接仅覆盖指定页面及用户要求的子树，不扩大到整库。整空间才运行下方全空间脚本。
- **只读巡检**在 Step 3 后直接交付报告，含未读到的节点与覆盖范围。不得写入、修复或回滚。整理请求先列出拟修改清单，按已确认的范围继续。
- 在 DSH 通过名称加载 `lark-shared`，需要 XML 时再加载 `lark-doc` 并从它的基目录读 `references/lark-doc-xml.md`。不要假设这些技能与本技能同级。缺少写入规范时可继续只读检查，用 `lark-cli ... --help` 核实命令，写入前补齐必须的规范。
- CLI 全程明确身份，相对文件从当前工作区读取。遇到退出码 10 先展示动作与影响，获明确同意后再按提示重试。

> **本地参考**
> 1. [`references/page-standards.md`](references/page-standards.md) — 统一页面样式标准
> 2. [`references/operations.md`](references/operations.md) — 盘点、预检、写入、验证、回滚
> 3. [`references/xml-patterns.md`](references/xml-patterns.md) — Mermaid mindmap、rowspan 索引表等实战模式

## 适用场景

- 检查某个/多个知识空间是否有空白页、薄页、失效索引。
- 补写空白索引页、章节导航页、空间首页。
- 统一页面结构、元数据、callout、表格、链接写法。
- 为后续维护生成可复用的页面模板和审计脚本。

## 页面分类与动作

| 类型 | 判定 | 动作 |
|---|---|---|
| 首页 | 空间根节点“首页” | 按首页模板维护；全量索引 + `home` 结构图 |
| 纯索引页 | 只有提示 + 页面指引 + 子页面索引 + 页面结构 | 全量后代索引 + `pure` 结构图 |
| 半索引页 | 有实质正文，另有子页面索引 + 页面结构 | 保留正文；全量后代索引 + `semi` 结构图 |
| 纯空白页 | 正文 ≤12 字符，只有标题 | `overwrite` 索引页或内容脚手架 |
| 有效空白页 | 只有分节标题/`TBD.`，无实质内容 | 保留原分节标题，`overwrite` 脚手架 |
| 默认模板首页 | 含“在首页你可以对空间进行说明”等占位文字 | `overwrite` 标准首页 |
| 过时索引页 | 计数、链接集合与实际节点不一致 | 首页精准编辑；空白目录直接重写 |
| 薄页但有真实内容 | 有真实句子/链接，但内容很少 | **不改**，列入报告 |
| 有实质内容页 | 制度、指南、手册、记录容器等 | **不改** |
| 失效节点 | fetch 返回 3380002 等 | 不重建，记录并报告 |

**硬规则：有实质内容的页面禁止 `overwrite`。** 需要修正时只用 `str_replace` / `block_replace` 做精准编辑，并先取基线。

### 索引页标识（三类）

- 首页、纯索引页、半索引页在 `<title>` 后的**第一个块**固定写 `<blockquote><p>本页为索引页</p></blockquote>`。
- 该提示必须位于欢迎 callout / 页面指引 / 正文之前；不要用 callout 代替 blockquote。
- 内容脚手架、记录页、纯内容页不加此提示。
- 存量索引页已有该提示的保留，不重复插入。

### 精简规则（非首页）

- **纯索引页**：H2“页面指引”+ 指引段落 → H2“子页面索引”+ 三列彩色索引表（分类列按直接子页分组，`rowspan` + 颜色轮换）→ H2“页面结构”+ Mermaid mindmap；不写元数据、callout、维护说明、相关链接。
- **半索引页**：保留原有正文，在正文末尾追加 H2“子页面索引”+ 全量后代索引表 → H2“页面结构”+ Mermaid mindmap；不改变正文顺序。
- **内容脚手架**：只保留 H2“页面定位”、H2“适用对象”、H2“待补充说明”；不写元数据、callout、相关链接、维护说明。
- **记录页**：一句使用说明 + H2“本期记录”+ H2“待跟进”；不写元数据、callout、相关链接、维护说明。

### 结构图节点预算

索引表始终是全量导航；Mermaid 结构图按类型压缩，避免层级过深或宽分支刷屏。

| 类型 | `render_mindmap.py` 预设 | 真实节点上限 | 每父分支 | 最大层级 |
|---|---|---:|---:|---:|
| 首页 | `--preset home` | 40 | 12 | 不限 |
| 纯索引页 | `--preset pure` | 50 | 12 | 不限 |
| 半索引页 | `--preset semi` | 30 | 12 | 3 |

- 上限只计**真实 wiki 节点**；`……（其余 N 项见索引表）` 汇总叶不计入。
- 超出预算或每父 12 个分支时，按 BFS 整组纳入并折叠为汇总叶；N 为该分支全部被省略的后代节点数。
- 结构图被压缩时，页面必须补一句：“结构图按节点上限压缩显示；更多节点见索引表与左侧目录树。”
- 索引表用 `scripts/render_index.py`；单表超过 80 行时按 [`references/xml-patterns.md`](references/xml-patterns.md) 的“大索引表分表”规则拆表。

## 流程总览

```text
Step 1 确认范围与身份
→ Step 2 盘点节点树并生成 manifest
→ Step 3 分类并确定写入白名单
→ Step 4 取基线、revision、history anchor
→ Step 5 生成 XML 并 parse 预检
→ Step 6 写入（overwrite / 精准编辑）
→ Step 7 回读验证（行数、链接、mindmap）
→ Step 8 输出报告；失败逐页回滚
```

### Step 1：确认范围

给出页面链接时直接进入 Step 2，用 `--node-token` 定位，不列举其他知识空间。按空间名称查找时再列举可见空间。

```bash
lark-cli wiki +space-list --as user --format json --page-all --page-limit 0
```

记录要处理的 `space_id`，排除官方示例库等无关空间。Wiki 全程使用 `--as user`；`auto` 常被解析成 bot。

### Step 2：盘点

按给定范围选用以下一条只读命令。只有明确授权检查页面下级时才在第一条中加 `--include-children`。涉及跨目录迁移或归类时，按名称加载 `lark-drive` 并核对 `knowledge_organize` 工作流。

```bash
# SKILL_DIR 指向本次加载的 SKILL.md 所在目录，在 DSH 中使用 Base directory for this skill。
: "${SKILL_DIR:?请先设置本技能的实际目录}"
python3 "$SKILL_DIR/scripts/audit.py" \
  --node-token "$WIKI_URL" --check-index \
  --out .local/wiki-audit/page.tsv
# 整个空间
python3 "$SKILL_DIR/scripts/audit.py" \
  --space-id "$SPACE_ID" --check-index \
  --out .local/wiki-audit/manifest.tsv
```

它递归读取节点树、正文长度、失效节点，并输出 TSV/JSON。没有 Python 或需要单点核查时，用：

```bash
lark-cli wiki +node-list --space-id "$SPACE_ID" --page-all --page-limit 0 --as user --format json
lark-cli wiki +node-list --space-id "$SPACE_ID" --parent-node-token "$NODE_TOKEN" --page-all --page-limit 0 --as user --format json
lark-cli docs +fetch --doc <OBJ_TOKEN> --as user --doc-format markdown \
  --format json --jq '.data.document.content | length'
```

### Step 3：分类并冻结白名单

manifest 中每页必须有 `action`：`overwrite` / `precise` / `review` / `skip` / `blocked`。
报告中标明 `blocked` 的未读页面和 `scope_limited` 的索引。范围不足、未读全或分页中断时，不能宣称索引已完整验证。只读巡检现在停止并交付报告，脚本推荐的动作不构成写入授权。
只有明确列出的页面允许写入；`review` 需要人工确认后才能改成 `overwrite`/`precise`，`skip` 和未列出的页面一律只读。

### Step 4：基线与锚点

```bash
lark-cli docs +fetch --doc <OBJ_TOKEN> --as user --doc-format xml --detail full \
  --format json > baseline.json
lark-cli docs +history-list --doc <OBJ_TOKEN> --page-size 1 --as user --format json
```

记录 `revision_id` 和 `history_version_id`。overwrite 时带 `--revision-id`，避免覆盖他人并发修改。

### Step 5：生成与预检

按 [`references/page-templates.md`](references/page-templates.md) 选择模板。索引表用 `scripts/render_index.py`；结构图用 `scripts/render_mindmap.py --preset home|pure|semi`。`render_index.py` 需要租户 wiki 根地址：`--base-url "https://<tenant>.feishu.cn/wiki/"` 或环境变量 `LARK_WIKI_BASE_URL`。XML 写本地文件，用 `@文件` 传参，避免 shell 转义。

```bash
lark-cli docs +script --command parse --content @draft.xml --as user --format json
```

要求 `data.assessment.status = passed`。检查：`<title>` 与节点标题一致、`&` 已转义、mindmap 顶格且无 Tab、rowspan 与缺失单元格一致、首页/纯索引页/半索引页标题后第一个块是“本页为索引页”blockquote。

### Step 6：写入

```bash
# 空白页/模板页
lark-cli docs +update --doc <OBJ_TOKEN> --command overwrite \
  --content @draft.xml --revision-id <REVISION_ID> --as user --format json

# 有内容页的精准编辑
lark-cli docs +update --doc <OBJ_TOKEN> --command block_replace \
  --block-id <BLOCK_ID> --content @section.xml --as user --format json

# 更新首页已有 Mermaid 画板
lark-cli docs +whiteboard-update --whiteboard-token <BOARD_TOKEN> \
  --input_format mermaid --source @mindmap.txt --overwrite --as user --format json
```

写入串行执行，不并发。每页写入前重新确认 `revision_id`。

### Step 7：验证

```bash
lark-cli docs +fetch --doc <OBJ_TOKEN> --as user --doc-format xml --format json
```

逐页核对：

- `<title>` 与 wiki 节点标题一致。
- 首页/纯索引页/半索引页标题后第一个块是 `<blockquote><p>本页为索引页</p></blockquote>`，且只出现一次。
- 首页索引行数 = 非首页节点数；纯索引页/半索引页索引行数 = 全部后代节点数。
- 多张分表时，各表数据行之和 = 预期行数；每张分表都有表头，rowspan 按组内行数计算。
- 结构图真实节点数 ≤ 类型上限；被截断时汇总叶存在，且汇总叶不计入上限。
- 结构图被压缩的页面有说明句：“结构图按节点上限压缩显示；更多节点见索引表与左侧目录树。”
- 纯索引页有“页面指引 / 子页面索引 / 页面结构”三个 H2；半索引页保留原正文并追加两个索引 H2。
- 所有内链 token 都属于当前空间/允许的跨空间页面；失效 token 为 0。
- 内容脚手架只有 3 个 H2：页面定位、适用对象、待补充说明。
- 记录页只有“本期记录/待跟进”2 个 H2，且没有编造记录。
- 正文无裸 `TBD` / `TODO` / `待定` / `暂无`。
- 首页导出 mindmap 预览目检：`whiteboard +export --output-type preview --output preview.jpg`。

### Step 8：报告与回滚

失败页立即回滚：

```bash
lark-cli docs +history-revert --doc <OBJ_TOKEN> \
  --history-version-id <ANCHOR> --as user
```

报告至少包含：写入页清单、每页 revision/anchor、验证结果、未改薄页清单、失效/无权节点。

## 关键陷阱

| 陷阱 | 规则 |
|---|---|
| 身份 | Wiki 全程 `--as user`；403 只记录 blocked，不切 bot |
| bot 与部门 | bot 身份不能管理知识空间部门成员；不要试错 |
| overwrite | 清空重写、block id 全变；有内容/评论/图片/画板的页面禁止使用 |
| 标题 | `<title>` 必须与 wiki 节点标题一致；本 skill 不改节点标题 |
| 特殊字符 | XML 文本中的 `&` 写 `&amp;`；mindmap 节点避免 ASCII 括号、引号、`&` |
| rowspan | 被合并单元格后续行不再输出；`sum(rowspan)` 必须等于数据行数 |
| emoji | 只用 📚 📌 ⚠️ 💡 📝 🏁 ✅ ❌ ⭐ 等实测稳定 emoji |
| 链接 | 内链用 `https://<域名>/wiki/<node_token>`；不要用 obj_token 拼 wiki 链接 |
| 配额 | 遇到 99991403 立即停止，不循环重试 |
| 超大表 | 单表数据行 > 80 时拆成多张同结构表；300+ 行单表会触发 5000000 文档引擎错误 |
| 导图上限 | 首页/纯索引/半索引真实节点上限 40/50/30，每父最多 12 个分支；汇总叶不计入上限 |
| 汇总叶 | `……（其余 N 项见索引表）` 是合成标签，不是 wiki 节点；N 统计该分支全部被省略的后代；允许重复文案，不去重 |
| append 丢正文 | 末块为表格/画板时 `append` 可能清空原正文；内容页追加索引改用 `block_insert_after` 锚定最后一个块，写后必须核对原正文关键词 |
| rowspan=1 | 飞书会省略 `rowspan="1"`；回读校验时，三列且首格无 rowspan 的行按 1 计 |
| 无标题节点 | 空标题节点不写入索引/mindmap，在报告中单列“未命名空白节点待整理” |
| Skill 自身 | 重命名/移动后需重载会话，旧 slash 命令可能仍被缓存 |

## 参考与脚本

| 文件 | 用途 |
|---|---|
| [`references/page-standards.md`](references/page-standards.md) | 统一页面样式标准 |
| [`references/page-templates.md`](references/page-templates.md) | 首页/目录/内容脚手架/记录页模板与占位符 |
| [`references/operations.md`](references/operations.md) | 完整操作流程、manifest 字段、验收清单 |
| [`references/xml-patterns.md`](references/xml-patterns.md) | mindmap、rowspan 索引表、callout 等模式 |
| [`templates/`](templates/) | 可直接复制的 XML 骨架 |
| [`scripts/audit.py`](scripts/audit.py) | 只读盘点并生成 manifest |
| [`scripts/render_index.py`](scripts/render_index.py) | 从 manifest 生成目录/首页索引表 XML |
| [`scripts/render_mindmap.py`](scripts/render_mindmap.py) | 按 `home/pure/semi` 预设生成带节点预算与汇总叶的 Mermaid 分支行 |

## 完成后汇报

空间名与 space_id、三类索引页数量、写入页数、未改页数、索引行数、结构图真实节点/汇总叶/总节点、每页 revision 与 history anchor、验证结果、薄页与失效节点清单。若只完成试点，明确暂停并等待用户验收。
