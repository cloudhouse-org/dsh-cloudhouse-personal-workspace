# 大云屋工作台 _(dsh-cloudhouse-personal-workspace)_

在 DeepSeek Harness 侧栏通过列表、看板、甘特图和日历跟进飞书项目，编辑节点和排期，也可打开报销、考勤、知识库和开发文档任务草稿。

**[下载 v0.4.2 安装包](https://github.com/cloudhouse-org/dsh-cloudhouse-personal-workspace/releases/tag/v0.4.2)**　按运行 DSH 的操作系统选 ZIP。插件不内置飞书 CLI，首次使用可在「环境与账号」检测本机飞书 CLI（`>= 1.0.101`）或通过 DSH 引导安装。GitHub 自动生成的 Source code 是开发源码。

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

每个 ZIP 都含对应系统的 x64 和 ARM64 可执行文件、插件包和安装脚本。升级时按相同步骤重新安装即可。桌面版与 Web 使用各自的插件配置（`desktop` 与 `web` profile），互不冲突。

### macOS 桌面版

1. 打开一次 DeepSeek Harness，等主界面加载后按 ⌘Q 完全退出。
2. 解压 `cloudhouse-workbench-0.4.2-macOS.zip`。保留同目录的 `.tgz`，双击 `安装大云屋工作台.command`。
3. 看到“安装完成”后重新打开应用，从侧栏进入「大云屋工作台」。如果之前取消过固定，可在「更多」中找到它。

也可在解压后的目录运行以下命令。脚本会校验包，把副本存入 DSH 主目录的 `plugin-packages`，再调用应用自带的 CLI。无需另装 Node.js。如应用不在默认“应用程序”目录，可用 `DSH_APP` 指定路径。

```sh
sh ./安装大云屋工作台.command
```

### Windows 桌面版

1. 打开一次 DeepSeek Harness，等主界面加载后，**右键系统托盘中的 DeepSeek Harness 图标选择「退出 DeepSeek Harness」**（仅点击窗口右上角 `×` 会最小化到托盘，不会退出应用）。
2. 完整解压 `cloudhouse-workbench-0.4.2-Windows.zip`。保留解压目录结构（`.tgz` 与 `scripts/`），双击 `安装大云屋工作台.bat`。
3. 看到“安装完成”后重新打开 DeepSeek Harness，从侧栏进入「大云屋工作台」。

脚本会自动从注册表和默认安装目录探测内置命令（`resources\runtime\cli\bin\dsh.cmd`），校验包并写入 `%USERPROFILE%\.dsh\plugin-packages` 持久化缓存。无需另装 Node.js。如自定义了安装目录，可先设置环境变量 `DSH_DESKTOP_DIR` 后运行。

### DSH Web

在运行 Web 服务的电脑上安装 DSH CLI，关闭服务，解压对应系统的 ZIP。在解压目录运行对应的命令，完成后用 `dsh web` 重启。

| 系统 | 安装包 | 安装命令 |
| --- | --- | --- |
| macOS | `cloudhouse-workbench-0.4.2-macOS.zip` | `sh ./安装大云屋工作台.command web` |
| Windows | `cloudhouse-workbench-0.4.2-Windows.zip` | `.\安装大云屋工作台-Web.bat` |
| Linux | `cloudhouse-workbench-0.4.2-Linux-Web.zip` | `sh ./install-web.sh` |

Web 版使用服务所在电脑的飞书身份。请使用个人 DSH 实例，避免让其他人通过共享实例操作你的账号。

### 依赖

- 使用面板只需可用的 DSH。实际执行会话需要已配置的模型。Web 兼容性测试覆盖 0.1.5-rc.2、0.2.1-rc.2、0.3.0-rc.1。
- 本地脚本使用 Python 3。PDF 提取使用 Poppler 的 `pdftotext`，考勤表读写使用 `openpyxl`。请确保 DSH 的执行环境能找到它们（Windows 可通过 `winget`/`choco` 或 Poppler for Windows 将 `pdftotext.exe` 加入 `PATH`）。
- 安装脚本先校验插件包，安装后执行内置 CLI 的版本检查。「项目管理」和「环境与账号」优先使用兼容的本机 `lark-cli`（1.x，自 1.0.101 起），找不到时自动使用内置版。无需全局安装或修改系统 PATH。
- 安装包中的飞书任务 Skill 也包含按需调用内置 CLI 的说明。报销、考勤和知识库操作仍需要相应的资源权限与配套技能。项目授权只覆盖项目管理。

## 使用

### 首次连接飞书

1. 打开「大云屋工作台 → 环境与账号」，确认飞书 CLI 来源和版本。已有可用配置及授权时会直接识别。
2. 若提示配置应用，点击「扫码配置应用」，用飞书扫码完成配置。再点击「扫码登录」，用自己的账号授权。也可以点「打开飞书授权」在浏览器中完成。
3. 确认账号、项目数据读取和节点写入授权。授权不足可点击「重新授权」。如果已授权仍无法访问，请让项目表管理员确认表格协作权限。点击「进入项目管理」。

### 项目管理

先用「项目进度」「风险聚焦」「全部节点」选择数据范围，再在右侧切换展示方式。切换时保留搜索、筛选和当前页面中的排期设置。点击右上角「专注模式」可收起工作台导航和概览，按 Esc 退出。

| 视图 | 用法 |
| --- | --- |
| 列表 | 展开项目查看进度，点击节点查看详情、复制摘要或编辑。 |
| 看板 | 按未开始、进行中、有卡点、已结束分列。未结束且填写了卡点的节点只计入「有卡点」。在「显示」中关闭单列后，节点回到各自的飞书状态列。可拖动卡片预填编辑表单，或点击列头加号新建节点。 |
| 甘特图 | 按项目折叠或展开，切换日、周、月和全览。横条显示开始至预计结束，缺少预计结束时用实际结束。菱形表示单个已知日期，圆点标记实际结束。拖动有完整计划的横条可整体调整起止日期。点击「未排期」补充日期。 |
| 日历 | 按预计结束、开始或实际结束查看节点。选中日期展开当天清单，点击「未设置」查看缺少对应日期的节点。在预计结束或开始视图中可点击「当天新建」。 |

- **筛选**　按 `/` 或 `⌘/Ctrl + K` 搜索，也可按所属项目、状态、优先级、风险和「与我相关」筛选。「项目进度」按项目状态筛选，可查看活跃项目下已结束的节点。其他两个范围按节点状态筛选。卡点和逾期同时存在时，风险列表只计一次。
- **拖动**　在看板或甘特图上拖动只会打开修改草稿。把卡片从「有卡点」移到「未开始」或「进行中」会提示清空原说明。请先核对字段，再点击「保存更改」。取消不会写入飞书。触屏或键盘用户可打开节点详情选择「编辑节点」。
- **编辑**　点击节点，选择「编辑节点」。可修改「节点进度人工说明」「节点当前卡点人工说明」、节点状态、优先级、开始时间、预计结束时间和实际结束时间。日期按天填写。卡点解决后可清空说明。自动生成的「节点进度」只读。
- **新建**　在对应项目下点「新建节点」，或使用右上角「新建节点」选择所属项目。输入名称，按需设置排期和说明。点击「创建节点」会在飞书中新增记录并关联所选项目。
- **同步**　只提交本次改动。保存前重新读取要改的字段，发现内容变化会提示核对。保存后回读飞书并更新页面。若结果待确认，请先刷新核对，避免重复创建。飞书端有变更时点「刷新」立即读取，普通加载可复用 60 秒内的缓存。

### 会话任务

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

项目管理默认连接大云屋项目管理多维表格。要更换数据源，可在启动 DSH 前设置 `CLOUDHOUSE_PROJECT_BASE_URL` 为同结构的飞书 Base 链接，需包含「项目表」和「项目节点表」。

项目读写固定使用当前飞书用户身份（`--as user`）。扫码登录请求 `base:table:read`、`base:field:read`、`base:record:read`、`base:record:update`、`base:record:create` 与 `drive:file:upload`（报销附件上传所需）。凭据由本机飞书 CLI 管理。没有相应授权时隐藏创建或编辑入口，实际可写范围仍由飞书的表格和字段权限决定。

### 项目报销面板

侧栏「项目报销」提供 UI 驱动的报销：上传发票图片或 PDF、识别票面、选择所属项目、写入飞书「项目报销」表并触发小云通知。识别由服务端完成，模型密钥不落到本机。

| 环境变量 | 说明 |
|---|---|
| `CLOUDHOUSE_AGENT_BASE_URL` | 识别服务地址，默认 `https://cloudhouse.com.cn/cloudhouse-agent` |
| `CLOUDHOUSE_AGENT_TOKEN_FILE` | 0600 权限的插件凭证文件，优先于下一项 |
| `CLOUDHOUSE_AGENT_TOKEN` | 插件凭证明文，仅用于本地调试 |
| `CLOUDHOUSE_REIMBURSEMENT_TABLE_ID` | 报销表 ID，默认 `tbl4LE0c5NcmV4xP` |

未配置凭证时面板仍可上传并手动填写，只是无法自动识别。PDF 由本机 `pdftoppm` 转成图片后再送识别，缺少 poppler 时请改传图片。提交前会按「发票号码」查重，该字段不存在时自动跳过号码级查重。

其余任务只填写 DSH 输入框，发送由你决定。发送后模型按 Skill 流程调用工具。

- **报销**　目标表优先用会话中的链接或环境变量 `CLOUDHOUSE_REIMBURSEMENT_URL`。否则按名称查找“项目报销”，无法唯一定位时再补充表链接。申报人从当前飞书登录身份获取。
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

`release:local` 运行离线测试，首次打包时下载并校验 [飞书官方 CLI v1.0.101](https://github.com/larksuite/cli/releases/tag/v1.0.101)，缓存到 `.local/lark-cli/`。在 `release/` 生成 macOS、Windows、Linux Web 三个 ZIP 和 SHA-256 校验清单。普通 `npm pack` 生成的源码包不含 CLI。它不会发布到远端，也不会安装到个人 DSH。要运行真实 Web 测试，先准备 Chromium。可用 `DSH_BIN` 指定其他 DSH 可执行文件。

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

本地开发时可用 `--link` 把 `skills/` 下的技能目录和 `test/test_workflows.py` 换成指向源仓库的软链接，改源仓库即可生效，不必反复同步。`npm pack` 会丢弃软链接内容，所以 `--check` 和打包都会拒绝软链接状态；发版前先运行一次 `npm run sync:skills` 生成实体文件。

```sh
npm run sync:skills -- --link
```

## 卸载

完全退出对应客户端（macOS 按 ⌘Q；Windows 右键系统托盘退出）后，在解压目录中选择对应方式。独立安装的技能、工作区与会话保留。

```sh
# macOS 桌面版
sh ./安装大云屋工作台.command remove
# macOS Web
sh ./安装大云屋工作台.command remove-web
# Linux Web
sh ./install-web.sh remove-web
```

```powershell
# Windows 桌面版（也可直接双击 卸载大云屋工作台.bat）
.\卸载大云屋工作台.bat
# Windows Web
.\安装大云屋工作台.bat remove-web
```

也可直接运行原生 CLI 卸载 Web 版：

```sh
dsh plugin --profile web remove dsh-cloudhouse-personal-workspace
```

## 维护者

CloudHouse 团队 · [技能问题反馈](https://github.com/cloudhouse-org/cloudhouse-skill/issues)

## 致谢

面板布局参考 [dsh-guizang-design](https://github.com/op7418/dsh-guizang-design)。工作台使用大云屋提供的 SVG 标志，组件和任务流程独立实现。

## 贡献

团队成员可提交 PR。请附上复现步骤、相关测试和脱敏截图。涉及技能行为的改动同步更新源仓库与快照。请勿提交业务附件、账号、真实发送记录或个人配置。

## 许可证

[MIT License](LICENSE) © 2026 CloudHouse。
