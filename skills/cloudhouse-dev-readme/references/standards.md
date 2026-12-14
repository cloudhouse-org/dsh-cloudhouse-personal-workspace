# CloudHouse README 规范

本规范是 `cloudhouse-dev-readme` 的唯一规则来源。结构以 [Standard Readme](https://github.com/RichardLitt/standard-readme/blob/master/spec.md) 为准，内容最低要求吸收 [Google README 指南](https://google.github.io/styleguide/docguide/READMEs.html)，渲染与链接规则吸收 [GitHub README 说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes)。

## 1. 规范优先级

1. **Standard Readme** 决定章节名称、顺序、必填项和标题下短描述等结构规则。
2. **Google** 补充存放位置、包级覆盖和最低内容：用途、联系人、状态、用法、文档链接。
3. **GitHub** 补充平台行为：README 识别顺序、相对链接、自动大纲、500 KiB 截断。
4. **CloudHouse** 在三者之上做团队选择：仓库根目录 `README.md` 为唯一 canonical 入口，默认中文，所有顶层代码包必须有 README。

与上游不一致时，按本文件的“CloudHouse 团队规则”执行，并在评审中说明原因。

## 2. 文件命名与存放

### CloudHouse 团队规则

- 仓库根目录使用 `README.md`，大小写敏感；不要使用 `readme.md`、`README.MD` 或 `README.markdown`。
- 每个顶层代码包目录保留最新的 `README.md`。尤其面向其他团队提供接口的包，必须在包目录说明自身用途、用法和联系人。
- Monorepo 根 README 负责仓库整体定位、统一安装/启动方式和包索引；各包 README 负责包级差异、API、示例和联系人。
- 文档仓库可以在根目录放 `README.md`；此时 `安装` 和 `使用` 可按文档仓库豁免，但用途、状态、联系人、文档链接、贡献和许可证仍必须存在。
- 已有 `.github/README.md` 或 `docs/README.md` 时，先确认它是不是当前入口。GitHub 的展示优先级是 `.github` → 根目录 → `docs`；新增根目录 README 前先处理重复入口，避免读者看到不同版本。迁移或删除旧入口需要用户确认。
- 产品/库的 README 放在实际代码目录，不把文档目录里的 README 当作代码包入口。

### 多语言

- 支持多语言时使用 `README.<BCP 47>.md`，例如 `README.zh-CN.md`；语言代码优先使用非地区分支。
- 同时存在多个语言版本时，`README.md` 保留英文；其他语言使用带语言标记的文件名。
- 只有一个 README 且正文不是英文时，可以使用 `README.md`，无需语言标记。
- 整篇标题和正文使用同一语言。中文 README 的章节标题使用下表中的中文名；`API`、`CLI` 这类技术词可保留原文。

## 3. 章节顺序

除“标题 / 横幅 / 徽章 / 短描述 / 长描述”外，所有章节使用二级标题。可选章节可以省略，但保留时必须遵守下表顺序。

| 顺序 | 章节 | 中文标题 | 状态 | 关键要求 |
|---:|---|---|---|---|
| 0 | Title | 标题 | 必填 | 首个一级标题；与仓库、目录、包名一致，或在括号中注明 |
| 1 | Banner | 横幅 | 可选 | 紧跟标题，无独立标题，使用仓库内图片 |
| 2 | Badges | 徽章 | 可选 | 无独立标题，每行一个；数量克制 |
| 3 | Short Description | 短描述 | 必填 | 无独立标题，单独一行，少于 120 字符，不以 `>` 开头 |
| 4 | Long Description | 长描述 | 可选 | 无独立标题；说明动机、边界、命名差异；可写项目状态和文档链接 |
| 5 | Table of Contents | 目录 | 100 行及以上必填 | 链接所有二级章节；从目录后的第一个章节开始；不收录标题和目录自身 |
| 6 | Security | 安全 | 可选 | 需要前置强调时放这里；否则作为“使用”后的额外章节 |
| 7 | Background | 背景 | 可选 | 动机、抽象依赖、来源 |
| 8 | Install | 安装 | 代码仓库必填 | 提供可复制的安装代码块；异常依赖使用 `依赖` 子章节 |
| 9 | Usage | 使用 | 代码仓库必填 | 提供常见用法代码块；CLI 用 `CLI` 子章节；可导入库同时展示导入和调用 |
| 10 | Extra Sections | 额外章节 | 可选 | 放在“使用”之后、“API”或“维护者”之前；每章有独立标题 |
| 11 | API | API | 可选 | 导出函数/对象、签名、返回值、事件、注意事项，或链接外部 API 文档 |
| 12 | Maintainer(s) | 维护者 | 可选 | 列出实际维护者和至少一种联系方式 |
| 13 | Thanks | 致谢 | 可选 | 也可命名为 `Credits` / `Acknowledgements` |
| 14 | Contributing | 贡献 | 必填 | 提问渠道、是否接受 PR、贡献要求；链接贡献指南、Issue、CoC |
| 15 | License | 许可证 | 必填 | 使用 SPDX 标识或 `UNLICENSED`；注明所有者；必须是最后一节 |

额外章节不叫“额外章节 / Extra Sections”。常用标题包括“状态”“环境变量”“配置”“部署”“测试”“目录结构”“常见问题”“安全”。

### 标题与描述

- 标题推荐写成 `# 项目显示名 _(repo-name)_`。如果仓库名、目录名或包管理器包名不一致，在长描述中解释。
- 短描述回答“做什么、为谁解决什么问题”，少于 120 个字符，单独一行。
- 短描述必须与包管理器 `description` 字段一致；仓库在 GitHub 上时还必须与 GitHub 仓库描述一致。无法访问 GitHub 时，在交付中列为待人工核对。
- 长描述保持简短，让读者快速判断是否适用；长篇教程、完整设计背景和 API 细节链接到其他文档。

## 4. 最低内容要求

每个包级 README 必须包含或明确指向以下内容；可以分布在允许的章节中，不必为每项新增章节。

1. **用途**：包里有什么、为什么存在、适用于谁。
2. **联系人**：实际维护者或团队，以及提问/联系渠道。没有“维护者”章节时，必须在“贡献”中写清。
3. **状态**：活跃维护、实验性、仅内部使用、已弃用等。已弃用时给出替代方案和迁移入口；未知状态先确认，不编造。
4. **用法**：安装、最小可运行示例；CLI 给出命令示例，可导入库同时给出导入与调用。
5. **文档**：至少链接一个面向用户或团队的文档入口。没有独立文档时，链接到仓库内对应说明并解释其适用范围。
6. **贡献**：提问渠道、是否接受 PR、贡献要求；有 `CONTRIBUTING.md`、Issue 或 CoC 时给出链接。
7. **许可证**：SPDX 标识或 `UNLICENSED`、版权所有者，并链接仓库内的许可证文件。

状态和文档链接可放在长描述中，使用加粗标签而非新增二级标题，以保持 Standard Readme 的无标题段落结构。

## 5. GitHub 渲染与链接

- README 只保留开发者起步与贡献所需信息；长篇文档放入 `docs/`、Wiki 或团队文档站。
- GitHub 会自动根据标题生成 Outline；100 行以下可以不写手工目录，100 行及以上必须保留手工目录。
- 仓库内文件优先使用相对链接，例如 `` `[贡献指南](docs/CONTRIBUTING.md)` ``；这样克隆到本地也能工作，并随当前分支解析。
- 以 `/` 开头的链接相对于仓库根目录；普通相对路径相对于当前 README 所在目录。
- 链接文字保持在一行，避免在链接文字中间换行。
- 本地图片使用相对路径；横幅必须指向当前仓库内的图片。静态徽章优先本地托管，减少外部请求。
- GitHub 会截断超过 500 KiB 的内容；README 必须小于该限制，并尽量保持简短。
- 所有链接不得失效；章节锚点必须与 GitHub 渲染后的标题锚点一致。

## 6. 示例与安全

- 安装和用法使用带语言标记的 fenced code block；命令可直接复制，不添加 `$` 提示符。
- 示例中的路径、变量和端口使用明显占位符或安全的示例值；正式交付前替换占位符。
- 环境变量只写名称和用途，不写真实 token、密码、私钥或生产地址。
- 代码示例应按项目现有 lint 规则校验。无法运行时，明确标注“未执行”，不要声称已验证。
- 删除不适用章节后同步更新目录；提交前检查本地链接、图片和锚点。

## 7. 评审口径

- **Error**：违反 Standard Readme 必填结构、缺少必填章节、章节顺序错误、短描述超长、目录缺章节、本地链接/图片/锚点失效、许可证不是最后一节、文件超过 500 KiB。
- **Warning**：Google 最低内容无法确认、占位符未替换、示例命令未执行、包级 README 缺失、存在重复 canonical 入口、徽章过多或外部依赖不安全。
- **Info**：可读性改进、可选章节建议、长篇内容外移建议。

校验脚本覆盖可机械检查的结构与链接；用途、联系人、状态、描述一致性和命令可运行性必须由 agent 结合仓库事实复核。

## 8. 来源

| 来源 | 本规范采用的内容 |
|---|---|
| [Standard Readme specification](https://github.com/RichardLitt/standard-readme/blob/master/spec.md) | 章节顺序、标题/描述规则、必填章节、目录、许可证、代码示例 lint |
| [Standard Readme README](https://github.com/RichardLitt/standard-readme) | 规范定位、徽章建议、README 作为代码入口的目标 |
| [GitHub: About READMEs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes) | 仓库入口优先级、自动 Outline、相对链接、500 KiB 截断、长短文档分离 |
| [Google: READMEs](https://google.github.io/styleguide/docguide/READMEs.html) | `README.md` 命名、代码目录存放、包级覆盖、用途/联系人/状态/用法/文档最低要求 |
