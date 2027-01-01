# 中考冲刺 2027（Zhongkao Sprint 2027）

为数学、物理和化学安排每日练习。可以从计划开始，也可以按考点补练，回到答错的分问继续订正。隔日巩固和延迟变式分别检验能否独立解决新题。

## 社区快速入门

本机预览不需要云账户。内置真题的完整 Worker 体积超出项目面向免费站点的部署预期，见[私有部署限制](DEPLOYMENT.md)。`pnpm run deploy:check` 使用虚构目标做本地演练。两套 CI 均不持有发布凭据。

1. 按[本机启动](#本机启动)安装依赖并运行 `npm start`，无需账号或密钥。
2. 选演示学档，打开今日计划，选 20 分钟预算做一道练习。答错时回到对应分问，试用[错题订正指南](STUDY.md)。
3. 参与开发请读[贡献指南](CONTRIBUTING.md)。安全问题请[私下报告](SECURITY.md)。Gitea 和 GitHub 各运行清单与测试、工程质量与构建两组检查，均不发布。

项目自有代码、脚本和工程文档使用 [MIT](LICENSE)。[CC BY-SA 4.0 开放清单](CONTENT-LICENSE.md)涵盖 231 道原创练习、《错题订正指南》、183 个题位的自编样例、10 个动手实验、3 道自测、20 讲和 387 条考点说明中的项目原创教学表达，包括登记的原创解析和自制配图。

目录索引、卷面索引、挂载与参考映射中的原创选择与编排，项目自有的资讯标题表达，以及绿色上升箭头和四个导航图标的自有图稿也按 CC BY-SA 4.0 开放，见[逐路径登记](CONTENT-LICENSE.md#逐路径登记)。第三条资讯仅由项目整理。默认署名为 Zhongkao Sprint contributors，请保留原署名。真题附件随仓库公开分发，另有独立说明。第三方及私有材料、商标权不在项目自有内容许可范围，详见[使用范围](NOTICE.md)。

## 目录与命令迁移

原有 pnpm 命令名和参数保持不变。直接用 Node 运行时，在仓库根目录按下表换用新路径。

| 原命令 | 现命令 |
| --- | --- |
| `node server.mjs`、`node check.mjs` | `node scripts/server.mjs`、`node scripts/check.mjs` |
| `node catalog/generate.mjs` | `node scripts/generate.mjs` |
| `node catalog/quality.mjs` | `node scripts/quality.mjs` |
| `node first-draft.mjs`、`node ui-check.mjs 4317` | `node scripts/browser/first-draft.mjs`、`node scripts/browser/ui-check.mjs 4317` |
| `node release/cli.mjs build` | `node scripts/release/cli.mjs build` |
| `node --test test.mjs`、`node --test planner/today.test.mjs` | `node --test tests/scripts/test.mjs`、`node --test tests/planner/today.test.mjs` |

其他根目录 Node 工具移入 `scripts/`，浏览器检查及对比度工具移入 `scripts/browser/`，发布与演练工具移入 `scripts/release/`。共享运行逻辑和旧课模块分别位于 `shared/runtime/` 和 `shared/lessons/`。保留 `catalog/`、`papers/`、`planner/` 的业务模块。测试按职责集中在 `tests/`，用 `node --test` 自动发现。请勿在根目录新增脚本或在 `src/` 中导入 Node 内置模块。

## 项目指令与专项技能

`AGENTS.md` 是本项目的工程与教学约定入口，`CLAUDE.md` 首行引用同一份正文。另有两个专项技能：`.agents/skills/content-change/SKILL.md` 记录教学内容变更步骤，`.agents/skills/dual-host-check/SKILL.md` 记录双宿主验收步骤；`.claude/skills/` 下是对应的薄入口，只指向正文。改内容或做验收前先读对应技能。

两份入口是受管文件：清单检查和导出前会按 BOM 与换行归一后的固定 SHA-256 摘要核对 `AGENTS.md` 与 `CLAUDE.md`，防止本机同名文件替换项目正文，改动后须同步更新 `scripts/check.mjs` 中的摘要。本机专用指令请放在根目录 `AGENTS.override.md`：只在真实 Git 工作树的根目录、以普通单链接文件存在、且被 Git 忽略并保持未跟踪时，清单检查才接受它，导出清单永远不含它；嵌套放置、链接或已跟踪一律拒绝。忽略规则只在需要它的树上本地启用，不要为此修改 `.gitignore` 或 Git 配置。

## 本机启动

准备 Node.js 24.13.0 或更新版本和 pnpm 10.34.5，在项目根目录运行以下命令。两套 CI 都使用 Node.js 24 系列镜像，在安装依赖前运行 `node scripts/check-node.mjs` 核对版本下限。无需登录或填写密钥。

```sh
pnpm install --frozen-lockfile
npm start
```

打开[今日计划](http://127.0.0.1:4317/)。首次启动会构建 React 页面。服务使用 SQLite 保存学档，文件为 `.local/demo.sqlite`。端口已占用时可设置环境变量 `PORT`。按 Ctrl+C 停止。

右上角可切换两份演示学档。标识保存在浏览器，换端口、换浏览器或清除站点数据后不会自动关联原记录。请用虚构记录测试。重置当前学档会清除学习记录、位置和用时，保留每日预算和科目目标。

### 本地内容版本

在仓库根目录使用未占用的版本标识。构建会将每道题的题面、答案、步骤和考点说明分开写入本机 `.local/releases`，按分片预渲染公式。本机对账索引只保留题位与分值，运行时另从公开真题包读取题面。受控题图单独保存。

```sh
pnpm release:build --id practice-1 --version 1.0
pnpm release:verify --id practice-1
pnpm release:switch --id practice-1
pnpm release:verify
```

有上一个版本时可执行 `pnpm release:rollback` 恢复上一个本地指针。指针用于本机对账，不改变正在运行的服务或远端版本。运行中的两种宿主都加载经构建的同版本内容。不要把整个版本目录设为静态站点。源码和本地版本包含标准答案，学生浏览器只应通过服务端接口获取已开放的内容。

### 离线发布与迁移演练

无需构建或额外依赖，在项目根目录运行：

```sh
node scripts/release/rehearsal.mjs
```

该命令在系统临时目录内创建预览和正式两套完全独立的本地替身环境，使用合成数据分别执行迁移记录、内容发布核对、应用版本与内容清单绑定，并按“先 API 健康版本，再站点首页和站点健康”的顺序检查。每一步失败即停；指针与绑定切换后若冒烟失败，会自动还原原指针和绑定快照。回滚只允许切回本环境已验证过的旧版本，预览环境的验证结论不能借给正式环境。命令结束会清理临时目录，终端输出均以“本地模拟”标识。

也可以用 `node --test tests/release/rehearsal.test.mjs` 单独运行对应测试（包含在 `npm test` 内）。测试覆盖环境隔离、迁移事务回滚、损坏内容拒绝、错误版本、API 故障未触及站点、首页或站点健康失败还原、正常升级与回滚，以及拒绝退回未验证或已损坏内容。

实际范围与限制：这是纯离线的流程替身演练，只复用发布校验与本地指针工具及 `handleRequest` 健康逻辑；不监听端口，不执行子进程或线上命令，不读取真实数据库、密钥或远端配置，也不会上线。站点首页是本地静态 HTML 替身而非完整渲染页面，迁移只针对合成表结构，不能替代真实数据库迁移。宿主路由、本地身份与学档初始化、双宿主真实页面联验、横竖屏视觉检查与全量回归不在此命令范围内，仍需另行验证。

### 使用邀请学档

在本机服务上可选配邀请学档。演示学档始终可用。浏览器不提供注册入口。

1. 在项目根目录运行 `node scripts/invite.mjs 学习者甲`。请使用虚构昵称。
2. 粘贴密码管理器生成的随机邀请码并回车。使用 22 至 128 个大小写字母、数字、短横线或下划线。工具只在 `.local/.dev.vars` 保存昵称、档案标识和邀请码摘要。
3. 重新启动本地服务。点击**登录**，输入昵称和邀请码。使用同一服务的不同浏览器可登录同一学档。Node 与 Worker 各自保存数据。

更换邀请码时运行 `node scripts/invite.mjs 学习者甲 --rotate`，输入新码后重启服务。旧会话失效，已有学习记录保留。

已打开的科目页断网后仍可修改考点标记。待同步标记保存在当前浏览器，重连时自动上传。共用设备上请先确认标记已同步，再点击**退出**。退出会清除本机待传标记，并要求其他标签重新登录。

## 开始学习

从**今日**查看计划，从**科目**选择数学、物理或化学。**做题**打开分科题库，**存档**展示学档、错题和目标。横屏主导航在左侧，竖屏在底部。作答和查看讲解时，点击题目上方的返回链接回到学习入口。

学科页可按领域、教材或卷面浏览全部 387 个考点。打开物理的**电学**，输入“并联电路”查找考点，可叠加**只看薄弱**。选择**清空筛选**即可查看全部 28 点。数学和化学会根据先修情况推荐下一站。

考点详情列出关联题位。三科均直接进入独立作答页，可返回原考点或本卷相应题号。年卷列表只用于选题。数学单题用 `/solve/2026/23?part=2` 定位第二个作答单元，理化单题用 `/item/paper-physics-2024-19?part=p2` 等真实分问标识。**历年卷面**可切换 2024 至 2026 年，九张卷共 183 个题位，保留题号与已有分值，默认显示可放大的原卷图文和配套分问。目录微练习取自 `catalog/paper-practice.json` 的 104 道自编短题。理化年卷作答服务另用 48 道物理和 31 道化学样例补齐其余题位。各入口可见内容和讲解开放条件不同，不能从题位总数推断可直接查看的题目数。

1. 在**今日**中选择 20、40 或 60 分钟，默认 40 分钟。优先完成到期复测。调短预算后，超出的已完成和进行中题目会单列。展开**调整目标与复习**可查看分科时间和今天的调整记录，填写分数或开启一周复习。
2. 打开题目，提交答案。答错后可逐步看讲解、订正，或补练相关考点。返回首页后可选**继续上次学习**，回到原来的分问和讲解步骤。
3. 在**存档**查看学习日、活跃时长、分问表现和待订正的错题。最近 20 条记录之外的错题也能找回。答对后，该问移出待订正列表。

## 分科题库与多问作答

打开**题库**，选择科目、技能和题目。数学 191 题、物理 20 题、化学 20 题，共 231 道原创练习。首次可见 161 题，其中 126 题可直接练习，35 道即时复测仅列出技能和开放条件，做对该技能全部必做常规练习后即可作答。理化每个技能另有一道可选常规练习，计入可直接练习的题数。基础题答错或求助后，订正原题，再从今日页的全部技能中独立尝试新题。即时复测只计本轮完成。另有 70 题按学档分别在隔日巩固和延迟变式到期时开放。

在 `/knowledge/:topic` 可查看三科 387 个考点的概念、目标与先修关系。其中 20 个考点提供原创分步讲解和 35 项专项技能，练习还包含 7 道先修短题。试试 `/knowledge/mt_8b_ch23_002?skill=判断增减性#practice`。

其中 44 题共 90 个必答分问。以**物理 → 计算平均速度 → 巡线车过弯**为例，提交首问后可以继续第二问。可直接切换分问，刷新后保留已提交的作答。前问未完成时，后问可以先作答或看提示，完整答案和讲解在前问答对后开放。全部分问答对才完成整题。学档按分问记录作答与求助，从近期记录可回看对应分问。

用 `/item/phys-motion-basic?part=p2&view=bank` 直达第二问并返回题库。省略 `part` 或传入无效编号时，优先回到这道题上次阅读的分问和已开放的讲解步骤。说明页只供阅读，完成统计只计算带选项或输入框的分问。轻触题图或选项图可以放大，填空时可以展开**符号键盘**。

在已启动的本地服务上运行 `node scripts/browser/player-check.mjs 4317` 验证横竖屏输入、题图、先答限制、断点恢复和缺图提示。使用其他端口时替换 `4317`，截图写入 `.local/player/`。

运行 `node --test tests/browser/ui.test.mjs` 自测界面检查规则。对已启动的本地测试服务运行 `node scripts/browser/ui-check.mjs 4317`（按需替换端口），用 Playwright Chromium 在 1220×814 和 814×1220 分别创建独立演示学档，从今日页进入化学选择题和数学计算题，提交作答并查看讲解。脚本会写入合成练习记录，检查文字对比度至少 4.5:1、触控区域至少 44×44 CSS 像素、角色字号和行内公式布局。仅覆盖这两道普通练习。

### 动手实验

通过**题库 → 动手实验**打开 10 道独立原创练习。试试在 `/item/lab-value` 改变半径并拖动分点，在 `/item/lab-force` 画重力箭头，或在 `/item/lab-wire` 接线。触控和鼠标都能拖动，选中控制点后也能用方向键微调。蓝点辅助观察，只有橙色笔点参与作图判分。作答和讲解按本机学档保存，单独记录，不影响 231 题的跨日掌握进度。符号判分只在一组正有理数上检验等价，不用于根号、绝对值等依赖定义域和分段的证明。

`POST /api/me/items/:id/attempts` 和 `POST /api/me/attempts` 接收 `given`，分问另传 `part_id`，通用入口另传 `item_id`。重试时复用同一个 `requestId`。默认由服务端重算，客户端上报和自评分别传 `grading=client`、`grading=self`，均不能作为独立掌握证据。`GET /api/me/attempts` 返回当前学档最近 100 条作答。

运行 `node scripts/browser/activity-check.mjs 4317` 以横竖屏触控操作逐题复查，截图写入 `.local/activities/`。

## 补练后返回原题

在**考点**切换到**一次函数的图象和性质**，打开**纵轴上的交点**，试填 −2 并提交。选择**做先修短题**检查常数项，完成后点**返回原题**。如果先从别的题进入了这道专项练习，可再返回最初的题。

## 本地 Worker 预览

安装依赖后也可以用本地 Worker 运行同一套页面。它用本地 Durable Object 保存学档，与 SQLite 的数据分开。

```sh
pnpm build
pnpm preview --host 127.0.0.1 --port 4328 --strictPort
```

打开[Worker 预览](http://127.0.0.1:4328/)。题库和判分在服务端。标准讲解始终可用，AI 讲解默认关闭，未连接真实模型。

## 验证

完整开发依赖安装后，在项目根目录依次运行以下命令。

```sh
pnpm lint
pnpm typecheck
pnpm quality:check
pnpm build
pnpm budget:check
```

`lint` 检查 `src`、`scripts`、`planner`、`shared`、`catalog`、`papers` 和 `tests`，跳过自动生成的路由树。Biome 使用推荐规则，检查 React Hook 依赖、键盘操作、按钮类型、图片替代文本和 HTML 注入等，宿主导入限制仅适用于 `src`。`quality:check` 用 TypeScript 解析本地依赖图，分别检查浏览器与 Worker 的边界，并核对脚本和测试位置、完整路由树、页面标题及 PWA 配置。同一路径能匹配多个模块时，请写明文件名和扩展名。

新增页面时复用 Item v2 题件和现有学档接口，由服务端校验学档归属、判分并按解锁状态返回讲解。改路由后可单跑 `pnpm routes:check`。它使用构建依赖中的 TanStack 生成器和 Start 配置，在内存中比对整份 `src/routeTree.gen.ts`（统一换行），不写回路由文件。发现差异时运行 `pnpm build` 并核对生成文件。CI 仍在构建后用 Git 检查差异。

`quality:check` 显式运行 `tests/quality/quality-cases.mjs` 和 `tests/quality/route-boundaries.mjs`。后者检查路由对科目别名、返回来源和分问参数的处理，核对地图重定向和首页是否避免加载其他页面模块。它还验证异步页面只按需加载一次、控件能收到当前分问，以及加载失败时服务端能否渲染提示和重新加载按钮。两组测试依赖开发工具，生产依赖下的 `npm test`（`node --test`）不会自动加载它们。

`budget:check` 读取本次构建的 Worker 配置和 Vite 客户端清单，按文件去重后逐个 gzip 压缩再合计字节。Worker 代码上限为 800,000 字节。默认构建必须包含且只包含一份与已登记清单完全一致的 69,770,383 字节数据，单列其 gzip 大小，其余代码全部计入预算。客户端入口及其静态依赖的 JS 和 CSS 上限为 330,000 字节，计入按需分块后的全部 JS 和 CSS 上限为 350,000 字节，不计字体与图片。离线页、服务工作线程和 PWA 清单合计上限为 5,000 字节。缺少清单、入口或引用的分块时检查失败。

### 品牌与主题单源

修改品牌、主题、应用清单或离线资源后，运行 `node scripts/brand-sync.mjs` 和 `pnpm quality:check`。

`aiExplanation` 仅为配置元数据，修改它不会启用真实模型调用。图标和内联 SVG 使用独立的图稿专色。同步前会核对主题色与白底、浅色文字和卡片的搭配，以及页面背景与正文、辅助文字的搭配，文字对比度须达到 4.5∶1。品牌同步和图标生成都要求 `sw.js` 有唯一有效的独立缓存版本声明，校验失败时不会写入。

产品名、考试年份、主题色和背景色只在 `product.config.json` 维护（`name`、`examYear`、`themeColor`、`backgroundColor`）。页面标题和 theme-color 元信息从配置读入；`public/manifest.webmanifest`、`public/offline.html` 保持独立静态可用，`src/base.css` 的 `--color-brand` 与 `--color-background` 与配置同源。清单、离线页与图标共同决定 `public/sw.js` 的缓存版本（`scripts/generate-pwa-icons.mjs` 的 `computeCacheVersion`），任一变化都要重算，离线缓存才能更新。

`node scripts/brand-sync.mjs` 默认只校验并报出漂移文件，不写任何文件；确认后用 `node scripts/brand-sync.mjs --write` 把配置同步进清单、离线页（标题、theme-color、body 背景、h1 颜色）与品牌变量，并重算缓存版本。同步确定且幂等：内容一致时不产生写入；锚点缺失、名称含控制字符或尖括号、色值非法都会直接失败，不会静默改写。图标图稿、题图、图例与公式等专色不参与同步；全站反复使用的正文、背景、主操作、危险、成功、焦点和学科色已抽为 CSS 语义变量，值保持抽取前渲染不变。

已有两个独立的本机测试服务和 Playwright 配套 Chromium 时，运行 `pnpm browser:check --node-port 4317 --worker-port 4328`。两个参数分别对应已启动的 Node 和 Worker 回环端口，必须不同。请使用隔离的演示学档。命令依次复用 `ui-check.mjs` 在横竖屏下检查作答、字号、对比度和触控目标，任一端失败即退出。命令不启动服务、不下载浏览器，也不打印页面内容。

改动路由、交互、布局、学档或离线行为后，按[双宿主验收步骤](.agents/skills/dual-host-check/SKILL.md)在本地逐项完成浏览器回归。横屏与 Worker 回放可用 `pnpm browser:landscape`，它和 `pnpm first-draft:check` 运行同一脚本，均可追加宿主端口。

### 公开包触屏冒烟

在独占的干净测试树安装冻结依赖和配套浏览器（`pnpm exec playwright-core install chromium`），保持 `SPRINT_EMPTY_EXAMS` 未设置，依次运行 `pnpm build` 和 `pnpm browser:public`。GitHub Actions 在构建及预算检查后执行同一冒烟，不部署。完整回归与合成专项仍在本地执行。

命令复用默认构建，在回环地址依次启动 Node 和 Worker，使用临时 SQLite、Worker 状态与独立触屏浏览器身份。已有学档、课片或凭据时拒绝启动。每端核对 2024 至 2026 年九卷的 183 个真题链接（数学 69、物理 72、化学 42），三科各点开一题，检查原卷裁图解码、第二分问深链、刷新和返回卷面定位。仅这三题进入详情。

自动回归的 JSON 行区分监听、健康检查、子进程和清理。失败保留固定类别、耗时（`elapsedMs`）与可用的进程退出码，不打印异常正文、页面内容或请求参数。重试通过仍保留首败。

### 内置辽宁三科真题

GitHub 仓库在 `papers/originals/` 公开分发 辽宁 2024 至 2026 年数学、物理、化学真题包 `liaoning-2024-2026.json.gz`。包内含 183 份原解析、103 张配图及 228 张原题裁图。保留原作者及来源平台署名，详见[真题附件独立许可说明](CONTENT-LICENSE.md#真题附件独立许可说明)。检出后按上文构建即可使用，无需另装材料。Node 启动时解压，Worker 构建时将清单嵌入服务端模块。浏览器只按题请求已开放内容。附件在仓库中公开，界面解锁规则服务于练习流程。

`index.json` 仅登记真题包的 SHA-256。仓库不提供整卷 PDF，保留九卷的来源摘要用于逐题校验。清单检查与导出核对固定索引和题包摘要，装载时还核对解压后的大小与摘要。不要将未登记材料、真实学档或凭据提交或导出。

调试缺题时，可用 `.local/lessons/manifest.json` 显式覆盖整包，不与内置题混用。已有完整清单也可用 `pnpm exams:import <清单文件> <独立核准的SHA256>` 校验后安装到空挂载目录。自带材料构建仅供本机使用。测试完全无课片的情形时，在 PowerShell 执行 `$env:SPRINT_EMPTY_EXAMS='1'`，再运行 `pnpm build` 并启动两端，空包优先于本机覆盖。测试后停止服务，执行 `Remove-Item Env:SPRINT_EMPTY_EXAMS`，在无覆盖的环境重新构建并重启。

导入、Node 启动及 Worker 装载时均按 `shared/lessons/exam-bindings.json` 核对每道原题。把题位、课片原文摘要、按阅读顺序排列的各张图片摘要用 `|` 连接，对所得 UTF-8 字符串计算 SHA-256。将结果写成八组小写十六进制字符，每组八位，组间用 `-` 连接，必须与该题位的独立登记逐字一致。清单不能自行替换登记。更换课片原文或裁片后须重新核准并更新对应登记。题内分问标识必须非空且唯一。

`private-lessons-stage/1` 仅是为兼容旧清单而保留的数据格式标识，使用内置真题无需私有环境。每条在用课片保留 `id`、`slot`、`raw` 与原始 UTF-8 字节的 `sha256`，可选的 `originalExam` 仅含 `paperSha256` 和 `images`。后者按阅读顺序列出 1 至 12 张 PNG，每项仅含 `src`、`sha256`、`alt`。路径为 `content/assets/exam-{subject}-{year}-{n}/q-{i}.png`，科目用 math、physics、chemistry，题号与题位一致，片段从 1 连续编号。图片的原始字节以 base64 存入同一清单的 `assets[src]`，图注为 1 至 120 字的纯文本。清单内的摘要仍用连续的 64 位小写十六进制字符。原卷图片与 `supplementalFigures` 分开计数。缺少 `originalExam` 的普通课片可继续按原方式挂载。

在题库年卷、学科页历年卷面或相关考点选择题位。标有“真题”的题位先显示原卷，点图放大，选择“去做分问”进入配套练习。配套练习可能拆问或改写。每个真题分问都可以主动查看参考答案或讲解。两种操作都会记为求助，此后答对该问不算独立做对。推导讲解分问可以填草稿后自行对照，不自动判分、不计入掌握，离开该题即清空。仅配套解析的题位会提示缺少原卷。自编样例由单独入口进入，记录与课片隔离。课片原文、原卷片段或图注变更后按新版本记录进度。

### 完整双端回归与合成课片

使用专用空测试工作树，预先按上文准备锁定的依赖和配套 Chromium。以下命令在仓库根目录依次执行，不需要仓外脚本。运行期间独占工作树，关闭其他预览、构建和开发服务。

```sh
pnpm build
pnpm browser:full
pnpm browser:fixtures
```

`browser:full` 自动构建空包用于样例与缺题回归，结束时重新构建公开包。命令自动选取回环端口，依次启动和关闭 Node 与 Worker。每端串行执行 15 组，共 30 组。包括 37 项接口、19 条路由（横竖屏共 76 屏）、PWA 离线与缓存，以及导航、驾驶舱、动手实验、卷面、数学卷、理化卷、播放器、技能、存档、今日页、界面规则和首稿。首稿的横屏交互连接当轮宿主。每轮首稿还会在独立的 Miniflare 实例中加载构建出的 Worker，使用本轮专属临时存储完成全库检查和跨日重启回放，不使用当轮宿主的学档。完整回归会写入虚构学档，自动模式只使用新建的 SQLite、Worker 状态和随机合成邀请摘要，结束时清理。两种自动命令遇到已有学档库、Worker 状态、课片目录、环境配置文件或邀请配置会拒绝启动。请保留已有数据，改用专用干净工作树。

按上文设置 `SPRINT_EMPTY_EXAMS=1` 并已有同一空构建的两个隔离测试服务时，可运行 `pnpm browser:full --node-port 4317 --worker-port 4328`。仅连接指定的不同回环端口，保留服务与其中的合成记录。按本机邀请流程在测试环境启动前准备同一个一次性合成邀请，昵称以“合成”开头。由测试进程在内存中向检查命令注入 `STUDY_TEST_INVITES`，格式为 JSON 数组，首项含 `nickname` 和 `invite_code`。缺失时命令失败。禁止使用真实邀请、写入命令行历史或将环境转储到日志。

完整命令逐行输出 JSON，记录宿主、场景、视口、阶段、轮次与结果。仅保留固定阶段和编号，子进程输出及临时截图不进入报告。默认只跑一轮。需要诊断偶发失败时在 `browser:full` 命令末尾追加 `--retry`，各端首轮结束后只重试失败组一次。首轮任何失败都会保留非零退出码。今日页迟包场景分别记录拦截、响应就绪、释放、处理完成和收尾。

`browser:fixtures` 会自行构建。它临时挂载 8 件合成课片，核对 Worker 内嵌标识、双端重启留存、改版后的进度隔离和旧请求拒绝、切档、画板冲突恢复、延迟题图与键盘操作。卸载后重新构建，核对 Worker 无合成标识及双端课片接口返回 404。空包检查后会尝试重新构建默认公开包。若进程被强制终止或清理失败，保留现场核对，禁止分发中间产物。历史 182/183 件深度验收仍由 `scripts/browser/legacy-lesson-check.mjs` 独立执行。仅合成专项无法验证真题包。只运行针对性单测可用 `node --test tests/browser/full.test.mjs tests/scripts/browser-common.test.mjs tests/lessons/lesson-runtime.test.mjs`。

### 自动测试与长期排程回放

安装 Git 后，运行清单检查、自动测试、类型检查和长期排程回放。

```sh
node scripts/check.mjs
npm test
pnpm typecheck
node scripts/replay.mjs
node scripts/recovery.mjs
```

`node scripts/replay.mjs --full` 用数学和三科两套题库，各选 20 个首日计划不同的合成学档样本，分别模拟全部完成、每天只做前两项、周末缺席和只浏览。每次回放 200 天，作答均设为正确。逾期按题日累计。另用 `node scripts/recovery.mjs` 检查答错、缺题和补题恢复。有限题库可能提前练完，回放不能证明提分。

在 4328 端口启动 Worker 预览后，另开终端运行 `pnpm first-draft:check`。此脚本验收 MagicPad 3 横屏，模拟 1220×814 CSS 像素并核对页面实际宽高与横向溢出。浏览器检查均使用 Playwright 配套的 Chromium。首次运行前请执行 `pnpm exec playwright-core install chromium` 安装锁文件对应的浏览器。测试使用临时浏览器身份，检查本地 Worker 的三档预算、缩短时长、学档切换、目标保存、原题回看、订正、专项、先修、表格、坐标图和静态资源，再用 Miniflare 加载构建出的 Worker。测试在每个模拟学习日重启 Worker，复用同一份本地临时存储，验证第 1 至 4 天的进度、求助与缺题状态。截图写入 `.local/`。将环境变量 `CHECK_BANK` 设为 `1` 再运行浏览器检查，可逐题检查三科题面与分问的横屏布局，回放第 1、2、4 天全库判分与解锁。

运行 `node scripts/browser/navigation-check.mjs 4317` 可验证本机服务的主导航、旧地图跳转、作答、讲解和异常恢复。Worker 预览用 `node scripts/browser/navigation-check.mjs 4328`。两次均检查 1220×814 横屏和 814×1220 竖屏。截图默认保存到 `.local/navigation/`，可用 `NAV_EVIDENCE` 指定不同目录。

运行 `node scripts/browser/cockpit-check.mjs 4317` 或 `node scripts/browser/cockpit-check.mjs 4328` 检查两种尺寸下的三科入口、卷面、章节、领域筛选与逐层返回。截图保存在 `.local/cockpit/`，也可设置 `COCKPIT_EVIDENCE`。

运行 `node scripts/export-local.mjs candidate` 可按清单在 `.local/candidate` 新建本地源码副本。已有目录不会覆盖。副本不含 Git 历史、构建产物、依赖和学档，受管指令摘要核对通过后才允许导出。

这是本地候选版。三科共 35 项技能支持隔日巩固和延迟变式。未连接线上学档，未收录缺少许可声明的真题。参见[学习规则与数据约定](SPEC.md)和[使用范围](NOTICE.md)。
