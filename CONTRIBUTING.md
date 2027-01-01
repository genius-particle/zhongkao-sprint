# 参与贡献

先读 [工程与教学约定](AGENTS.md)，按 [快速入门](README.md#社区快速入门) 启动演示学档。提交时说明问题、改动范围和验证结果。只用虚构记录，排除本机配置、学档、截图、整卷 PDF和构建产物。公开真题附件保留来源平台与原署名，范围见 [内容许可](CONTENT-LICENSE.md)。

- 自有代码、脚本和工程文档按 [MIT](LICENSE) 贡献。保留第三方声明。
- 贡献教学内容、目录编排或图稿前，先读[内容变更步骤](.agents/skills/content-change/SKILL.md)和[教学内容与图稿许可](CONTENT-LICENSE.md)。新增项目自有内容与图稿统一沿用 CC BY-SA 4.0，无需逐次征询。逐件核对作者、来源、取材依据和权利依据，保留原署名与许可声明。外来材料须另核授权，来源或权利不明时不收录。确认有权按此许可分享后再登记，不得套用默认值。许可不明的材料请只描述需求。
- 新文件同步登记到 `scripts/check.mjs`。运行 `node scripts/check.mjs`、`pnpm lint`、`pnpm typecheck`、`pnpm quality:check`、`npm test`、`pnpm build` 和 `pnpm budget:check`。教学改动另做盲解，交互等改动按 [双宿主验收步骤](.agents/skills/dual-host-check/SKILL.md) 检查。

安全问题请按 [私下报告说明](SECURITY.md) 处理。
