---
name: cloudhouse-dev-readme
description: "按大云屋团队规范创建、修订或审查代码仓库、包级 README，检查章节顺序、短描述、目录、本地链接与图片。只要求检查时不改文件。"
metadata:
  version: "1.1.0"
  requires:
    bins: ["python3"]
---

# cloudhouse-dev-readme — 团队代码 README 规范

把 README 当作代码仓库的稳定入口：**事实来自仓库，结构遵循 Standard Readme，内容满足 Google 最低要求，链接按 GitHub 渲染规则编写**。

执行前必须读取 [`references/standards.md`](references/standards.md)；新建 README 时再读取 [`templates/README.template.md`](templates/README.template.md)。本 skill 不处理 GitHub Profile README。

## 会话输入

“仓库路径”留空时使用当前工作区。相对路径从工作区解析，脚本和模板从此 Skill 的基目录解析。目录不存在时询问正确路径，不在插件安装目录生成 README。检查模式只运行离线校验和语义复核，报告位置、原因与建议。

## 适用场景

- 为代码仓库、Monorepo 或包目录新建 README。
- 修订、补全或统一现有 README 的章节、文案和链接。
- 审查 README 是否符合团队规范，输出问题清单。
- 为团队生成可复用的 README 模板。

## 工作流

### Step 1：盘点仓库事实

确认目标仓库根目录、README 路径和仓库类型。读取现有 README、包清单、目录结构、贡献指南、许可证、文档入口和能确认维护者/状态的资料。

- 区分代码仓库与纯文档仓库；Monorepo 同时识别根 README 和各包 README。
- 检查 `.github/README.md`、根目录和 `docs/README.md` 是否存在重复入口。
- 记录未知事实：项目状态、维护者、GitHub 描述、文档地址、安装/运行命令等。

**完成标准：** 列出目标 README 清单、仓库类型、可复用的真实信息和待确认事实。

### Step 2：选择动作

| 用户意图 | 动作 |
|---|---|
| 没有 README，或明确要求从模板生成 | 走“创建”分支 |
| 已有 README，要求补全/统一/修复 | 走“修订”分支 |
| 只要求检查、审查或评估 | 走“审查”分支，不修改文件 |

创建时从模板开始；修订时先读原文，保留真实内容和已有链接，只调整结构、补充缺失信息。**有实质内容的 README 禁止整文件覆盖。** 审查分支只输出报告。

**完成标准：** 明确当前分支；修订分支已有原文基线，审查分支确认只读。

### Step 3：编写或修订

按 [`references/standards.md`](references/standards.md) 应用规则：

- 根目录使用唯一的 canonical `README.md`；各顶层代码包有独立 README。
- 章节名称和顺序遵循规范；额外章节只放在“使用”之后、“API”或“维护者”之前。
- 短描述少于 120 字符，并与包管理器及 GitHub 描述一致。
- 用途、联系人、状态、用法和文档链接齐全；状态未知时先确认。
- 安装/用法示例可复制；CLI 和可导入库分别提供命令、导入与调用示例。
- 仓库内链接使用相对路径；许可证使用 SPDX 标识并放在最后一节。
- 删除不适用章节后同步更新手工目录。

**完成标准：** 每个目标 README 满足必填结构与内容，或明确列出阻塞交付的未知事实。

### Step 4：校验

先运行离线脚本，再复核脚本无法判断的语义。`SKILL_DIR` 指当前 `SKILL.md` 所在目录，不要硬编码安装路径。

```bash
python3 "$SKILL_DIR/scripts/check_readme.py" \
  README.md packages/example/README.md \
  --repo-root . --repo-type code --format text
```

纯文档仓库使用 `--repo-type docs`；希望警告也导致失败时加 `--strict`。脚本不可用时，按规范人工逐项检查。

复核以下语义：

- 短描述与 `package.json` 等包清单及 GitHub 仓库描述一致。
- 状态、维护者、文档入口真实有效。
- 安装和用法命令已执行，或明确标注未执行。
- 代码示例按项目现有 lint 规则检查；没有真实密钥或生产敏感信息。
- 重要外部链接可访问；离线脚本只验证仓库内链接和锚点。
- 包级 README 覆盖完整，没有重复 canonical 入口。

**完成标准：** 脚本 Error 为 0；Warning 已修复或在报告中说明；语义复核完成，未验证项明确标注。

### Step 5：汇报

报告包含：

- 处理分支、仓库类型和目标 README 清单。
- 新建/修订/未修改的文件。
- 校验结果：Error、Warning 数量及关键问题。
- 待确认事实、未执行命令和需要人工核对的 GitHub 信息。

**完成标准：** 用户能判断哪些文件已符合规范、哪些事实仍需确认。

## 硬规则

- **仓库事实优先**：不编造状态、人员、命令、链接或许可证；未知信息列入待确认。
- **正式交付无占位符**：`<...>`、`TODO`、`TBD`、“待补充”只能出现在明确标注的草稿中。
- **结构不妥协**：必填章节、顺序、目录和许可证位置遵循 Standard Readme。
- **根目录唯一入口**：发现 `.github`、根目录或 `docs` 多份 README 时，先确认迁移方案。
- **保护既有内容**：修订以精准编辑为主，不整文件覆盖有实质内容的 README。
- **链接可克隆**：仓库内文件使用相对链接，提交前验证本地路径和锚点。
- **安全示例**：只写环境变量名和假值，不暴露真实凭据。

## 校验脚本

[`scripts/check_readme.py`](scripts/check_readme.py) 仅使用 Python 标准库，不访问网络。它检查文件名、标题、短描述、章节顺序、手工目录、代码块、文件大小、占位符、Markdown 本地链接/图片和锚点。

```bash
python3 "$SKILL_DIR/scripts/check_readme.py" --help
```

脚本结果分为 Error、Warning、Info；默认 Error 导致非零退出码，`--strict` 会让 Warning 也导致失败。
