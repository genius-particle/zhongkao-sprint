# 共用播放器与个人拍照题离线校对（#22）

本文描述播放器接口与个人拍照题的落地形态。共用界面契约在 [player-ref.mjs](shared/runtime/player-ref.mjs)，个人拍照题全流程在 [PersonalQuestions](src/personal/PersonalQuestions.tsx)（`/personal` 独立宽页）：拍照或选图、对照可放大原图手工校对、确认后存入本机 IndexedDB，仅图文复习，没有提交、讲解、计分或排程动作。逻辑核心在 [personal-core.mjs](shared/runtime/personal-core.mjs)，持久层在 [store.ts](src/personal/store.ts)。

## 现有实现如何接入

下表的路径均以 `/api` 为前缀。读题和取解答用 GET，提交、求助和定位用 POST，具体字段由各入口保留。

| 来源与展示 | 作答和判分 | 讲解与恢复 |
| --- | --- | --- |
| 原创 Item v2。任一已开放的 `/me/items/:id` 由 [StudyPage](src/StudyPage.tsx) 展示。单题省略 `partId`，多问沿用分问 id。[player.mjs](shared/runtime/player.mjs) 的 `publicInput` 提取选项、文本输入和占位符，`panelsFor` 插入只读说明，`requiredPart` 识别必答问。 | `/grade` 传 `{id, partId?, given, requestId}`。[practice.submit](shared/runtime/practice.mjs) 检查可见性和必答问，[evaluateAnswer](shared/runtime/attempts.mjs) 调 [gradeItemAnswer](shared/grade.mjs)。保留 choice、text、value、symbolic、extremum、draw 的既有处理，包括练习精确分数限制。无法解析不记有效作答。 | 页面用 `/me/items/:id/events` 传 `kind, part_id` 请求答案或提示，用 `/explain` 传题号、分问、mode 和 attemptId 请求讲解。另保留 `/help`。后问解答受前面必答问限制，专项和分步求助需先答。`/position` 保存位置，`/me/items/:id/progress` 结合 `resumeFor`、`itemProgress` 恢复。 |
| 真题分问。年卷用 `legacyLesson` 徽标关联课片，[LegacyLessonView](src/LegacyLessonView.tsx) 读取 `/me/lessons/item/:lessonId` 交给 [LessonPlayer](src/lessons/LessonPlayer.tsx)。[legacy-question](shared/lessons/legacy-question.mjs) 按 `partKey` 对应的单元组织题图、步骤及输入。 | 同路径加 `/submit` 传 `{partKey, given}`。[lesson-runtime](shared/lessons/lesson-runtime.mjs) 调用 [legacy-grade](shared/lessons/legacy-grade.mjs)。保留 choice、text、value、draw 及 wiring 的专门规则。manual-review 有效作答记 pending，explain-only 不可提交，两者都不列为必答。 | `/help` 按问请求 step、all 或 answer，依步骤和参考答案可用性开放。`/frame?part=…&step=…` 只取已开放帧，`/preview` 预览不写进度，`/position` 保存分问与步骤。按课片版本和学档恢复。 |
| 自编样例预览。[openBuiltInSample](src/LegacyLessonView.tsx) 单独读 `/me/papers/:subject/:year/:number`。[handlePaperSample](shared/runtime/http-papers.mjs) 可返回题面、展示标记、求解入口或仅课片徽标。 | 预览不提交。无样例时提示缺失。年卷经 [useSampleView](src/PaperPractice.tsx) 切换到下面的作答页，使用样例自己的记录。 | 预览页只展示题面。接口的 `/solution` 由服务端决定是否返回 answer、explain，无答案时不可取，受限数学样例未解锁时返回 403。 |
| 数学自编样例。[MathPaper](src/MathPaper.tsx) 读 `/me/solve/:year/:number`，按 display、choice、fill、solve 分流。 | [papers/math.mjs](papers/math.mjs) 的 `/answer`、`/fill` 分别按选择和填空规则判分，传 given、requestId。多选漏选保留 missing，允许补选。解答题 `/self` 传 `{part, ok}` 自评，display 只读。 | 客观题有有效结果且非 missing 才能取 `/solution`。解答题先取 `/solution/:part` 看该问参考，按问自评后详情带回讲解。重读题位恢复历史。 |
| 理化自编样例。[SciencePaper](src/SciencePaper.tsx) 读 `/me/solve/:subject/:year/:number`，保留分问 id 和原有模式。 | [papers/science.mjs](papers/science.mjs) 同路径接收 `{partId, given}` 客观比对，或 `{partId, mark}` 自评 right/wrong。 | 客观题作答后给该问参考，自评题先展开参考再标记。完整作答才给整题 explain。返回的题位详情恢复每问状态。 |

## 已落地的共用契约

[player-ref.mjs](shared/runtime/player-ref.mjs) 提供统一 Ref 与来源适配：`parseQuestionRef` 把 `/item/$id` 形态的标识解析为 item、lesson、sample 或 personal 引用；`refSourceLabel` 给出按来源与预览/作答入口区分的标签；`stageLine` 按来源能力过滤真实可用的动作，区分可作答、仅预览与回看，并提示提交判分、对照自评、可求助或仅本机保存。个人题分问沿用 [player.mjs](shared/runtime/player.mjs) 的 `panelsFor` 生成只读说明面板（非必答、无提交）。

[PlayerStage](src/player/PlayerStage.tsx) 是四类来源共用、实际渲染的可见容器：原创题经 StudyPage、真题分问经 LessonPlayer、数学/理化样例作答页经 MathPaper/SciencePaper、个人图文页经 PersonalQuestions 包裹真实答题或查阅区域；独立课片的样例预览也以预览形态复用。舞台只提供来源/形态提示与 1×–1.12× 阅读调节（本机记忆），不复制提交、自评、求助或进度控件，不改各页面原有标题、判分和直达路由。

四类来源的作答、判分、帮助、解锁与进度仍由各自现有页面和接口承担，本契约不改任何判分器：原创题继续走 StudyPage 与 `/grade`，真题分问继续走 LessonPlayer 与课片接口，数学样例走 MathPaper 的 `/answer`、`/fill`、`/self`，理化样例走 SciencePaper 的客观比对与自评。个人题是唯一新增来源，其打开、列表、删除和清档全部在本机完成。

## 个人拍照题的本机实现

- 入口：题库页「个人拍照题（本机保存）」链接，以及离线页和规范壳预取的 `/personal`。独立宽页复用全站语义色、触控尺寸与键盘行为，横竖屏可用。
- 归属：`resolvePersonalOwner` 与 `resolvePersonalProfile` 按现有学档标识划分——`out` 已退出时明确锁定、绝不回落到演示学档；演示学档沿用 `identity()` 的本机键，不联网即可离线重开；邀请学档只凭本机标识不拿可读 key，打开前必须经 `/api/me` 核实身份，离线或核实失败只显示待核实提示，不读取也不显示本机旧内容。
- 校对：选图或拍照后进入草稿；修改文字或换图一律撤销已确认标记，空白题面不能确认或保存；保存后草稿清空。查看与列表可重开、删除；「清空本档」只清当前学档，失败在页内明确提示；学档重置也会清本档个人题（见 StudyPage 的 reset 衔接），清理失败会明确提示而不会静默成功。
- 存储：元数据与原图分存于 IndexedDB（`zhongkao-personal`）。共享设备提示明确演示学档不验证身份；页面展示本机存储用量，配额不足、解码失败或原图缺失都给出可恢复提示；换图、换档、退出会撤销草稿并释放图像对象。放弃草稿或删除失败重建会话时保留已保存记录。
- 隔离：换档、退出、跨页清档、旧回包与同名新档由会话令牌、核心会话和请求序号隔离；清档事务成功前不改内存记录，删档、清空只影响本档。跨页切换学档或清档通过本机变更标记通知已打开的个人题页重进并撤销旧草稿。
- 边界：个人图文不进入题库、日志、公共缓存、服务端、导出或公开包，重连不上传；演示学档页面不发起任何 `/api` 请求，邀请学档仅发身份核实请求且不携带个人图文。未接入识别服务、外部模型或付费依赖。

## 验证

| 验证 | 命令 | 覆盖 |
| --- | --- | --- |
| 契约 | `node --test tests/runtime/player-ref.test.mjs` | Ref 解析、来源标签、预览/作答/回看与来源动作权限、个人题面板只读 |
| 核心 | `node --test tests/runtime/personal-core.test.mjs` | 校对确认门、换图撤销确认、学档隔离、清档与删档保留别档、out 不回落与邀请档核实/换档作废 |
| 设计原型 | `node --test tests/runtime/personal-photo.test.mjs` | 内存原型的原始场景，作为设计基线保留 |
| PWA 预缓存 | `node --test tests/browser/pwa.test.mjs`（或 SW 用例） | 个人题页壳声明的哈希脚本/样式随安装整组预缓存、离线新导航可取，敏感资源不缓存 |
| 浏览器专项 | 构建并启动宿主后运行 `node scripts/browser/personal-check.mjs 4317` | 合成图校对、断网证明与重开、跨页换档/退出锁定/邀请核实、删题清档、重置衔接、四类题实际入口与共享舞台 |

浏览器专项使用合成 PNG（页面内 canvas 生成），不使用相机和真实学生图片。首次在线直达个人题页后，Service Worker 安装阶段会把公共页壳 `/personal` 与它声明的同源无查询哈希脚本/样式一并预缓存，无需手动刷新即可在断网或停服重开后加载完整页面；任一资源不干净或失败则整组放弃且不阻塞安装，断网兜底仍是规范离线页。个人题页在路由中静态引入，随入口包一起进入公共资源缓存。

个人图文不进入题库、日志、发布包、导出、公共缓存或待同步队列，重连不上传。现有离线考点标记和联网读题、判分、退出规则不变。未接入模型、外部依赖或付费服务。
