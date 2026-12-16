# patent-product-studio 项目协作地图与开发规范

本仓库维护 **专利产品三维图解技能（`patent-product-studio`）** 源码、Three.js 交互模板、关键结构粗模与成片渲染核验工具及离线分发包。本文件仅作全局地图与开发红线入口，建模与证据细则在下方路由指向的单源文档维护。

## 核心目录与按任务规范路由

动手修改前按任务类型加载对应单源文档，不在本文件重复抄写建模与核验细则：

| 目录 / 任务场景 | 核心职责与必读单源规范 |
| --- | --- |
| [`patent-product-studio/SKILL.md`](patent-product-studio/SKILL.md) | 技能主入口：交付范围锁定（仅网页 vs 网页+MP4）、选题分流与增量交接规范 |
| 专利选题、阅读清单与证据绑定 | 先读 [`references/evidence.md`](patent-product-studio/references/evidence.md)、[`references/observations.md`](patent-product-studio/references/observations.md) 与 [`references/recommendations.md`](patent-product-studio/references/recommendations.md) |
| 关键结构粗模与图面拓扑核对 | 先读 [`references/rough-model.md`](patent-product-studio/references/rough-model.md) |
| 三维建模、MP4 导出与最终包验收 | 先读 [`references/production.md`](patent-product-studio/references/production.md) |
| 同型号换配件 / 换工况双栏对比 | 先读 [`references/comparison.md`](patent-product-studio/references/comparison.md) |
| [`patent-product-studio/templates/`](patent-product-studio/templates/) | 通用模板（`starter/`、`compare/`）、爱乐压示例与公共三维组件库（`shared/`） |
| [`patent-product-studio/scripts/`](patent-product-studio/scripts/) | 脚手架 `new_project.py`、离线/WorkBuddy 打包器及交付验收 `verify_delivery.cjs` |
| [`downloads/`](downloads/) | 已构建发布的版本化离线安装包（禁止手工篡改） |

## 全局协作与发布红线

1. **单源维护**：调整证据精度、粗模判据或导片规则直接修改 `patent-product-studio/references/` 下对应文档，不在多处重复粘贴。
2. **证据可溯与禁猜隐藏结构**：部件卡片与镜头必须关联到真实图号、段落或手册页码；禁止按下载顺序重命名图号或凭外观照片臆测内部配合。
3. **环境干净与依赖边界**：优先复用本机已有 Node.js、Playwright、Chromium 与 FFmpeg，未经人工确认禁止自动下载浏览器驱动；冒烟生成的示例工程写至临时目录。
4. **并行工作树隔离与人工确认合入**：多任务改造走独立 Git Worktree，执行 Agent 不自行 `git commit` / `git push`；合入主干或生成 `downloads/` 新发版包前须经人工确认。

## 高频入口命令速查

- Python 全量单测：`python3 -B -m unittest discover -s patent-product-studio/tests -p "test_*.py" -v`
- Node 全部测试入口：`node --test patent-product-studio/tests/assembly-delivery.test.cjs patent-product-studio/tests/blind-review.test.cjs patent-product-studio/tests/film-regression.test.cjs patent-product-studio/tests/verify_delivery.test.cjs`
- 启用 Node 慢测时设 `STUDIO_SLOW_TESTS=1`。可用 `PLAYWRIGHT_MODULE` 指定已安装的模块，用 `CHROMIUM` 指定已安装的浏览器。Python 的浏览器测试在设置 `CHROMIUM` 或 `PLAYWRIGHT_MODULE` 后运行。
- 生成新产品脚手架（输出至临时或工作目录）：`python3 patent-product-studio/scripts/new_project.py "<目录>" --product "<产品名>"`
- 静态交付核验（无浏览器环境）：`node patent-product-studio/scripts/verify_delivery.cjs "<主页面.html>" "<输出目录>" --strict --web-only --static-only`
- 完整网页交付核验：`node patent-product-studio/scripts/verify_delivery.cjs "<主页面.html>" "<输出目录>" --strict --web-only`。两种核验均使用尚不存在的独立输出目录，完整网页核验须查阅报告中的 `layers.web.status` 并确认其为 `passed`。

## 开发约定（oil-dev）

- 快测：运行上方 Python 全量单测与 Node 测试。Node 默认给出浏览器或 FFmpeg 慢测的跳过原因。
- 重测：配置 `CHROMIUM` / `PLAYWRIGHT_MODULE` 和完整版 FFmpeg，设 `STUDIO_SLOW_TESTS=1` 后重跑上方两条测试命令，核对跳过数为零。
- 门禁：跑完快测与重测，执行 `python3 -B <skill-gate>/scripts/skill_gate.py check --skill patent-product-studio --checks links,budgets,privacy,parity,workbuddy,lint_type --run-packagers`。候选分支须带 `--local-paths <映射文件>`，在映射中指定候选仓根与隔离安装目录。合入并同步安装后，使用默认映射。
- 高风险：`patent-product-studio/SKILL.md`、`patent-product-studio/scripts/verify_delivery.cjs`、`patent-product-studio/scripts/package_workbuddy.py`、`patent-product-studio/templates/shared/**`
- 禁改：`downloads/`
