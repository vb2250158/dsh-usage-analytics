# dsh-usage-analytics

[English README](./README.md) · [Apache-2.0](./LICENSE)

此 fork 的 1.2.0 版本为 DeepSeek Harness Web GUI 增加 Skill 使用统计界面。同时安装兼容的 `dsh-usage-plugin` 时，打开「设置 → 使用情况统计 → Skill 使用」；只安装本插件时，点击设置旁的「技能统计」。两处均可查看使用次数、Skill 数量、使用会话数，以及可搜索的次数排行榜；每行包含模型调用、用户显式加载和最近使用时间。

此 fork 维护于 [vb2250158/dsh-usage-analytics](https://github.com/vb2250158/dsh-usage-analytics)，基于 lemon 编写的 [2327644800/dsh-usage-analytics](https://github.com/2327644800/dsh-usage-analytics)。保留上游许可证与作者归属。

当前 Windows Web 验收使用 DSH 0.4.0-alpha.1 和 React 19.3.1。

## 安装

使用本仓库已公开提交的完整 40 位 Git SHA 固定安装版本，替换命令中的 `<40-character-commit-sha>`。

```sh
dsh plugin --profile web add github:vb2250158/dsh-usage-analytics#<40-character-commit-sha>
```

确认 profile 的 `dsh.profile.bundles` 列表已选择 `dsh-usage-analytics`；已安装但未启用的 bundle 可在 DSH 插件管理中启用。重启对应 profile 后，打开上述组合统计页面或独立侧边栏入口。此 fork 使用 DSH 0.2 的持久化与浏览器扩展 API，要求匹配的 Core 范围读取 API。桌面封装需要提供相同 API 与插件解析能力；不据此声明其他版本兼容。

## 使用

页面提供调用总数、使用过的 Skill、涉及会话和失败次数，以及使用趋势、调用来源占比、最常用 Top 10、最久未使用 Top 10。趋势按日显示，超过 90 天的全部历史按月合并；可以用鼠标或键盘查看每个时间段的次数。最久未使用排行始终按全部历史的最近使用时间排序，显示未使用时长和上次使用时间；时间未知的记录不参加此排行。明细分页显示，搜索名称或说明时保持图表与汇总数字不变。当前说明和正文经 DSH Skill 服务读取；已退役的名称使用会话结构化目录中记录的说明，并标记“历史目录说明”。历史说明详情不冒充当前正文。统计与目录分别加载，来源故障时仍可查看次数。共享标签可在窄屏中展开独立统计视图，复用已读取的数据；标签隐藏时关闭展开视图。

默认选择「总次数」（`all`），另提供「最近七天」（`7`）与「最近一个月」（`30`）。后两项从当前时间向前计算连续 7 天、30 天，不按自然周或自然月计算。次数、排行榜、使用会话数和最近使用时间均跟随所选区间。

排行榜按次数降序、Skill 名称排序。「刷新」等待扫描保留的会话日志后返回；界面也会自动刷新，并显示扫描中或数据过期状态。

保留的日志没有 Skill 工具调用尝试或已确认的用户加载记录时，界面显示 0 次和空排行榜。

## 组合统计页面

`dsh-usage-plugin` 1.22.0 在「使用情况统计」设置页中声明 root 范围的 list slot `settings.usage-statistics.tab`。本插件以 `skill-usage`、顺序 10 贡献标签，保留自身的本地化标签与词典。父页面通过 runtime props 传入 `active` 与 `close`。SlotMap 声明由 `dsh-usage-plugin/usage-statistics-slots` 拥有；本插件不重复声明，也不要求用量插件存在才能运行。

子槽存在时，独立侧边栏入口与 overlay 注册会撤销；父插件卸载后恢复，两种插件加载顺序均可使用。已访问的子标签隐藏后保留时间范围、搜索与已读取记录，同时停止请求和浏览器轮询。Host 观察器与缓存保持原有生命周期。

## 计数口径

| 来源 | 计入的事件 | 含义 |
| --- | --- | --- |
| 模型 | `tool/call`，且 `data.name === 'skill'` | Skill 工具调用尝试，包括失败；配对的 `tool/result` 标明已报告的失败。 |
| 用户 | `user/message`，且 `data.source.kind === 'skill-invocation'`、`form === 'instructions'` | 用户显式调用后，DSH 已确认并注入的 Skill 正文。 |

普通斜杠指令文本、提示词提及、读取任意 `SKILL.md` 和 Skill 目录展示不作为已确认的用户加载次数。加载或调用记录不能证明后续任务执行成功。参数中没有有效 Skill 名称的调用归入「未知 Skill」，不增加已命名的 Skill 数量。

每行会话数是所选区间内使用该 Skill 的不同会话数量；最近使用是区间内最后一次调用或加载的时间。读取从持久化 handle 的准确 `inheritedEventCount` 后开始，因此 fork 复制的历史只在原会话计数。删除的会话在成功扫描后移出统计；扫描失败时保留之前的记录并标记数据过期。

## 配置

在 profile 的 Cordis 配置中为 `usage-analytics` 插件行设置以下字段。

| 字段 | 默认值 | 用途 |
| --- | --- | --- |
| `dataDir` | 空 | 派生缓存目录；空值使用 `<DSH_HOME>/cache/skill-usage`，未设置该环境变量时使用默认 DSH home。 |
| `autoRefreshMs` | `30000` | 浏览器自动刷新间隔，最少 1000 毫秒。 |
| `scanPollMs` | `2000` | 扫描中的浏览器轮询间隔，最少 100 毫秒。 |
| `backgroundRefreshMs` | `60000` | 后台会话扫描间隔，最少 1000 毫秒。 |
| `backgroundSessionLimit` | `4` | 每轮后台串行读取的会话数上限。 |
| `backgroundArchiveBytes` | `1048576` | 每轮后台验证历史文件的物理字节预算。 |
| `flushRefreshMs` | `15000` | 会话事件触发扫描前的等待时间，最少 0 毫秒。 |
| `foldConcurrency` | `4` | 同时读取会话的数量，1 至 32 的整数。 |
| `catalogRefreshMs` | `60000` | 当前目录说明重新验证间隔，至少 1000 ms。 |
| `catalogConcurrency` | `4` | 并行工作区查询数，1–32。 |
| `catalogTimeoutMs` | `3000` | 每个工作区 Skill 服务查询超时，至少 100 ms。 |
| `pageSize` | `20` | 每页明细行数，5–100。 |

版本 10 和 11 的缓存可立即显示上次统计，后台分批验证小型历史文件。打开统计面板时可补读未验证的大文件。版本 12 将持久化服务提供的可选读取标识和成功统计结果一同保存。标识相同的会话在 Host 重启后直接复用。会话事件与定时刷新继续检查变化；有待验证的历史记录时，`scan.stale` 为真，`scan.deferred` 给出本轮推迟的会话数。面板的刷新按钮等待完整重读。

## 数据与 API

观察器要求匹配 DSH Core 的 `sessionPersistence.withReadScope()`。每次刷新捕获一组来源；修订值未变的会话不读取正文。修订值变化不保证旧前缀不变，因此有变化的会话先重建完整自有事件统计，成功后替换旧行。读取失败保留旧次数并标记数据过期。已选 header 不可读时保守保留所有缺席旧行，直到完整发现能确认删除；正常可读项仍独立更新。这样的局部扫描使汇总保持过期状态，最近一次完整成功的观察时间不推进。无变化刷新或结果相同的空日志不重写派生缓存。`generatedAt` 是响应生成时间，供日历趋势与经过时长计算使用；`scan.observedAt` 表示最近一次完整成功的来源遍历时间，局部失败时不推进，旧缓存缺少观察时间时返回 null。卸载时取消范围读取。JSONL 的已选来源集合不是跨文件原子快照；默认提供者范围仍按实时读取处理。它不追加会话事件，不注册模型可见工具。缓存保存调用名称、时间、序号、来源分类、调用 ID 和结果状态，不保存提示词、Skill 正文、原始工具参数或结果内容。统计响应的 `catalog: { available, entries }` 提供历史会话工作区的当前技能目录的名称与说明。`GET /api/dsh-usage-analytics/skill?name=<skill-name>` 通过 `skills.get()` 读取当前定义，返回 `name`、`title`、`description`、`content`，使用相同鉴权与来源检查。技能缺失返回 404，提供者不可用返回 503，非 GET 请求返回 405。

`GET /api/dsh-usage-analytics/stats?period=all` 使用 Host Web Server 的身份认证和来源检查，仅向所有者开放。追加 `force=1` 可在返回前重建。响应包含 `generatedAt`、`period`、`from`、`skillUsage`、`catalog`、`refreshIntervalMs` 和 `scan`。`from` 是包含该时刻的毫秒时间戳；统计全部保留历史时为 `null`。API 也支持 `today`、`24h` 和 `90`；默认界面提供 `all`、`7`、`30`。

`skillUsage` 包含总次数、来源与失败计数、排行榜 `rows` 和本地日历日期汇总 `days`。每行包含 `name`、`calls`、`sessionCount`、`lastUsedAt`、`modelCalls`、`userCalls`、`failedCalls`、`pendingCalls`。缺少时间戳的调用只计入总次数，不编造最近使用时间。`pendingCalls` 表示已观察日志中尚无配对结果，不能据此判断工具仍在运行。

`scan.pending` 表示历史统计尚未完成构建。完整扫描后，后台刷新保留已观察次数，包括零值；`scan.stale` 与 `scan.failed` 报告未完成的读取。

当前版本无法迁移的会话继续计入 `scan.failed`。会话修订变化或手动重建时会重试，其他读取失败仍可自动重试。

## 开发

```sh
npm ci
npm test
node scripts/verify-data.mjs --profile-dir <profile-directory> --sessions-root <session-log-directory>
```

验证脚本通过给定 DSH profile 解析持久化实现，从指定会话目录读取元数据计数，不启动 DSH 应用。`lib/aggregate.js` 负责纯函数聚合与排序，`lib/store.js` 负责可重建缓存，`lib/index.js` 注册观察器与路由，`lib/client.js` 通过受支持的浏览器 Slot 提供本地化共享标签或独立弹窗。

客户端测试使用已发布的 DSH SlotRegistry、Cordis effect 与 UI primitives。将 `DSH_USAGE_CLIENT_PATH` 设置为兼容用量插件的 `lib/client.js` 路径，再运行 `node --test test/client.test.mjs`，可包含可选的跨插件 DOM 测试。测试提供视图拥有者的公开导航方法 `uiWorkspace.openSession`；`ISessions` 没有 `open` 方法。测试验证标签文案、选择保留、导航调用和卸载行为；JSDOM 不验证用量插件的 Canvas 图表或真实 Host 会话切换。

## 许可证

Apache-2.0，见 [LICENSE](./LICENSE) 与[上游仓库](https://github.com/2327644800/dsh-usage-analytics)。

## 插件名称与图标

插件列表跟随 DSH 界面语言，中文显示“Skill 使用统计”，英文显示“Skill usage statistics”。`locale/en.json` 和 `locale/zh.json` 提供名称与说明，`icon.svg` 提供自包含图标，均随安装包发布并通过资源导出访问。图标改编自 Lucide，授权见 [ICON_LICENSE.txt](ICON_LICENSE.txt)。

图标使用居中的 36 × 36 视区，为绘制内容保留留白，使其在插件图标框中的显示比例更紧凑。

`GET /api/dsh-usage-analytics/stats?period=all&catalog=0` 先返回次数与已保存的目录元数据；`GET /api/dsh-usage-analytics/catalog` 独立读取当前目录，复用有效缓存并限制并发与超时。两个接口使用相同的身份认证与来源检查。统计响应另包含 `pageSize` 和不受区间筛选影响的 `inactiveSkills`（`name`、`lastUsedAt`、`inactiveMs`）。目录条目的 `origin` 标记 `current` 或 `history`，历史条目含 `observedAt`；目录的 `pending`、`stale` 表示读取状态。历史详情返回 `origin: "history"`、目录说明与空 `content`，不扫描 Skill 目录或猜测名称对应。上一版次数缓存可立即显示，首次只读扫描补齐结构化说明。
