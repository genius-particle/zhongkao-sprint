---
name: dual-host-check
description: 中考冲刺 2027 双宿主验收——Node 服务与本地 Worker 预览的同版本内容、横竖屏与离线检查步骤
---

# 双宿主验收

## 启动两种宿主

1. 首次执行 `pnpm install --frozen-lockfile`，然后 `pnpm build`。两种宿主共用这次构建产物，验收中途不再重建。
2. Node 宿主用 `node scripts/server.mjs` 启动，默认监听 4317 端口，学档存 SQLite，端口占用时设 `PORT`。
3. Worker 宿主用 `pnpm preview --host 127.0.0.1 --port 4328 --strictPort` 启动，学档存本地 Durable Object。

## 内容版本与重启

默认包含九卷的逐题裁图与 183 份原解析。Node 宿主在启动时读取题件，Worker 宿主在 `pnpm build` 时内嵌题件。题件或内容版本变化后，用同一份源码重新 `pnpm build`，再重启两种宿主继续验收，两宿主装载的都是同一源码快照。

需要本机对账时按 README 的本地内容版本节执行完整命令，即 `pnpm release:build --id practice-1 --version 1.0`、`pnpm release:verify --id practice-1`、`pnpm release:switch --id practice-1` 和末尾不带参数的 `pnpm release:verify`。切出的指针只用于对账，不改变正在运行的宿主，浏览器验收不以此为前提。

## 浏览器验收

首次运行前执行 `pnpm exec playwright-core install chromium`。全部使用虚构记录，截图写入 `.local` 下对应目录。完整回归和合成专项仅在本地执行。

GitHub CI 在默认公开包构建后运行 `pnpm browser:public`，不部署。本地复现用干净测试树，先执行 `pnpm build`，无需手动启动宿主。命令自动隔离学档，双端各检查九卷 183 个链接，数学、物理、化学各触屏进入一题，核对原题图、分问深链、刷新与返回。

两个宿主都启动后运行 `pnpm browser:check --node-port 4317 --worker-port 4328`，两个端口必须不同。命令复用 `scripts/browser/ui-check.mjs` 在横竖屏下检查作答、字号、对比度和触控目标，任一端失败即退出。命令不启动服务，也不下载浏览器。

### 完整回归

改导航、作答、学档、PWA、跨日逻辑或宿主装配时，在独占的空测试工作树运行 `pnpm build` 和 `pnpm browser:full`。命令自动构建空包，结束时重新构建默认公开包。手动指定端口时须先设 `SPRINT_EMPTY_EXAMS=1` 构建和启动两端。自动模式分配回环端口并串行验收两端，每端 15 组。依次检查 37 项接口、19 条横竖屏路由、PWA、导航、驾驶舱、动手实验、卷面、数学卷、理化卷、播放器、技能、存档、今日页、界面规则、首稿全库和跨日回放。19 条路由含缺页，共 76 屏。

已有测试宿主可用 `pnpm browser:full --node-port 4317 --worker-port 4328`。按 README 事先配置同一合成邀请并仅向检查进程传入一次性测试邀请数组。仅可连接专用的隔离测试服务，运行后保留其中的合成记录。未提供邀请时无法完成登录、退出和图片读取检查，命令失败。

按 JSON 行核对两端首跑结果。每行含宿主、场景、视口、阶段、轮次和状态。临时截图只供脚本内部使用，收尾时删除。默认不重试，必要时在完整命令末尾加 `--retry`，每端只重试失败组一次。首轮失败始终返回非零。今日页检查应区分未拦截、上游未返回和页面未处理完毕，不要用重试隐去失败。

### 合成课片专项

改课片装配、版本、切档、画板或键盘交互时，关闭两端服务，独立运行 `pnpm browser:fixtures`。自动模式均要求学档库、Worker 状态、课片挂载和本机凭据不存在，遇到已有内容即停止，禁止清空用户数据来满足条件。

专项用 8 件合成材料与两张生成图，先构建、双端操作、重启复查，再换版构建检查旧进度隔离。结束时卸载并恢复空构建，检查 Worker 产物无合成标识，两个宿主均返回课片 404，再重新构建默认公开包。还原失败时不得分发产物。此专项与历史 182/183 件深度验收分开，保留 `scripts/browser/legacy-lesson-check.mjs` 原入口。仅执行合成专项时报告“真实清单未验”。

| 检查 | 命令 | 覆盖 |
| --- | --- | --- |
| 主导航与作答 | `node scripts/browser/navigation-check.mjs 4317`（Worker 宿主换 4328） | 横竖屏、旧地图跳转、异常恢复 |
| 驾驶舱与卷面 | `node scripts/browser/cockpit-check.mjs 4317`（Worker 宿主换 4328） | 三科入口、卷面、筛选与逐层返回 |
| 播放器 | `node scripts/browser/player-check.mjs 4317` | 横竖屏输入、题图、断点恢复 |
| 界面规则 | `node scripts/browser/ui-check.mjs 4317` | 对比度、触控区域、公式布局 |
| 动手实验 | `node scripts/browser/activity-check.mjs 4317` | 逐题横竖屏触控 |
| 今日与存档 | `node scripts/browser/today-check.mjs 4317`、`node scripts/browser/archive-check.mjs 4317` | 今日计划与学档复盘 |
| 考点与技能 | `node scripts/browser/exam-check.mjs 4317`、`node scripts/browser/skill-check.mjs 4317` | 考点与技能练习 |
| 分科卷面 | `node scripts/browser/math-paper-check.mjs 4317`、`node scripts/browser/science-paper-check.mjs 4317` | 数学、物理、化学 |
| 横屏验收 | `pnpm browser:landscape`（兼容 `pnpm first-draft:check`） | 默认连接 4328 端口，可接端口参数，不限定 Worker |

改动路由、交互、布局、学档或离线行为后，执行上面的完整回归。按表单独复现时分别传入两个宿主的端口，记录宿主、场景和结果。首稿横屏交互连接所选宿主，全库检查与跨日重启回放则在独立的 Miniflare 实例中运行构建出的 Worker，使用本轮专属临时存储。完整回归自动启用全库检查，单独运行横屏专项时需将 `CHECK_BANK` 设为 `1` 才会检查全库。双宿主界面检查只覆盖表中的界面规则。改品牌、主题或离线资源后，先用 `node scripts/brand-sync.mjs` 只读核对，再构建验收。

## 离线与排程

- 离线发布演练无需构建，运行 `node scripts/release/rehearsal.mjs`。这是纯离线替身，每步失败即停。
- 长期排程回放运行 `node scripts/replay.mjs`，答错、缺题与补题恢复运行 `node scripts/recovery.mjs`。

## 边界

- 两宿主数据分开，Node 用 SQLite，Worker 用 Durable Object，验收时分别建立演示学档。
- 不部署，不连真实模型，不调用付费 AI，浏览器检查只用本地回环地址。
- 换浏览器或清站点数据后演示标识不自动关联原记录，验收断言不能依赖旧标识。
