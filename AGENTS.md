# AGENTS.md — 中考冲刺 2027 工程与教学约定

本项目是 2027 届初三学生备考数学、物理、化学中考的本地学习应用（候选版，未发布）。任何代理或贡献者在本仓改动前先通读本文件。改教学内容前必须先读 `.agents/skills/content-change/SKILL.md`，做双宿主验收前必须先读 `.agents/skills/dual-host-check/SKILL.md`。

## 对象与真实学习流程

服务对象是初三学生。真实主线是每天按 20、40 或 60 分钟预算安排三科练习，优先完成到期复测，再排新学、订正和可选的一周复习。学生从今日计划、题库或考点进入作答，答错后回到分问订正。隔日巩固和延迟变式检验能否独立解决新题，最后在存档复盘学习日、时长和错题。掌握按考点与技能跨日判定，逾期从实际通过日算下一次间隔。

## 用户承诺与非目标

候选版默认本机运行。两种宿主分别用 SQLite 和 Durable Object 保存学档。演示学档免登录，浏览器标识只区分学档不验证身份。邀请学档可选，浏览器不提供注册入口，服务端会话有效期三十天，退出或更换邀请码后失效。私有站点另用 Access 限制访问。AI 讲解默认关闭，未连接真实模型。

非目标是不做云端同步、公网账号体系、社交排行和商业模块，不按考试日期倒排，不承诺提分。合成回放只验证排程与恢复。

## 内容来源

默认内容包括自创题库与辽宁三科真题。`bank/`、`drills/`、`content-v2/` 存放 Item v2 题件，`source` 记录来源、作者、取材依据和许可。GitHub 公开分发 `papers/originals/` 登记的真题包，含 183 份原解析、103 张配图及 228 张原题裁图。保留原作者与来源平台署名，按 CONTENT-LICENSE.md 独立说明处理，不扩大第三方授权。自编样例单独进入。Node 启动与 Worker 构建默认加载公开包，本机可用 `.local/lessons/manifest.json` 整包覆盖，设 SPRINT_EMPTY_EXAMS=1 可调试空包。

私有题文、题图和学习历史不进入发布包与导出副本。在暂存私有材料的目录构建出的 Worker 产物可能含相关内容，不得用于分发，须在未暂存目录重建。内容来源、版本与学档进度各自隔离，版本切换不做按题位的进度迁移。

## 目录职责

`src/` 是 React 页面与路由。`shared/` 是双宿主共享运行逻辑与旧课模块。`planner/` 是计划与学档算法。`papers/` 是年卷数据。`scripts/` 收录全部脚本与浏览器验收工具。`tests/` 集中测试，由 node --test 自动发现。不要在根目录新增脚本，不要在 `src/` 导入 Node 内置模块。

## 双宿主与学档

两种宿主加载经 `pnpm build` 构建的同一版本内容。Node 宿主在启动时读取题件，Worker 宿主在构建时内嵌题件。本机 Node 服务用 `node scripts/server.mjs` 启动，默认 4317 端口，学档存 SQLite。Worker 预览用 `pnpm preview --host 127.0.0.1 --port 4328 --strictPort`，学档存 Durable Object。两边数据分开，宿主差异只允许出现在装配层。学档由服务端保存与判分，邀请学档凭据写在 `.local/.dev.vars`。

## 离线

Service Worker 只缓存公共静态资源与今日页的壳。已打开的科目页断网后仍可修改考点标记，标记保存在浏览器待同步，重连自动上传，退出会清空待传标记。查进度、读新题、提交判分和退出都需联网。

## 数据升级

学档升级与回滚沿用现有测试覆盖。如引入编号迁移，只追加新编号，不改写历史。`pnpm release:build` 与 `pnpm release:verify` 构建并核对本机内容版本，`pnpm release:switch` 只切换本机对账指针，不改变正在运行的服务。回滚只允许切回本环境已验证过的旧版本。

## 敏感边界

标准答案与讲解在源码和本地版本目录中，学生浏览器只应通过服务端接口获取已开放内容，不得把版本目录整体静态托管。`.local` 存放学档、凭据与发布产物，不入库不分发。不提交真实学档、整卷 PDF、浏览器截图或部署配置，演示与测试一律用虚构记录。

## 六项安全基线

1. 凭据保护要求不在代码、日志或客户端包写入密钥与凭据，不提交 `.local/.dev.vars`、.env* 或任何密钥文件。
2. 预览和 CI 不部署，预览只用锁文件内的本地工具。仅经明确授权按 `DEPLOYMENT.md` 本机发布到 Access 保护的 Cloudflare Free 私有实例。不开通计费云资源，不调用产品模型或付费 AI。
3. 迁移只追加，不改写已发布的数据迁移，新变更以新编号追加，保留升级与回滚测试。
4. 学档隔离要求鉴权与归属校验在服务端完成，私有响应不缓存。演示标识只区分学档不验证身份，换档、退出清空客户端私有缓存。
5. 作答幂等要求重试复用同一 `requestId`。默认服务端重算判分，客户端上报与自评不作为独立掌握证据。
6. 无支付模块，不新增支付、退款或商业功能。涉及权益变更的需求先停下确认。

## 验证命令

使用 Node.js 24.13.0 及以上、pnpm 10.34.5。

```sh
node scripts/check.mjs
pnpm lint
pnpm typecheck
pnpm quality:check
npm test
pnpm build
pnpm budget:check
```

`pnpm lint` 检查 src、scripts、planner、shared、catalog、papers、tests，跳过生成树。`pnpm quality:check` 检查依赖边界、脚本位置、路由、品牌与 PWA，另跑 `tests/quality/` 两组开发测试（`npm test` 不含）。`pnpm routes:check` 只读比对完整路由树。构建后再查 gzip 预算。

新增页面复用 Item v2 和学档接口，服务端校验归属、判分和解锁。改品牌、主题或离线资源后跑 `node scripts/brand-sync.mjs`。改路由、交互、布局、学档或离线行为后按双宿主技能做本地完整浏览器回归。GitHub CI 仅跑公开包触屏冒烟 `pnpm browser:public`（三科九卷 183 链接）。`pnpm browser:check --node-port 4317 --worker-port 4328` 仅查界面，横屏专项用 `pnpm browser:landscape`（兼容 `pnpm first-draft:check`）。

离线发布演练用 `node scripts/release/rehearsal.mjs`，长期排程回放用 `node scripts/replay.mjs`。

新文件必须同步登记进 `scripts/check.mjs` 的 `files` 清单，否则清单检查与导出都会拒绝。浏览器与双宿主验收步骤必须按 `.agents/skills/dual-host-check/SKILL.md` 与 README 执行。

## 受管指令文件

`AGENTS.md` 与 `CLAUDE.md` 是受版本管理的入口，清单检查和导出前按 BOM 与换行归一后的固定摘要核对，防止本机同名文件替换项目正文，改动后须同步更新 `scripts/check.mjs` 里的摘要。本机专用指令放根目录 AGENTS.override.md。它仅在真实 Git 工作树的根目录、普通单链接文件、被 Git 忽略且未跟踪时被清单检查接受，导出清单永远不含它，嵌套、链接或已跟踪一律拒绝。不要为此修改 `.gitignore` 或 Git 配置，忽略规则只在需要的树上本地启用。
