# 学科目录

在项目根目录运行 `node scripts/generate.mjs`，可离线检查课程关联和练习覆盖。加上 `--json` 可将派生数据写到标准输出。两个宿主启动时使用同一生成器，无需保留生成文件。运行 `node --test tests/catalog/catalog.test.mjs` 可验证空题库、关系、替代和访问边界。

## 检查练习

在项目根目录执行 `node scripts/quality.mjs bank/phys-motion-basic.json` 检查一件 Item v2。可传多个 JSON 文件，省略路径时遍历 `bank`、`drills` 和 `content-v2`。文件名须与题号一致。错误会标出字段，命令退出码为 1。`node scripts/check.mjs` 和本地导出也执行逐题检查。

标题写主题，把出处放在 `source`，由题面页脚展示。将题型和难度写入答案与练习字段。旧标题的用途尾注和选项中的纯文本公式会提示人工复核。五段式读题段有邀请句检查，普通练习直接提问。图注和步骤要描述学科内容。数值题由判分器计算表达式，另存的期望值须与计算结果一致。选择题须能选中标答，文本题逐一试判可接受答案。

运行 `node --test tests/catalog/quality.test.mjs` 可复查错误样例。机器检查无法证明题意唯一、图形准确或教学推理正确。新增题需另做盲解和横竖屏操作检查。质量报告区分 `CC-BY-SA-4.0`、仅供本地验证和许可待核。后两类只作诊断，不能通过清单检查或导出。新题须逐件核对来源和权利依据后再填写 `source.license` 并更新 `CONTENT-LICENSE.md`，不得从默认值、原创标记或所在目录推断许可。

## 数据来源与更新

[CC BY-SA 4.0 开放清单](../CONTENT-LICENSE.md)包括下述 183 个题位的自编样例及配套原创解析、自制配图，以及 `lessons.json` 的 20 讲（步骤与提示）和 `concepts.json` 的 387 条考点说明（概念与目标）中的项目原创教学表达。默认署名为 Zhongkao Sprint contributors，请保留原署名。

目录索引、卷面索引、挂载与参考映射中的原创选择与编排，项目自有的资讯标题表达，以及绿色上升箭头和四个导航图标的自有图稿也按 CC BY-SA 4.0 开放，见[逐路径登记](../CONTENT-LICENSE.md#逐路径登记)。原题裁图经独立授权随仓库公开分发，私有材料、第三方材料与标识、商标权均不在授权范围内。

- `subjects.json` 记录三科分册、领域和卷面块。数学的多个领域可共享同一块分值，合计只用卷面块。
- `topics.json` 记录项目整理的考点索引，保留学科、分册、章节、领域及关系等事实字段。用 ID 区分同名点。`pre` 和 `unlocks` 分别记录先修和后续，`auxiliary` 仅用于错因诊断。练习解析和学习记录单独维护。
- `mounts.json` 是考点挂载表。`items` 指向本地资源。`references` 仅记录参考课程标识，供离线核对。两者可以重叠。参考标识不授予访问权。
- `manifest.json` 的 `published` 决定本地上架范围。`replacements` 每项为旧、新 ID 对。未挂载的上架题需在 `unmounted` 中记录 `id` 和 `reason`。撤下题目时同步检查所属技能的复测题是否完整。
- `contents.json` 记录年卷题位和资源对应关系。分值为空表示未单列。题图按题目自身的图标识建立索引。年卷切片在 `slices.json` 按 `slot` 和 `asset` 单独登记。原题裁图与配套解析由 `papers/originals/` 单独提供，目录不下发答案。只有上架可见的资源会生成对应的题目和试卷路径。
- `news.json` 收录 3 个标题，前两条为项目自拟的复习指南，第三条为项目整理的讨论标题。标题不代表正文授权。日期为整理日。项目对事实本身、资料名称及上游内容不主张独占权。
- `exam-tags.json` 保存各科题位命中的章节关键词、题图展开标记和参考资料索引。按学科与章节关联考点。概率根据 `mounts.json` 中的参考课件与题位匹配。题位出现次数与可用自测材料分别核对。
- `paper-practice.json` 按“学科/年份/题号”收录本项目自编的短题、示意图与讲解，供本地练习。该文件含数学 69、物理 24、化学 11 道，共 104 道。`papers/science.mjs` 在理化自编样例入口优先使用这里的短题，其余题位从 `papers/physics-samples.json` 和 `papers/chemistry-samples.json` 分别补入 48 和 31 道样例。三份数据共对应九卷 183 个不同题位。目录微练习接口不读取这两份补充样例，题位覆盖数不等于各入口可见题数。自编内容不代表原题难度和完整问法，也不改变年卷题位的分值或挂载关系。

## 查询目录

`GET /api/me/subjects/:id/map` 读取静态目录。本地演示请求携带 `X-Study`，此标识只区分演示学档。学科取 `math`、`physics`、`chemistry`，兼容 `phys`、`chem`。

`map_data.t` 按考点 ID 索引，`v` 按分册和章节组织，`domains` 和 `blocks` 分别按领域和卷面块组织。`d` 中的 `a` 为先修点，`b` 为目标点，`s` 标记必要或辅助。仅诊断用的边单列在 `auxiliary`。各点的 `courseCount` 表示参考课程数，`courses` 仅列当前可用的普通题及先修检查。复测按学习进度单独开放。`knowledge_page_ids` 表示可生成知识页的考点，页面路由由应用维护。

## 考点标记

`GET /api/me/state` 返回当前学档的标记 `states`、有效手动选择 `manual`、最近 50 条变化 `events` 和服务器时间 `server_time`。旧地址 `/api/state` 支持同样的读写和身份校验。

用 `POST /api/me/state` 提交 JSON。字段 `pid` 是考点 ID，`st` 可取 `learning`、`lit`、`weak` 或 `none`。再次点选当前手动标记时，客户端提交 `none` 撤销。默认来源 `source` 为 `manual`。自测答对时提交 `source: "auto"` 和 `st: "lit"`，已有手动选择时保留该选择。状态相同且仅来源变化时，服务返回 `changed: false`，不重复记事件。两种来源都不增加独立掌握次数。

本机演示沿用 `X-Study` 和写入时的 `X-Study-Revision`。可选的 `account` 仅核对预期身份，不一致时返回 409。

用 `node scripts/browser/cockpit-check.mjs 4317` 验证标记、筛选、逐层返回和滚动恢复。欧姆定律、一次函数图象和质量守恒定律提供独立的原创同类题自测。

年卷自测按 `mounts.json` 的参考课件和 `contents.json` 的题位资源匹配，先选最近年份，同年取最小题号。183 个考点存在这种关联。仅当自编微练习的内容确实考查该点，且有题干和答案，才在 `exam-tags.json` 的 `selfTests` 中登记考点和题位。当前覆盖数学 28 点、物理 9 点、化学 3 点。其余考点不显示年卷自测。章节关键词命中只用于考情统计。
