# Changelog

## 1.4.12 (2026-12-29)

- 扩展兼容范围，新增 Cordis 4.3.1-alpha.1、DSH 0.4.1-alpha.1、Schemastery 3.21.1-alpha.1。
- Add Cordis 4.3.1-alpha.1, DSH 0.4.1-alpha.1, Schemastery 3.21.1-alpha.1 to the supported version ranges.

## 1.4.11 (2026-12-26)

- 插件安装清单支持 DSH 0.4.0-rc.1、Cordis 4.3.0、Schemastery 3.21.0，并保留原有版本支持。
- The plugin manifest accepts DSH 0.4.0-rc.1 and Cordis 4.3.0 and Schemastery 3.21.0 alongside the previously supported versions.

## 1.4.10 (2026-12-26)

- Host 后台刷新使用 Cordis 标准定时器，面向 DSH 0.4.0-alpha.2。
- Host refresh uses the Cordis standard timer service for DSH 0.4.0-alpha.2.

## 1.4.9 (2026-12-23)

- 插件安装清单新增 Cordis 4.2.2-alpha.3、Schemastery 3.20.2-alpha.3，保留原版本范围。
- The plugin manifest now accepts Cordis 4.2.2-alpha.3, Schemastery 3.20.2-alpha.3. Previous version ranges remain in the manifest.

## 1.4.8 (2026-12-23)

- 插件安装清单新增 DSH 0.4.0-alpha.1、Cordis 4.2.2-alpha.1、Schemastery 3.20.2-alpha.1，保留原版本范围。
- The plugin manifest now accepts DSH 0.4.0-alpha.1, Cordis 4.2.2-alpha.1, Schemastery 3.20.2-alpha.1. Previous version ranges remain in the manifest.

## 1.4.7 (2026-12-19)

- Allow the host services from DSH 0.3.0-rc.4 on Windows Web.
- Windows Web 允许使用 DSH 0.3.0-rc.4 提供的宿主服务。

## 1.4.6 (2026-12-17)

- Allow the host services from DSH 0.3.0-rc.3 on Windows Web.
- Windows Web 允许使用 DSH 0.3.0-rc.3 提供的宿主服务。

## 1.4.5 (2026-12-15)

- Register the statistics routes with the Host Web Server and restrict access to the owner.
- 通过 Host Web Server 注册统计路由，仅向所有者开放。
- Keep unchanged sessions with an unsupported migration marked stale without retrying them on every automatic refresh. A new revision or manual rebuild retries the read.
- 旧会话无法迁移时继续标记统计过期。自动刷新在修订变化后重试，手动重建也可重试。
- Reuse verified skill counts across restarts and bound background archive reads. The dashboard can still rebuild all retained history.
- 重启后复用已验证的技能统计，后台分批读取历史会话；面板仍可重建全部历史统计。

## 1.4.3 (2026-11-05)

- Skip unchanged sessions within a Core-owned read scope. Rebuild changed sessions from validated logs, preserve stale results on failures, and avoid rewriting unchanged caches during background scans and unload.
- Require the Core `SessionPersistence.withReadScope` capability. Keep response generation time separate from the last complete source observation, and do not treat unreadable omitted sessions as deleted.
- 在 Core 管理的读取范围内跳过未变化会话，仅重建变化会话；失败时保留旧结果并标记过期，后台扫描和卸载不再重写未变化缓存。
- 需要 Core 提供 `SessionPersistence.withReadScope`。区分响应生成时间和最近完整来源观察时间，不把不可读而缺席的会话当作已删除。

## 1.4.2 (2026-10-10)

- 展开视图初始聚焦顶部控件，避免自动跳到搜索框而隐藏图表。
- Keep the charts visible when opening the expanded view by focusing its header control.

## 1.4.1 (2026-10-10)

- 共享标签新增独立展开视图，在窄屏中复用已加载的统计；关闭后保留筛选，标签隐藏时关闭视图并停止请求。
- Add an expanded statistics view using the existing request model, with Escape handling and shared-tab lifecycle support.

## 1.4.0 (2026-10-10)

- 增加使用趋势、来源占比、最常用 Top 10、最久未使用 Top 10，以及可搜索的分页明细；显示未使用时长与上次使用时间。
- 从 DSH Skill 服务读取当前定义，从结构化会话目录保留历史说明；不新增目录扫描。
- 次数优先显示，目录独立加载并限制并发、缓存时长和超时；保留旧缓存次数，后台补齐说明。
- Add usage trends, source shares, frequent and longest-unused rankings, paginated detail rows and explicit historical descriptions. Load counts independently of bounded, cached Skill-service discovery.

## 1.3.2 (2026-10-09)

- 避免父页面样式放大摘要数字与间距；目录提供明确标题时，名称与标识符分行显示。
- Keep compact metrics independent of parent page styling and show explicit catalog titles above identifiers.

## 1.3.1 (2026-10-09)

- 按历史会话工作区查询技能目录与定义；历史扫描期间先展示缓存统计。
- Resolve Skills in their observed workspaces and show cached counts during a history scan.

## 1.3.0 (2026-10-09)

- 顶部汇总改为紧凑摘要，Skill 名称下显示说明；搜索支持说明，点击名称查看当前定义，支持键盘关闭、加载错误和技能移除提示。
- Compact summary, catalog descriptions and description search; accessible current-definition dialogs with retry and missing-Skill states.

## 1.2.2 (2026-10-07)

- 缩小图标绘制内容约三分之一，增加方框内的留白。
- Reduce icon artwork by one third with a centered, padded viewBox.

## 1.2.1 (2026-10-07)

- 为插件列表提供中英文名称与说明，并发布独立的 SVG 图标。
- Publish English and Chinese plugin display metadata and a dedicated SVG icon.

## 1.2.0 — 2026-10-06

Skill usage contributes to the **Usage statistics** settings page through the optional `settings.usage-statistics.tab` slot provided by `dsh-usage-plugin` 1.22.0. The shared page offers **Usage & Cost** and **Skill usage** tabs. The standalone sidebar action and modal registrations are removed while the parent slot is declared and restored when it unloads, regardless of plugin load order.

Visited Skill tabs keep their period, search and loaded counts when hidden, and stop browser requests and polling until active again. The statistics API, counting rules, retained-log cache and all/seven/thirty-day filters are unchanged. Tests exercise the published SlotRegistry, Cordis lifecycle, real primitives, declaration reloads and an optional cross-plugin DOM path.

## 1.1.1 — 2026-10-06

Completed history scans retain their zero-count display while background tail refreshes run. The scanning status now describes an unfinished history build instead of every cached request's background refresh. Installation guidance explicitly includes enabling an already-installed bundle.

## 1.1.0 — 2026-10-06

This fork replaces the upstream general usage dashboard with a dedicated Skill usage page. The default view shows total counts, with rolling seven-day and thirty-day filters, name search, usage ranking, distinct-session counts, source counts, and the most recent use.

Model Skill tool attempts include failed calls. Explicit user loads require the confirmed `skill-invocation` instructions event; plain slash text and prompt mentions do not count. Per-invocation metadata supports exact time filtering without caching prompt text, Skill bodies, raw arguments, or result content.

The observer uses DSH 0.2 `list()` and read-only persistence handles, skips the exact inherited fork prefix, drops deleted sessions after scans, and exposes stale scan status. Browser contributions use the current sidebar and overlay slots. Refresh timing, cache directory, and scan concurrency are configurable.

Existing users must install this fork at a pinned Git commit and restart their profile. The statistics response is now Skill-only: `generatedAt`, `period`, `from`, `skillUsage`, `refreshIntervalMs`, and `scan`. Consumers of the upstream statistics response must update. The derived cache rebuilds from retained session logs after the cache-version change.

The original project is [2327644800/dsh-usage-analytics](https://github.com/2327644800/dsh-usage-analytics), authored by lemon and licensed under Apache-2.0; its attribution and license are retained.
