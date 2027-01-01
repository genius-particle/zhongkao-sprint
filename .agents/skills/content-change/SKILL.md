---
name: content-change
description: 中考冲刺 2027 教学内容变更——新增或修改题件、考点目录与挂载时的步骤、检查命令与来源边界
---

# 教学内容变更

## 适用

新增或修改 `bank/`、`drills/`、`content-v2/` 题件，调整 `catalog/` 目录数据、挂载或撤题。动手前先读根目录 `AGENTS.md` 的六项安全基线与敏感边界。

## 新增一组原创练习

1. 在 `bank/` 参考同技能的 `basic` 与 `retest` 现有文件编写两道不同的新题。每题保留 `v: 2` 与学科 `subject`，`id` 唯一且文件名为题号加 `.json`。
2. `source` 字段如实记录来源、作者、取材依据和许可说明。自创练习标为原创，引用或改编的材料逐项记录出处与许可，仅收录已核实可用的材料。
3. 在 `knowledge_points` 记录考点。两题的 `practice.topic` 与 `practice.skill` 分别相同，新组用新的考点与技能组合。常规题 `practice.purpose` 为 `practice` 且难度为 `basic`，复测题为 `retest`。额外保留题的 `practice.retest_stage` 填 `next` 或 `transfer`，即时题不设阶段。
4. 在 `stem.text` 写题面，按同题型样例填写 `model.answer` 与 `model.steps`。沿用页面支持的选择题或数值题格式，用浏览器核对公式显示。
5. 把新文件路径加入 `scripts/check.mjs` 的 `files` 清单，在 `tests/scripts/test.mjs` 补充正确、错误与复测案例。

## 修改与撤下

- `catalog/mounts.json` 的 `items` 指向本地资源，`references` 仅记录参考标识且不授予访问权，两者可以重叠。
- `catalog/manifest.json` 的 `published` 决定上架范围，`replacements` 记录新旧题号对。撤题时同步检查所属技能的复测题是否完整，未挂载的上架题在 `unmounted` 记录题号和原因。
- 目录数据改动后运行 `node scripts/generate.mjs` 离线核对课程关联与练习覆盖。

## 检查

```sh
node scripts/quality.mjs   # 逐题检查，文件名须与题号一致，错误标出字段
node scripts/check.mjs
npm test
```

机器检查通过后仍需盲解与横竖屏操作检查。质量报告区分 `CC-BY-SA-4.0`、仅供本地验证和许可待核。后两类只作诊断，不能通过清单检查或导出。新题须逐件核对来源和权利依据后再填写 `source.license` 并更新 `CONTENT-LICENSE.md`，不得从默认值、原创标记或所在目录推断许可。

新增项目自有内容与图稿统一沿用 CC BY-SA 4.0，无需逐次征询。逐件核对作者、来源、取材依据和权利依据，保留原署名与许可声明。外来材料须另核授权，来源或权利不明时不收录。目录编排、挂载、参考映射和图稿也要同步更新[逐路径登记](../../../CONTENT-LICENSE.md#逐路径登记)。

## 边界

- 不收录缺少许可声明的真题，`source` 原创标记不能替代许可条款。
- 未开放的复测与未解锁内容不得进入学生浏览器可获取的响应，未开放题由服务端按 404 处理，目录也不随发原始题面和答案。同一技能的常规练习全部答对后开放即时复测，跨日复测按学档到期开放，答案与讲解只经服务端按开放条件下发。
- 数值题期望值须与判分器计算结果一致，选择题须能选中标答。
- 不提交真实学生记录、凭据或整卷 PDF。`papers/originals/` 真题包内的 183 份原解析、103 张配图和 228 张裁图经授权在 GitHub 公开分发。保留原署名和来源平台，遵循独立许可说明，逐件核对附件索引与题位绑定。
