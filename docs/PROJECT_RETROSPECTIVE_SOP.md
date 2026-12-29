# SEO Copilot 项目复盘与交付 SOP

更新日期：2026-12-29。依据当前本地仓库 `main`（`68971ec`）及既有验证记录整理。本文覆盖扩展、官网、统计和发布链路。历史报告记录的是当时的构建与证据；判断**当前版本**时，先看源码、当前构建和本次验收记录。目前插件版本为 `1.4.1`，本地已打包；[Phase 6 回归记录](testing/phase6/PHASE6_REGRESSION_ACCEPTANCE.md)仍把正式 Chrome 端到端验收列为证据缺口，不能把“已打包”写成“已通过上架验收”。

## 一、踩过的坑、处理方式与防复发规则

| 场景 | 已发生的问题与影响 | 当时如何处理；当前边界 | 后续固定动作 | 依据 |
| --- | --- | --- | --- | --- |
| 原生 Popup 尺寸 | 使用依赖 `vw/vh` 的 `min()` 尺寸时，真实工具栏 Popup 曾收缩成窄条；扩展文档 Tab 的截图没有暴露这一问题。 | 改为明确的 Popup 尺寸；当前源码为 720×600。历史记录中的 520×600 是旧阶段值，当前尺寸仍要用最新构建在原生工具栏 Popup 复验。 | 涉及 Popup 布局时，先测真实工具栏 Popup 的打开、关闭重开、长内容和窄窗；记录扩展 ID、构建哈希与截图。 | [实施验证记录](testing/SEO_COPILOT_1.4.0_IMPLEMENTATION_VERIFICATION.md)、[当前样式](../src/styles.css) |
| Popup 与 Side Panel 状态串页 | 两个界面会卸载/重建；只按 URL 缓存会把同 URL 的不同 Tab、刷新前后的结果混淆，旧异步请求还可能晚到覆盖新结果。 | 先做 `chrome.storage.session` PoC，再按 Tab ID、URL、generation 校验快照；刷新失效、旧代次拒绝、超限回退重扫。Chrome for Testing 的 Reload 验证方式受限，正式 Chrome Reload 仍待复核。 | 修改扫描/快照逻辑时测同 URL 双 Tab、刷新、导航、Rescan、权限撤回、旧请求晚到、Reload；快照缺失或超限应重扫，不能展示旧报告。 | [P0 PoC](testing/SEO_COPILOT_1.4.0_P0_SESSION_STORAGE_POC.md)、[实施验证记录](testing/SEO_COPILOT_1.4.0_IMPLEMENTATION_VERIFICATION.md) |
| 图片来源与计数 | 懒加载/离屏图片使早期清单漏项；三组 CSV 对照又发现本方各多一条 Bing tracking URL。简单按域名或第三方图片过滤会误删真实图片。 | 扩大受支持的图片来源，并对 `bat.bing.com/action/0` 做精确端点排除。区分可报告图片与参与 Audit 的子集；保留重复 URL 的行数语义。 | 用同一页面、同一时点的 DOM、导出 CSV 和截图核对；CSV 按 URL **多重集**比较，单独列出过滤项，不能只比较去重数量。 | [Phase 2 矩阵](testing/phase2/PHASE2_MATRIX_AND_RESULTS.md)、[Phase 3 口径](testing/phase3/PHASE3_CANDIDATE_DECISIONS.md)、[扫描器](../src/analyzer/scanner.ts) |
| 图片状态与 429 | 图片可显示不等于拿到 HTTP 状态；429、CORS、超时会留下“未检查”，把空状态当 200 或失败都会误导。重复全量刷新还会增加限流。 | 采用有界并发、5 分钟状态缓存、按图片请求 Origin 的 429 冷却、`Retry-After`、旧状态来源标记和 runId/代次保护。历史与当前结果不能混用。 | 同一轮记录请求/响应、冷却和 CSV；分别测 200、404、429、无响应、缓存过期、手动强制刷新、跨 Origin 和旧请求覆盖。无最终状态码时标“未检查”。 | [Phase 2 矩阵](testing/phase2/PHASE2_MATRIX_AND_RESULTS.md)、[Phase 3 口径](testing/phase3/PHASE3_CANDIDATE_DECISIONS.md)、[状态实现](../src/popup/PopupToolViews.tsx) |
| 字数与竞品对比 | Thunderbit 截图中本方 2,380、竞品 2,473；另一个动态页面的 `innerText` 与 `textContent` 差异巨大。不同 DOM 时点、正文提取和分词规则会导致数字不同。 | 记录了可疑机制和可重复输入，但没有证明 93 词差异的唯一根因；没有凭一张竞品截图改评分算法。当前把字数表述为可见文本估计。 | 先固定同一页面、同一时点的 DOM 和两边导出；拆开“可见文本抽取”和“分词”核对，再决定是否改规则与 `CONTENT_001`。差异本身先记为观察，不直接判缺陷。 | [实施验证记录](testing/SEO_COPILOT_1.4.0_IMPLEMENTATION_VERIFICATION.md)、[Phase 2 矩阵](testing/phase2/PHASE2_MATRIX_AND_RESULTS.md) |
| 功能边界与文案 | Structured Data 的“检测”容易被误写成完整 Schema 验证；Social tags、Outgoing links 入口存在但能力未完成；AI Fix 只给建议，不自动修改网页。 | 收紧产品与官网文案，保留未检查/Coming soon 状态；AI Fix 只支持已列明的 Title/Meta 问题。 | 每次新增页面、截图或商店文案，先对照当前源码和[产品事实](../PRODUCT_FACTS.md)；把检测、诊断、外部验证和自动修复分开表述。 | [HANDOFF](../HANDOFF.md)、[AI Fix 验证](testing/AI_FIX_MVP_VALIDATION.md)、[官网审计](WEBSITE_AUDIT_2026-09-04.md) |
| 官网分析初始化与跳转 | GA4 同意后加载顺序、gtag 命令队列和跳往商店时的 Mixpanel 发送曾分别返修；普通导航点击可能在请求送出前离开页面。 | 同意后先初始化 GA4 命令队列，gtag 用参数形式入队；安装 CTA 使用 `sendBeacon`/立即发送。新增事件保持同意门槛，拒绝或撤回不额外上报。 | 测未选择、拒绝、接受、撤回、恢复已接受状态及路由切换；在 Network/平台后台核对实际到达与重复，不以代码调用次数代替到达量。 | 提交 `7abf4d9`、`e643a59`、`12e32dc`；[埋点表](ANALYTICS_EVENT_TABLE.md) |
| 官网 SEO 构建与线上证据 | 静态构建依赖 `NEXT_PUBLIC_SITE_URL`；本地能生成页面，不等于线上 canonical、hreflang、sitemap、robots 可抓取。旧工具页还存在内容过薄与多语言回退问题。 | 将生产站点 Origin 作为显式构建输入，补 metadata 校验与工具页独立内容。生产 URL 的真实响应仍需另验。 | 用目标域名构建并检查导出产物；部署后在真实 URL 复查页面、canonical/hreflang、sitemap、robots、OG/JSON-LD 和多语言路由。 | [官网审计](WEBSITE_AUDIT_2026-09-04.md)、[站点配置](../website/src/lib/site.ts)、提交 `64d5804` |
| 版本与发布包一致性 | 历史文档、构建脚本、两份 Manifest、npm 版本及 22 个语言页脚曾处于不同阶段；ZIP 文件名或旧截图不能证明当前包身份。 | 1.4.1 将上述当前版本入口统一，构建校验比较 npm 与 Manifest；打包后核对 ZIP 根目录 Manifest、全部文件与 SHA-256。历史文档中的旧版本号保留为历史事实。 | 每次发版先统一版本，再重新测试/构建，从当次 `dist` 打包；记录包哈希、扩展 ID 和测试日期。旧构建哈希、旧截图不可用于新版本验收。 | [HANDOFF](../HANDOFF.md)、[构建校验](../scripts/verify-extension-build.mjs)、[人工验收清单](testing/SEO_COPILOT_1.4.0_MANUAL_CHROME_ACCEPTANCE.md) |
| 测试结果与验收结论混淆 | JSDOM/PoC、Chrome for Testing 文档页、正式 Chrome 原生 Popup、真实 AI 后端分别证明不同层级。曾出现并行测试 worker 内存中断及 429 用例一次超时。 | 记录每次失败及复跑结果；自动化通过只说明代码路径，Phase 6 因缺真实 Chrome 证据未签核。 | 报告逐项写“通过/失败/无法验证”和证据层级；测试环境故障与产品失败分开，复跑不能抹掉首次失败。发布门槛按真实用户路径判定。 | [实施验证记录](testing/SEO_COPILOT_1.4.0_IMPLEMENTATION_VERIFICATION.md)、[Phase 6 验收](testing/phase6/PHASE6_REGRESSION_ACCEPTANCE.md) |

## 二、标准 SOP：从需求到发布

### 0. 建立本次变更基线

**输入：**需求、目标版本、目标平台（插件/官网/后端）、目标环境。先运行 `git status --short`、`git log -1 --oneline`，记录当前分支、提交号、未提交改动和实际版本。阅读 [HANDOFF](../HANDOFF.md) 顶部当前状态与[产品事实](../PRODUCT_FACTS.md)。

**产出：**一条变更记录，写清目标、影响文件/用户路径、明确不做的范围、验收人和完成条件。历史计划或截图与当前代码冲突时，标出日期和版本，不直接沿用旧结论。已有未跟踪文件先辨认归属，不使用 `git add -A` 盲目提交。

### 1. 固定行为口径与数据边界

1. 写出用户操作、预期状态、异常状态及可观测结果。SEO 规则明确输入、阈值、Severity、分数影响与 Popup badge 口径；不要用竞品显示值代替本产品规则。
2. 涉及 Tab/页面状态时写出 Tab ID、URL、generation、权限和旧异步请求的处理。涉及图片时分开定义“发现/可报告/可审查/状态已验证”。
3. 涉及 AI、统计或外部请求时，先列出发送字段、触发条件、目的地和保存位置，对照并按当前实现更新[隐私数据地图](PRIVACY_DATA_MAP.md)与[埋点表](ANALYTICS_EVENT_TABLE.md)。只发送完成目的所需字段。
4. 用一两个真实页面或固定 fixture 复现问题，保留当前页面状态、时间和版本。根因未证实时标“待查”，避免先改评分或扩大过滤范围。

**通过条件：**实施范围、边界和可测断言一致；未实现功能不进入“已支持”文案。

### 2. 最小实现与定向验证

在扫描器、状态层、界面或官网对应的单一责任位置改动。先跑与改动直接相关的测试；涉及竞态、权限、缓存、429 或统计同意时，覆盖成功、失败、过期和重复触发。复制、跳转和扫描等用户动作不能因统计失败而中断。

**通过条件：**定向测试通过，关键字段与结果能追到同一输入；失败路径不会显示旧数据或伪成功。若测试因 worker/时限失败，记录首次结果、单独复现与后续全量结果。

### 3. 全量构建与静态门槛

在仓库根目录执行：

```powershell
npm ci
npm test
npx vitest run --config website/vitest.config.mts
npm run build
git diff --check
```

修改官网时另在 `website/` 执行生产构建；`NEXT_PUBLIC_SITE_URL` 使用目标站点的 HTTP(S) Origin：

```powershell
$env:NEXT_PUBLIC_SITE_URL='https://seo-copilot-website.vercel.app'
cd website
npm run build
```

如修改了官网 SEO 元数据，部署后从仓库根目录运行 `node scripts/verify-production-seo.mjs https://目标域名`，并检查实际响应中的 canonical、hreflang、sitemap、robots、OG 和 JSON-LD。根目录测试脚本排除官网测试，不能只运行 `npm test` 就宣称两端通过。

**阻塞条件：**测试、TypeScript、构建、Manifest V3 校验或必需环境配置失败。构建成功不替代原生浏览器验收。

### 4. 真实环境验收

使用**当次**构建的 `dist/`，在正式 Chrome 以“加载已解压的扩展程序”加载；记录 Chrome 版本、扩展 ID、构建/ZIP 哈希与测试日期。以[人工验收清单](testing/SEO_COPILOT_1.4.0_MANUAL_CHROME_ACCEPTANCE.md)的场景为起点，先按当前 1.4.1 功能、720×600 Popup 和当前构建更新旧版本、尺寸及哈希，再执行：

1. 原生工具栏 Popup 六模块、长内容、关闭重开、复制与导出；Popup → Side Panel 的分类与 Issue 定位。
2. 站点权限拒绝/允许/撤回、受限页面、扫描失败与重试。
3. 同 URL 双 Tab、同 URL 刷新、跨域导航、Rescan、旧结果隔离；Reload 前后会话快照。
4. 图片懒加载、精确过滤、状态缓存/强制刷新、429 和无响应；区分“可显示图片”与“状态已验证”。
5. AI Fix 用真实后端各验证一次成功与错误/限流路径，记录状态码与脱敏证据，不保存请求正文或密钥。
6. 官网在目标环境验证统计同意状态、事件到达、安装链接，以及实际响应中的 SEO 标签和多语言路由。

每项写实际结果和证据路径；无法操作时标“无法验证”及原因。任何旧截图、PoC 或模拟请求不能替代本次真实环境结果。

### 5. 发布与提交

1. 统一 `package.json`、`package-lock.json`、两份 Manifest、构建校验及 22 个 `_locales/*/messages.json` 的版本；构建后确认 `src/generated/enMessages.json` 同步。只更新当前入口，保留历史报告的原始版本事实。
2. 从本次 `dist` **内容**生成 `release/seo-copilot-vX.Y.Z.zip`。打开 ZIP，确认根目录有 `manifest.json`，版本正确，入口/图标/语言包齐全；将 ZIP 各文件与 `dist` 对照，记录 SHA-256。
3. 复查商店文案、截图、权限与隐私声明是否反映当前实现；检查 [Chrome Web Store 提交文档](CHROME_WEB_STORE_SUBMISSION.md) 的版本与地址是否仍适用，旧版说明不能直接用于新版本。
4. `git status --short`、`git diff --check`，只暂存本次源码、测试、文档和发布包。提交后再看 `git status --short`；推送、部署和商店上传各自记录目标与结果。

**发布判定：**自动化、构建、正式 Chrome 关键路径、官网目标环境、包内容及上架资料均有当次证据时才可写“验收通过”。缺真实 Chrome、真实 AI 或线上响应证据时，标记“候选包/待验收”，列出具体缺口。

## 三、每次复盘的记录模板

```text
版本 / commit / 构建哈希：
环境（Chrome、扩展 ID、官网 URL、日期）：
现象与影响：
复现输入和步骤：
预期 / 实际：
证据（测试、截图、CSV、HAR、日志）：
已确认根因 / 未证实假设：
修复范围与明确不改的范围：
定向测试 / 全量测试 / 真实环境复测：
结果：通过 / 失败 / 无法验证
剩余风险、负责人和下一次验证条件：
```

复盘结论只写证据能支持的范围。历史报告中的状态应保留日期与构建身份；新验证得出不同结果时追加新记录，不覆盖旧事实。
