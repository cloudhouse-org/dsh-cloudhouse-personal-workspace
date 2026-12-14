# 大云屋工作台 _(dsh-cloudhouse-personal-workspace)_

大云屋工作台提供报销、考勤、知识库和开发文档四类 Skill，在 DeepSeek Harness 侧栏一键打开可编辑的任务草稿。

**项目状态**　0.1.0 内部试用版。插件自带四个 Skill、脚本、模板和图标。点击任务只填写 DSH 输入框，发送由你决定。

**文档**　[任务与模板](#使用) · [技能来源](https://github.com/cloudhouse-org/cloudhouse-skill) · [DSH 桌面版插件说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md#bundled-command-runtime)

## 目录

- [安装](#安装)
- [使用](#使用)
- [配置与权限](#配置与权限)
- [开发与验收](#开发与验收)
- [卸载](#卸载)
- [维护者](#维护者)
- [致谢](#致谢)
- [贡献](#贡献)
- [许可证](#许可证)

## 安装

### macOS 桌面版

1. 打开一次 DeepSeek Harness，等主界面加载后按 ⌘Q 完全退出。
2. 解压 `大云屋工作台-0.1.0-macOS.zip`。保留同目录的 `.tgz`，双击 `安装大云屋工作台.command`。
3. 看到“安装完成”后重新打开应用，从侧栏进入「大云屋工作台」。如果之前取消过固定，可在「更多」中找到它。

也可在解压后的目录运行以下命令。脚本会校验包，把副本存入 DSH 主目录的 `plugin-packages`，再调用应用自带的 CLI。无需另装 Node.js。

```sh
sh ./安装大云屋工作台.command
```

### DSH Web

桌面版和 Web 使用各自的插件配置。仅使用 Web 时，把 `.tgz` 放在固定目录，关闭当前 Web 服务，在包所在目录运行以下命令。保留该文件供包管理器后续使用。

```sh
dsh web --help
dsh plugin --profile web add "$PWD/dsh-cloudhouse-personal-workspace-0.1.0.tgz"
dsh web
```

### 依赖

- 使用面板只需可用的 DSH。实际执行会话需要已配置的模型。Web 兼容性测试覆盖 0.1.5-rc.2、0.2.1-rc.2、0.3.0-rc.1。
- 本地脚本使用 Python 3。PDF 提取使用 Poppler 的 `pdftotext`，考勤表读写使用 `openpyxl`。请确保 DSH 的执行环境能找到它们。
- 涉及飞书的任务需要已授权的 `lark-cli` 和相应资源权限。按需安装飞书官方的 `lark-shared`、`lark-base`、`lark-doc`、`lark-wiki`、`lark-im` 等配套技能。

## 使用

在 DSH 选好工作区，进入工作台，点击「报销」。按下面的格式填写路径和项目名后发送。路径支持单个 PDF、JPG、PNG、ZIP 或目录。相对路径以会话工作区为准。

```text
/cloudhouse-reimbursement-submit
发票文件位置（路径）：
所属项目：
```

| 分类 | 常用功能 | 更多任务 | Skill |
| --- | --- | --- | --- |
| 财务报销 | 报销，查重后确认清单再提交 | 发票查重，不写入或上传 | [报销](skills/cloudhouse-reimbursement-submit/SKILL.md) |
| 团队考勤 | 考勤推送，分环节核对样板和审批 | 考勤汇总，只导出三列 Excel | [考勤](skills/cloudhouse-attendance-push/SKILL.md) |
| 知识库 | 知识库整理，确认页面范围后修改 | 知识库巡检，只读报告 | [知识库](skills/cloudhouse-wiki-standards/SKILL.md) |
| 开发文档 | 编写 README，创建或修订并校验 | 检查 README，不改文件 | [开发文档](skills/cloudhouse-dev-readme/SKILL.md) |

- 分类页显示该类主任务的模板，支持复制。按 `/` 聚焦搜索，按 Esc 清空，结果唯一时按回车即可打开。
- 优先使用当前工作区，没有活动会话时按最近活动选择。DSH 可能复用空白会话。未编辑的工作台模板可以互换，已有文字、引用或附件时会先提示。可取消、返回原稿，或在版本支持时追加模板。
- 无工作区或连接异常时，可以先复制模板，添加工作区后重试。若同名技能来自项目的 `.dsh/skills` 或 `.agents/skills`，项目级定义优先。插件不会改写原有技能文件。

## 配置与权限

面板运行时从本地加载资源，不读取票据、账号或飞书数据。发送后，模型按 Skill 中的流程调用工具。只读、确认和审批步骤均由 Skill 指令引导，仍需保留 DSH 与飞书的权限控制。

- **报销**　目标表优先用会话中的链接或环境变量 `CLOUDHOUSE_REIMBURSEMENT_URL`。否则按名称查找“项目报销”，无法唯一定位时再补充表链接。申报人从当前飞书登录身份获取。安装包不含固定人员、表格或项目记录 ID。
- **考勤**　重新获取规则和上周自然周统计，缺人、缺日期或归属不明时先核对。统计 API 异常时只用当次提供的最新周表。推送与汇总分别执行。
- **知识库**　页面链接默认只检查这一页。需要下级页面时在会话里明确范围。涉及修改时先列出清单并确认。
- **开发文档**　仓库路径留空时使用当前工作区。离线检查不验证远程链接的可用性。

## 开发与验收

从源码构建需要 Node.js、npm、Python 3、`openpyxl`。请使用与所装 DSH 兼容的 Node 版本。在项目根目录执行下列命令。构建直接使用仓库内的技能快照。

```sh
npm ci
npm test
npm run release:local
```

`release:local` 运行离线测试，在 `release/` 生成本地包和 macOS ZIP。它不会发布到远端，也不会安装到个人 DSH。要运行真实 Web 测试，先准备 Chromium。可用 `DSH_BIN` 指定其他 DSH 可执行文件。

```sh
npx playwright-core install chromium
npm run test:dsh
```

测试使用临时 HOME 和 DSH_HOME，在回环地址启动 DSH，截图保存在 `.local/screenshots/`。不会调用模型或真实飞书。脚本测试在隔离 PATH 中模拟飞书 CLI，覆盖缺失与重复数据、失败响应、归属和范围异常。

维护时在 `src/catalog.js` 修改任务与模板。技能源在相邻的 `../cloudhouse-skill`，可通过 `CLOUDHOUSE_SKILL_ROOT` 覆盖。先改技能源，再同步到插件。同步会覆盖快照中的对应文件，`--check` 只比较。

```sh
npm run sync:skills
npm run sync:skills -- --check
npm run build
```

## 卸载

完全退出对应客户端后，在解压目录中选择对应命令。独立安装的技能、工作区与会话保留。

```sh
# macOS 桌面版
sh ./安装大云屋工作台.command remove
# Web
dsh plugin --profile web remove dsh-cloudhouse-personal-workspace
```

## 维护者

CloudHouse 团队 · [技能问题反馈](https://github.com/cloudhouse-org/cloudhouse-skill/issues)

## 致谢

面板布局参考 [dsh-guizang-design](https://github.com/op7418/dsh-guizang-design)。工作台使用大云屋提供的 SVG 标志，组件和任务流程独立实现。

## 贡献

团队成员可提交 PR。请附上复现步骤、相关测试和脱敏截图。涉及技能行为的改动同步更新源仓库与快照。请勿提交业务附件、账号、真实发送记录或个人配置。

## 许可证

[UNLICENSED](LICENSE) © CloudHouse 团队。保留所有权利。
