# 共用播放器与个人拍照题离线校对（#22）

本文提出播放器接口。唯一可执行的新流程在 [内存原型](tests/runtime/personal-photo.test.mjs) 中，应用尚无拍照、校对或个人题入口。个人题只供本人对照图文复习，没有可信标答，因而没有提交、讲解、计分或排程动作。

## 现有实现如何接入

下表的路径均以 `/api` 为前缀。读题和取解答用 GET，提交、求助和定位用 POST，具体字段由各入口保留。

| 来源与展示 | 作答和判分 | 讲解与恢复 |
| --- | --- | --- |
| 原创 Item v2。任一已开放的 `/me/items/:id` 由 [StudyPage](src/StudyPage.tsx) 展示。单题省略 `partId`，多问沿用分问 id。[player.mjs](shared/runtime/player.mjs) 的 `publicInput` 提取选项、文本输入和占位符，`panelsFor` 插入只读说明，`requiredPart` 识别必答问。 | `/grade` 传 `{id, partId?, given, requestId}`。[practice.submit](shared/runtime/practice.mjs) 检查可见性和必答问，[evaluateAnswer](shared/runtime/attempts.mjs) 调 [gradeItemAnswer](shared/grade.mjs)。保留 choice、text、value、symbolic、extremum、draw 的既有处理，包括练习精确分数限制。无法解析不记有效作答。 | 页面用 `/me/items/:id/events` 传 `kind, part_id` 请求答案或提示，用 `/explain` 传题号、分问、mode 和 attemptId 请求讲解。另保留 `/help`。后问解答受前面必答问限制，专项和分步求助需先答。`/position` 保存位置，`/me/items/:id/progress` 结合 `resumeFor`、`itemProgress` 恢复。 |
| 真题分问。年卷用 `legacyLesson` 徽标关联课片，[LegacyLessonView](src/LegacyLessonView.tsx) 读取 `/me/lessons/item/:lessonId` 交给 [LessonPlayer](src/lessons/LessonPlayer.tsx)。[legacy-question](shared/lessons/legacy-question.mjs) 按 `partKey` 对应的单元组织题图、步骤及输入。 | 同路径加 `/submit` 传 `{partKey, given}`。[lesson-runtime](shared/lessons/lesson-runtime.mjs) 调用 [legacy-grade](shared/lessons/legacy-grade.mjs)。保留 choice、text、value、draw 及 wiring 的专门规则。manual-review 有效作答记 pending，explain-only 不可提交，两者都不列为必答。 | `/help` 按问请求 step、all 或 answer，依步骤和参考答案可用性开放。`/frame?part=…&step=…` 只取已开放帧，`/preview` 预览不写进度，`/position` 保存分问与步骤。按课片版本和学档恢复。 |
| 自编样例预览。[openBuiltInSample](src/LegacyLessonView.tsx) 单独读 `/me/papers/:subject/:year/:number`。[handlePaperSample](shared/runtime/http-papers.mjs) 可返回题面、展示标记、求解入口或仅课片徽标。 | 预览不提交。无样例时提示缺失。年卷经 [useSampleView](src/PaperPractice.tsx) 切换到下面的作答页，使用样例自己的记录。 | 预览页只展示题面。接口的 `/solution` 由服务端决定是否返回 answer、explain，无答案时不可取，受限数学样例未解锁时返回 403。 |
| 数学自编样例。[MathPaper](src/MathPaper.tsx) 读 `/me/solve/:year/:number`，按 display、choice、fill、solve 分流。 | [papers/math.mjs](papers/math.mjs) 的 `/answer`、`/fill` 分别按选择和填空规则判分，传 given、requestId。多选漏选保留 missing，允许补选。解答题 `/self` 传 `{part, ok}` 自评，display 只读。 | 客观题有有效结果且非 missing 才能取 `/solution`。解答题先取 `/solution/:part` 看该问参考，按问自评后详情带回讲解。重读题位恢复历史。 |
| 理化自编样例。[SciencePaper](src/SciencePaper.tsx) 读 `/me/solve/:subject/:year/:number`，保留分问 id 和原有模式。 | [papers/science.mjs](papers/science.mjs) 同路径接收 `{partId, given}` 客观比对，或 `{partId, mark}` 自评 right/wrong。 | 客观题作答后给该问参考，自评题先展开参考再标记。完整作答才给整题 explain。返回的题位详情恢复每问状态。 |

## 拟议的界面接口

在现有容器外按来源适配，保留 [LessonView 与 LessonPlayerActions](src/lessons/types.ts) 以及各年卷组件。下面是接口草案，未增加路由或统一写入协议。

```ts
type Ref =
  | { source: 'item', id: string }
  | { source: 'lesson', id: string }
  | { source: 'sample', subject: string, year: number, number: number, entry: 'preview' | 'solve' }
  | { source: 'personal', id: string }

type Player<View, Input, Help, Preview> = {
  open(ref: Ref): Promise<View>
  submit?(part: string | undefined, input: Input): Promise<View>
  help?(part: string | undefined, mode: Help): Promise<View>
  position?(part: string | undefined, step: number): Promise<void>
  preview?(part: string, input: Preview): Promise<unknown>
}
```

- 每次打开绑定当前学档、来源、题目标识和该来源的版本信息。View 包含题面、素材、按序面板、已开放内容、当前问和可用动作，并保留来源原始视图。分问键由适配器映射到 partId、partKey 或数字 part，说明面板没有提交动作。相同题位的真题与样例不可共用进度键。
- Input、Help 和 Preview 按上表各自定型。只暴露该问当前可用的方法。写入后使用返回视图，若只返回结果则重新读取详情。保留原始判分状态、求助标记和自评来源，pending、missing、自评均不能当作独立答对。没有开放的步骤和标答不进入视图。
- 支持 requestId 的入口在重试同一作答时复用原值。课片沿用现有 revision、progressKey 和串行队列，冲突时重读，丢弃过期回调。换档、退出、切题均清空旧界面和草稿。在线接口继续由服务端检查归属、版本、判分和解锁。

## 离线验证

在仓库根目录执行 `node --test tests/runtime/personal-photo.test.mjs`。仅需 Node，测试每次创建空工作区。

| 操作与预期 | 复用边界 |
| --- | --- |
| 在内存生成写有 `1+2=?` 的 PBM 黑白图，故意配上误录的 `1+1=?`。同时读出原图和草稿，对照后修正文案。空白不能确认，未确认不能保存，修改后须重新确认。 | 新的制作步骤。用测试输入模拟人工录入和确认，程序不判断文字与像素是否一致。没有调用识别服务或课片预览接口。 |
| 确认后保存题面和图像副本，清空草稿。退出再进入同一学档，凭本档题号重新打开。修改读出的图文不影响保存值。 | 只复用 `stem.text` 结构和真实 `panelsFor` 生成非必答面板。原图直接读内存副本，动作列表为空，不构造 Item v2 标答或课片步骤。 |
| 切到 B 看不到 A 的题或草稿。两档故意使用同一题号，分别读回各自图文。切回 A 后旧会话仍失效。删除 A，再同名进入查不到旧题，B 保持完整。 | 用每档独立 Map 和每次进入独立会话标记模拟归属与撤销。删档只删除本档内存记录。未调用真实学档接口。 |

该验证只覆盖同一进程内重新打开和逻辑隔离。进程结束数据消失，已交付的图文副本也无法远程收回。未验证相机、真实图片解码、浏览器呈现、跨重启持久化、身份认证或物理擦除。未来若落地，需要另行确定本机存储保护、退出时释放图像及删档清理方案。演示标识不能证明身份。

个人图文不进入题库、日志、发布包、导出、公共缓存或待同步队列，重连不上传。现有离线考点标记和联网读题、判分、退出规则不变。未接入模型、外部依赖或付费服务。
