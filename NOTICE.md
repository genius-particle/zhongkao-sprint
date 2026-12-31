# 使用范围

这份本地候选版尚未发布。项目自有代码、脚本及工程文档采用 [MIT](LICENSE)。[CC BY-SA 4.0 开放清单](CONTENT-LICENSE.md)涵盖 223 道原创练习、《错题订正指南》、183 个题位的自编样例、10 个动手实验、3 道自测、20 讲和 387 条考点说明中的项目原创教学表达，包括登记的原创解析与自制图稿。混合文件中的项目自有渲染代码仍适用 MIT。默认署名为 Zhongkao Sprint contributors，请保留原署名。

目录索引、卷面索引、挂载与参考映射中的原创选择与编排，项目自有的资讯标题表达，以及绿色上升箭头和四个导航图标的自有图稿也按 CC BY-SA 4.0 开放，见[逐路径登记](CONTENT-LICENSE.md#逐路径登记)。第三条资讯仅由项目整理。项目对事实本身、资料名称和上游内容不主张独占权，参考 ID 不授予访问权或分发许可。原卷图文按下方独立说明分发。私有解析和题图、学档、第三方材料及第三方标识排除在项目自有内容授权之外，图稿许可不授予商标权。

`node scripts/check.mjs` 检查当前目录清单、敏感信息和练习 `source` 来源字段，跳过构建产物、依赖、本机数据及 Git 元数据。它不查旧提交、远端议题或日志，也不判断版权归属，通过后仍须逐项复核待发布文件。

公式使用 KaTeX 及随包字体在本机渲染。KaTeX 代码适用 MIT 许可，随包字体适用 SIL 开源字体许可证 1.1（OFL-1.1），名称表载有 Design Science 与 Khan Academy 版权记录及 12 个保留字体名，两者不能互相替代。60 个字体文件中 59 个作为静态字体分发、1 个以数据形式内嵌进样式表，均需保留字体版权与 OFL-1.1 许可文本。随包的 `THIRD_PARTY_NOTICES.txt` 收录官方许可原文与必要标题，覆盖构建实测入包的代码包（含 KaTeX 代码 MIT、React 与路由相关 MIT 文本、`cookie-es`、`seroval` 等）、`isbot` 的 Unlicense、Rolldown 生成的运行时辅助代码对应 MIT 与相关第三方声明，以及 12 组字体名称表版权与许可声明和 OFL-1.1 完整条文。文本核对只确认来源、版本与原文对应，不构成法律结论，项目自身的许可范围以两份许可文件为准。

`THIRD_PARTY_NOTICES.txt` 由 `scripts/check.mjs` 按固定 SHA-256 摘要锁定全文（仅 LF 与 CRLF 换行视为等价，严格 UTF-8）。摘要匹配时才对该文件豁免个人信息与外部地址两条规则，`LICENSE` 和 `CONTENT-LICENSE.md` 也按严格 UTF-8 与固定摘要核对，后者仅放行已核定的协议链接。修改该文件前须重新核对上游许可原文并更新固定摘要，LF 规范文本的当前摘要为 `8a2ed6b9e23e1b5568b6c09465395580d84dd8fc259a4683cabb383d89ced3f8`。

内置巡线车路线位图和示意图为本项目自制。练习 JSON 的作者和取材说明记录在各文件的 `source` 字段中，原创标记不能代替许可条款。历年卷面默认提供原卷题面与配套分问，另设自编样例入口。

### 真题附件

GitHub 仓库经授权公开分发 `papers/originals/` 下辽宁三科 2024 至 2026 年九卷原件及配套包中的 183 份原解析、103 张配图、228 张原题裁图。各 PDF 保留来源平台的原署名与水印，解析和配图保留随附的原作者及出处。详见[真题附件独立许可说明](CONTENT-LICENSE.md#真题附件独立许可说明)。

依赖见包清单与锁文件，源码导出副本会连同 `THIRD_PARTY_NOTICES.txt` 一并按白名单复制。`THIRD_PARTY_NOTICES.txt` 不替代开发工具链及跨平台可选原生包的许可文本。构建、类型检查和浏览器验收另需开发依赖（如 Vite、Rolldown、TypeScript、Miniflare、Playwright 等），其安装后包内许可文件以及涉及 LGPL、MPL 的原生组件条款须在重新分发工具环境或原生二进制时另行核对。部分无独立许可文件的依赖包仍需结合上游仓库许可文件核对。

源码导出只按白名单复制文件，包括通过摘要核验的公开附件，不携带私有材料。Node 启动和 Worker 构建默认读取公开包，显式暂存的本机清单可覆盖该包。Worker 构建若在暂存状态下执行，服务端构建产物可能内含相关题文、题图或答案，但私有内容不进入浏览器包。用于对外提供或分发的服务端产物须在全新且未暂存私有材料的目录中独立重建，凡曾带入私有材料构建出的服务端产物均不得用于分发。本地暂存与使用私有材料本身不构成其版权归属或分发授权确认。

本机服务只供本机练习，无云端同步，演示与邀请学档数据分开。

- 演示学档无需登录，浏览器生成的标识只区分学档，不能验证身份。两份演示学档可切换，换端口、换浏览器或清除站点数据后不关联原记录。重置清除学习记录、位置和用时，保留预算与目标。
- 本地邀请学档可选配置，浏览器不开放注册，工具保存随机学档标识、昵称和邀请码摘要，不保存邀请码明文。登录后服务端签发有效期三十天的会话，请求头标识只核对预期身份。退出、过期或更换邀请码使旧会话失效，学习记录保留。这是本机凭据校验，非完整公网账号体系。

两类学档记录都由服务端保存，本机服务存入 SQLite，Worker 预览存入本地 Durable Object KV，两者数据分开。浏览器在 localStorage 中保存演示标识、学档选择和待同步标记，登录会话凭证由 HttpOnly Cookie 保存。已打开的科目页断网可改考点标记，重连自动上传。退出需联网，会清除未同步标记并要求同浏览器其他标签重新登录。共用设备请先同步再退出。

请用虚构昵称和记录测试，合成学档回放只检验排程与恢复，不能证明提分。不要提交真实学档、未登记原卷扫描件、浏览器截图、账号凭据或服务部署配置，邀请码、会话凭证和邀请配置也须保密。构建产物可能含本机路径，勿对外分发。

启用离线功能的构建提供应用清单并支持独立窗口安装，起始页为 `/today`。在支持 Service Worker 的安全上下文（HTTPS 或 localhost 等本机回环地址）中，浏览器会注册离线服务。

缓存只覆盖公共静态资源。安装时预存离线页、清单和图标，全部有效才启用新版，旧缓存随新版激活自动清理。页面只缓存不带查询参数的 `/today`，其余页面断网显示离线提示。静态文件只缓存 `/assets/` 下不带查询参数的脚本、样式和 woff2 字体。接口、带身份或查询参数的请求及非 GET 请求均不缓存，作答数据与受控题图不被离线保存。

离线不等于完整学习。断网后只能看已缓存页面或修改待同步标记，查进度、读新题与讲解、提交判分和退出都需联网。

旧版缓存通常由新版自动清理，要立即清除可在浏览器清除站点缓存或注销离线服务。若清除整个站点数据，会同时删掉演示标识、登录会话和未同步标记，未同步内容不可恢复，演示学档不再关联原记录，但服务端已存的学习记录不受影响。

## A7s Builder

应用框架配置参考 A7s Builder 1.8.0。

MIT License

Copyright (c) 2026 A7s AI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
