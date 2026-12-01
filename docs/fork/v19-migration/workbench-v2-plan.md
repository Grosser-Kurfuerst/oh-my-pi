# Fork 升级 `v19.4.0` 与全屏工作台 v2 迁移方案

> 状态：方案已定稿（待实施，仅适用于 `custom` 分支）。
> 目标上游版本：`v19.4.0`（当前 `origin/custom` 基于 `v19.1.1`，合并 `v19.3.0` 时因上游 TUI 重写触发冲突）。
> 实施策略：**方案 B** — 在本地合并 `v19.4.0` 后，先在本地完成新架构迁移与完整验证，全部验收通过后再统一 `git push` 发布，保证本机现有 fork 构建体验不中断。

---

## 1. 背景与变化分析

上游在 `v19.1.1..v19.4.0` 之间合入了两个架构级改动，导致旧版 `WorkbenchShell`（[workbench-plan.md](../workbench-plan.md)）无法通过常规解冲突保留：

1. **`7784896434` — `feat(tui)!: rebuilt the terminal ui as a reactive pi-tui`**
   - `packages/tui` 被彻底重写为 reactive JSX 架构（原生 Tern backend + 终端行 `TermBackend`）。
   - 旧触点中的 `packages/tui/src/tui.ts`、`app-keybindings.ts`、`hotkeys-markdown.ts` 及 `issue-9597-cold-launch-double-clear.test.ts` 被删除或迁移。
   - 旧外壳依赖的 23 项底层接口（`TUI`、`showOverlay({ fullscreen: true })`、`OverlayFocusOwner`、`ui.children`、`TranscriptContainer.blockStates`、`ScrollView`、`UserMessageComponent` 等）在新架构中已全部不存在。
2. **`57ac35b705` 及后续 `v19.4.0` 迭代 — 原生全屏模式与选区搜索**
   - 上游已原生实现 `tui.screen: "fullscreen"`、应用自管滚动、滚轮、resize 锚点、退出补写 scrollback、启动预绘制缓存（`StartupCache`）、鼠标/键盘选区与 OSC 52 复制（`TranscriptPointer`）、全文搜索（`alt+/`）以及真实提示词跳转（`previous-prompt` / `next-prompt`）。

### 上游 `v19.4.0` 原生能力 vs Fork 差异能力对照

| 原有 fork 能力 | `v19.4.0` 上游原生现状 | v2 方案策略 |
|---|---|---|
| **M1 全屏外壳骨架**（alt screen、底部固定 dock、滚轮、`↓ N lines below` 点击回底、resize 锚点、退出补写 scrollback、预绘制首帧全屏） | **已 100% 原生实现**（`tui.screen: "fullscreen"` + `TermBackend.#composeSession` + `StartupCache`） | **直接复用上游**。彻底移除常驻 fullscreen overlay、焦点归还 hack、非全屏弹窗 150ms 轮询隐藏、快捷键转发 |
| **M3 鼠标选择与复制**（拖选、双击选词、三击选行、边缘 50ms 自动滚动、OSC 52 复制、Shift/Option 原生选择） | **已 100% 原生实现**（`TranscriptPointer` + `tui.copyOnSelect` + `Shell.start` 剪贴板） | **直接复用上游**，删除旧 `selection.ts` |
| **M2 轮次跳转快捷键** | **已原生实现**（`TermBackend.scroll("previous-prompt" \| "next-prompt")` + `TranscriptBlock.prompt === true`），默认键 `alt+pageUp` / `alt+pageDown` | **直接复用上游**，不改上游默认键位（个人配置覆盖 `ctrl+up`/`ctrl+down`，见 §2.5 与 §6） |
| **M2 右侧轮次导航条（Turn Rail）** | 上游仅有普通滚动条 `tui.scrollbar`（仅显示滑块 `┃` 与拖拽，无轮次刻度与点击跳轮） | **保留并移植**，在工作台开启且主列宽度足够时替代原生 1 列滚动条 |
| **M4 左侧会话侧边栏** | **上游无此功能** | **保留并移植**（当前项目会话列表、预绘制缓存、`f2` 聚焦/收起、`/` 过滤、`n` 新建、运行中 3 秒二次确认、窄终端自动收起） |
| **M5 工作台开关与 `/hotkeys`** | 上游 `frame.screen` 已是响应式 `Signal<ScreenMode>`，支持热切换，但无一键切换快捷键 | **大幅简化**：复用 `tui.screen`；fork 仅保留 `fork.workbench.enabled`（总开关）与 `ctrl+n` 运行时热切 `fullscreen` ↔ `inline` |
| **自动更新指向 fork 构建源** | `v19.4.0` 的 `build-service.ts` 保留了 `BuildProduct` / `OMP_BUILD`，`buildServiceUrl()` 无参 | **完整保留**按产品路由（`omp` 走 fork `build-index`，ABKit 等其他产品走上游） |

---

## 2. 总体架构设计

### 2.1 核心抽象：`FullscreenChrome` 插件接口（响应式挂载）

遵循依赖倒置原则，不在 `TermBackend` 中耦合任何会话/侧边栏业务逻辑，而是在 `packages/tui/src/fork/workbench/chrome.ts` 定义最小接口 `FullscreenChrome`。

为兼容预绘制（`openStartupWorkbench`）、跳过预绘制（如 `--prepaint=off`，`InteractiveMode.init()` 自行启动新 `AppFrame`）以及运行时启用/卸载，`TermBackendOptions` / `HostOptions` / `ShellStartOptions` 均接收**响应式读取器** `fullscreenChrome?: Accessor<FullscreenChrome | undefined>`（与上游 `screen?: Accessor<ScreenMode>` 一致）；`AppFrame` 持有 `readonly fullscreenChrome: Signal<FullscreenChrome | undefined> = signal(undefined)` 并在 `start()` 中始终透传，后续安装或卸载只需更新该 signal 即可触发已启动后端响应式重绘：

```ts
export interface FullscreenChromeLayout {
	/** 左侧栏（含分隔线）占用的总列数；收起或窄终端时为 0 */
	readonly leftCols: number;
	/** 右侧轮次导航条占用的总列数（1 列间隔 + 1 列轨道 = 2）；不显示时为 0 */
	readonly rightCols: number;
}

export interface FullscreenChromeContext {
	readonly screenWidth: number;
	readonly screenHeight: number;
	/** 主内容列宽度 = screenWidth - leftCols - rightCols */
	readonly mainWidth: number;
	/** dock 之上的对话区视口行数（已扣除超高 dock 裁剪行数） */
	readonly transcriptRows: number;
	/** 当帧的 main 节点列表（TranscriptDocument.#entries 为私有，通过 main + doc.entry(node) 遍历） */
	readonly main: readonly UiNode[];
	readonly doc: TranscriptDocument;
	readonly top: number;
	readonly isPrompt?: (node: UiNode) => boolean;
	readonly theme: Theme;
	readonly now: number;
}

export interface FullscreenChrome {
	layout(screenWidth: number, screenHeight: number): FullscreenChromeLayout;
	compose(mainRows: string[], ctx: FullscreenChromeContext): string[];
	/**
	 * 仅在未命中弹窗遮挡和整屏 hits 后调用，接收整屏坐标 mouse：
	 * - 命中左侧栏或右侧导航条（且允许处理）→ 消费并返回 true；
	 * - 命中主列（返回 false）→ 若为左键按下，同时清除侧边栏焦点。
	 */
	handleMouse(
		mouse: MouseEvent,
		viewportRow: number,
		actions: { scrollToRow(row: number): void; requestRender(): void; readonly searching: boolean },
	): boolean;
}
```

### 2.2 渲染与坐标流

1. `TermBackend.#composeSession(screenWidth, height, hits, wheel)` 开头响应式读取 `const chrome = this.#options.fullscreenChrome?.()`，查询 `chrome?.layout(screenWidth, height)` 得到 `{ leftCols, rightCols }`（并记录本帧 `leftCols`、`mainWidth` 供 `#onMouse` 和 `#searchInput` 使用）。
2. 主列可用宽度收缩为 `mainWidth = screenWidth - leftCols - rightCols`：
   - 当 `rightCols > 0` 时，自动关闭上游原生 1 列 `scrollbar`（由轮次导航条替代）；
   - 当工作台关闭（`chrome === undefined`）或终端过窄导致 `rightCols === 0` 时，自动回退上游原生 `tui.scrollbar`。
3. 上游原有的 `doc` 排版、transcript 渲染、底部 dock（composer / status / HUD）、`TranscriptPointer` 选区高亮、`TranscriptSearch` 搜索栏（`search.bar` 宽度需同步改为 `mainWidth`）全部在 `mainWidth` 内运行。
4. 合成收尾阶段（必须在超高 `dock` 的 `over` 顶部裁剪**之后**执行，且 `search` 提前返回分支也统一走该收尾逻辑）：
   - 若 `cursor` 非空：`cursor.col += leftCols`（保证硬件光标、搜索光标与中文 IME 候选框对齐主列）；
   - 主列所有 `hits`：`hit.left += leftCols`（转换为**整屏坐标**，保证按钮、链接、subagent 点击区域对齐）；
   - 传给 `compose` 的 `transcriptRows` 为 `Math.max(0, room - over)`（扣除超高 `dock` 裁剪行数，防止导航条行号错位）；
   - 调用 `chrome.compose(rows, ctx)` 横向拼接 `sidebar + ' │ ' + mainRow + gap + rail`，段间强制加 `\x1b[0m` 防止 SGR 颜色串色。
5. 上游随后执行 `for (const node of layer) place(session.rows, node)`，将 modal/非全屏弹窗以整屏坐标直接绘制在整屏之上——彻底解决旧版非全屏弹窗闪烁问题。

### 2.3 鼠标与键盘路由

- **坐标系分离约定（关键：避免主列 hit 双重减法）**：
  - **整屏坐标（`mouse.col` 原值）**：`#pointerCovers`（弹窗遮挡矩形）、`#trackHover`、`#hits`（widget 鼠标与 `act`/`item` 点击）、`chrome.handleMouse`。因为主列 hits 在 `#composeSession` 中已经加过 `leftCols`，上游 `#onMouse` 的 `mouse.col - left - hit.col` 必须继续使用整屏 `mouse.col`。
  - **主列局部坐标（`mainMouse = { ...mouse, col: mouse.col - leftCols }`）**：**仅用于 `TranscriptPointer.capture` 和 `TranscriptPointer.input`**。
- **鼠标分发顺序**：
  - **搜索打开时（`#searchInput`，早于 `#onMouse`）**：在滚轮判定中增加主列水平范围检查（`mouse.col >= leftCols && mouse.col < leftCols + mainWidth`）：
    - 主列内滚轮仍由搜索浏览消费（`search.browse()` + `pointer.input(mainMouse, ...)`）；
    - 左侧栏内滚轮不归搜索，放行至 `#onMouse` 滚动侧边栏；
    - 搜索打开期间右侧导航条点击禁用（避免与 `search.savedAnchor`/`selectedAnchor` 冲突）。
  - **常规路由（`#onMouse`）**：
    1. 若主列 `TranscriptPointer` 正在拖拽中（`pointer.capture(mainMouse, viewportRow)` 返回 `true`）→ 直接消费，保证主列拖选跨入左右栏时不断裂；
    2. 按**整屏坐标**计算 `cover`（弹窗遮挡）和 `firstHit`，运行 `#trackHover` 与 `#hits` 命中循环 → **弹窗遮挡及所有 widget / 按钮 / 链接命中一律优先于 chrome**；
    3. 未命中任何 hit 且 `!cover` 时，按**整屏坐标**调用 `chrome?.handleMouse(mouse, viewportRow, { scrollToRow, requestRender, searching: Boolean(this.#search) })`：
       - 命中左侧栏（`col < leftCols`）→ 侧边栏处理单击切换、滚轮滚动并返回 `true`；
       - 命中右侧导航条（`col >= leftCols + mainWidth`）→ 非搜索态下跳到最近轮次并返回 `true`；
       - 命中主列（返回 `false`）→ 若为左键按下，同时清除侧边栏焦点；
    4. `chrome.handleMouse` 返回 `false` 且 `pointer` 可用时，调用 `pointer.input(mainMouse, viewportRow)`（主列坐标，支持主列滚轮、拖选、双击三击、点击 `↓ N lines below`）。
- **键盘归属规则（零修改 `TermBackend`）**：
  - 在 `packages/coding-agent/src/fork/workbench.ts` 通过上游 `shell.interceptInput(handler)` 注册拦截器：
    1. **搜索优先**：`TermBackend.#routeInput` 中 `#searchInput` 早于 `intercept` 运行，因此全文搜索打开时按键天然先归搜索；
    2. **弹窗优先**：任意 overlay 打开时（`shell.overlays.open()` 为 `true`），拦截器立即放行所有按键并清除侧边栏焦点，不抢弹窗键盘；
    3. **全局热键**：
       - `fork.workbench.toggle`（`ctrl+n`，阶段 4 引入）：非原生 Tern 且无 overlay 时热切 `frame.screen`（`"fullscreen"` ↔ `"inline"`），切回 `inline` 时清除侧边栏焦点；
       - `fork.workbench.sidebar`（`f2`，阶段 3 引入）：全屏模式、非原生 Tern 且无 overlay 时，未聚焦则聚焦侧边栏（收起时先展开），已聚焦则收起并交还键盘；
    4. **侧边栏键盘独占条件**：仅当“全屏模式 && 非原生 Tern && 无 overlay && 侧边栏可见且持有焦点”时，消费 `↑/↓`、`PgUp/PgDn`、`Enter`、`Esc`、`/`、`n` 与过滤字符；全局组合键放行；
    5. **侧边栏失焦条件**：以下任一情况立即结束侧边栏焦点——按 `Esc`、完成切换/新建会话、单击主列区域、侧边栏手动收起或因终端缩窄自动隐藏、切出全屏模式、或打开 overlay。

### 2.4 启动预绘制、双路径挂载与 `enabled: false` 首帧语义

- **预绘制缓存文件**：复用 `getComposerCacheDbPath()` 同目录：
  - `workbench-sessions/<cwd-hash>.json`：缓存当前项目最近 100 个会话，供首帧绘制侧边栏；
  - `workbench.json`（极简 `{"enabled": boolean}`，不存 `autoOpen`，全屏开关归上游 `StartupCache` 的 `tui.screen`）：仅用于在预绘制早于 Settings 加载时读取 `fork.workbench.enabled`。测试运行时与 `StartupCache` 一致，既不读也不写。
- **路径 A — 预绘制接管（默认路径）**：
  1. `startup-composer.ts` 的 `startFrame` 在 `frame.start(...)` 之前调用 `openStartupWorkbench(frame, cwd)`；
  2. 若 `workbench.json` 明确记录 `enabled: false`，直接跳过挂载——**禁用后首帧绝不出现侧边栏，完整保留上游原生全屏与原生滚动条**；
  3. 否则同步读取 `workbench-sessions/<cwd-hash>.json`（无缓存时显示项目名与“加载中…”），构建 `WorkbenchChrome` 并写入 `frame.fullscreenChrome.set(chrome)`；
  4. setup wizard 之后，`main.ts` 调用 `installWorkbench(mode)`：
     - 核对真实设置 `fork.workbench.enabled` 并在与缓存不一致时回写 `workbench.json`（同时通过 `listen` 监听 `/settings` 修改即时回写）；
     - 若真实设置为 `false`（例如刚通过 `omp config set` 关闭的首次启动），执行 `mode.frame.fullscreenChrome.set(undefined)` 卸载 chrome 且不注册拦截器；
     - 若为 `true`，通过 `rebind` 注入真实 `SidebarDeps`（`SessionManager.listForPicker`、`sessionDisplayName`、`SessionSearch`、`mode.handleResumeSession`、`mode.handleNewCommand`、`mode.session.isStreaming`、`mode.sessionManager.onSessionNameChanged`），实时列表加载后回写会话缓存。
- **路径 B — 跳过预绘制（如 `--prepaint=off` 或无预绘制场景）**：
  - `InteractiveMode.init()` 自行构造并启动了新的 `AppFrame`（其 `fullscreenChrome` signal 初始为 `undefined`，但已透传给 `TermBackend`）；
  - `installWorkbench(mode)` 检测到未经过预绘制时，按真实 `fork.workbench.enabled` 决定：开启则直接新建绑定好 `SidebarDeps` 的 `WorkbenchChrome` 并调用 `mode.frame.fullscreenChrome.set(chrome)`，已启动的 `TermBackend` 响应式切换布局；关闭则保持 `undefined`。

### 2.5 已确认的产品决策

1. **快捷键不改上游默认键位**：
   - 不修改上游 `app.transcript.previousPrompt`（`alt+pageUp`）、`nextPrompt`（`alt+pageDown`）及 `lineUp`/`lineDown`（`ctrl+up`/`ctrl+down`）的默认定义。
   - fork 仅新增 `fork.workbench.sidebar`（`f2`，阶段 3）和 `fork.workbench.toggle`（`ctrl+n`，阶段 4），并注册进 `/hotkeys` 的 Workbench 分组。
   - 实现完成后，同步协助修改用户本机当前生效的键位配置文件（`~/.omp/agent/keybindings.yml` / `.yaml`，见 §6），将 `ctrl+up`/`ctrl+down` 映射到 `app.transcript.previousPrompt`/`nextPrompt`。
2. **复用上游 `tui.screen`，精简 fork 设置项**：
   - 不再维护 `fork.workbench.autoOpen`；
   - fork 仅保留 `fork.workbench.enabled`（默认 `true`，控制是否启用侧边栏与轮次导航条，并用极简 `workbench.json` 保证禁用后预绘制首帧不闪烁）；
   - `ctrl+n` 在运行时热切换 `frame.screen`（`"fullscreen"` ↔ `"inline"`）；
   - 实现完成后，同步协助确认/配置用户本机 `tui.screen: fullscreen`。
3. **右侧轮次导航条替代上游原生滚动条**：
   - 工作台启用且主列宽度足够（`>= 20` 列）时，使用轮次导航条（滑块 `┃` + 轮次刻度 `━` + 点击跳轮）替代上游 1 列原生滚动条；
   - 工作台禁用或窄屏时自动回退上游 `tui.scrollbar`。
4. **保持上游默认 `drag`（`?1002h`）鼠标上报，不保留导航条悬停提示**：
   - 上游 `v19.4.0` 全屏默认使用 `drag`（仅按下/拖动/滚轮上报），不开启 `any`（`?1003h`）移动上报，避免 SSH 弱网包排队和笔记本客户端无谓唤醒；
   - 去掉悬停后，规避了旧版“覆盖内容区最后一行”和“鼠标移出终端窗口后提示残留”两个终端限制，并减少 `shell.ts` 鼠标模式改动与 `clearHover` 触点；
   - 查找特定轮次内容由上游原生全文搜索（`alt+/`，`app.transcript.search`）+ 轮次跳转快捷键 + 导航条点击覆盖；该取舍完全可逆，日后需要时可再按需补回。

### 2.6 长程任务稳定性与边界防护

针对长程任务（上千轮对话、海量流式输出、长时间运行）及 `v19.4.0` `TermBackend` 源码审计，明确以下 4 项实现防护（阶段 2/3 测试覆盖）：

1. **轮次索引与静态轨道两级缓存（真正兑现 O(log T + H)）**：
   - **遍历来源与行号对齐**：`TranscriptDocument.#entries` 是私有字段，因此 `FullscreenChromeContext` 直接传入当帧的 `main: readonly UiNode[]`；`turn-index.ts` 遍历 `main` 筛出 `isPrompt(node)`，调用 `doc.entry(node)` 取目标行号 **`entry.top + entry.lead`**（跳过上方分隔空行，精准对齐提示词正文首行）。
   - **一级缓存（按 `doc` 引用）**：缓存有序 `turnRows: readonly number[]`，仅当 `doc` 实例变化（增删块、块高度变化或换宽）时重算一次。
   - **二级缓存（按 `(doc, railHeight)`）**：缓存静态轨道刻度集合（`tickRows: ReadonlySet<number>` / 静态轨道行映射）；每帧渲染只按 `railHeight`（~40～60 行）绘制滑块 `[viewTop..viewBottom]`、查表叠加静态刻度、并用二分查找定位当前轮次 `current`（高亮为 `accent`），每帧不再遍历全量轮次。点击 `nearestTurn` 同样复用有序 `turnRows` / 缓存轨道。
2. **`backend.ts` 隐蔽分支与视觉隔离**：
   - 全文搜索栏（`alt+/`）：`search.bar(mainWidth, room)` 按主列宽度渲染，并统一走 `leftCols` 光标偏移与 `compose`，避免超宽换行花屏或侧边栏闪灭；
   - 超高 `dock` 裁剪：`chrome.compose` 放在 `rows.splice(0, over)` 之后，且 `transcriptRows = Math.max(0, room - over)`；
   - SGR 样式隔离：横向拼接侧边栏、分隔线、主列、导航条时，每段末尾确保 `\x1b[0m` 重置，防止高亮反色泄漏到相邻列；
   - 已知限制：若终端启用了 Kitty 2x 大标题（`tui.textSizing`）或内联 Sixel/Kitty 图片，在左侧插列可能影响依赖绝对列号的图形定位序列，首版不为此引入额外复杂逻辑，按需后续适配。
3. **长对话下切换侧边栏宽度的一次性重排预期**：`mainWidth` 变化（如在几千轮的长会话里手动按 `f2` 开关侧边栏，或拖终端跨过 100 列阈值）会触发上游 `TermBackend.#document(width)` 按新宽度重建 `TranscriptIndex`（与直接 resize 终端窗口代价相同）；保持宽度不变时，无论运行多久每帧仍只渲染和拼接视口内的屏幕行数。
4. **侧边栏后台刷新节制与运行中保护**：延续单飞锁（同一时间只跑一个 `listForPicker` 扫描）、侧边栏收起时不扫描磁盘、结果未变不触发 `requestRender`、以及 `isStreaming` 期间切换/新建走 3 秒二次确认。

---

## 3. 代码布局与上游触点

### 3.1 上游触点（共 12 处，约 ~75 行）

| # | 上游文件（`v19.4.0`） | 改动内容（带 `// Fork:` 注释） | 预估行数 | 冲突风险 |
|---|---|---|---|---|
| 1 | `packages/tui/src/term/backend.ts` | `TermBackendOptions` 加 `fullscreenChrome?: Accessor<FullscreenChrome \| undefined>`；`#composeSession`（含 `search.bar` 分支与超高 `dock` 裁剪后）响应式读取 chrome、应用 `leftCols`/`rightCols`、偏移 `cursor`/`hits` 并调用 `compose`；`#searchInput` 滚轮判定限定主列列范围；`#onMouse` 整屏坐标（`cover`/`hits`/`chrome`）与主列坐标（`TranscriptPointer`）分离 | ~35 | 中 |
| 2 | `packages/tui/src/host.ts` | `HostOptions` 增加并透传 `fullscreenChrome` | ~3 | 低 |
| 3 | `packages/coding-agent/src/ui/shell/shell.ts` | `ShellStartOptions` 透传 `fullscreenChrome`（保持上游默认 `drag` 鼠标跟踪，零鼠标逻辑改动） | ~3 | 低 |
| 4 | `packages/coding-agent/src/modes/interactive/frame.tsx` | `AppFrame` 持有 `readonly fullscreenChrome: Signal<FullscreenChrome \| undefined>` 并在 `start()` 始终透传 | ~4 | 低 |
| 5 | `packages/coding-agent/src/modes/interactive-mode.ts` | 新增 1 行只读 getter `get frame(): AppFrame` | ~3 | 低 |
| 6 | `packages/coding-agent/src/modes/startup-composer.ts` | `startFrame` 中 `frame.start(...)` 前调用 `openStartupWorkbench(frame, cwd)`，+1 import | ~3 | 低 |
| 7 | `packages/coding-agent/src/main.ts` | setup wizard 后调用 `installWorkbench(mode)`，+1 import | ~3 | 中 |
| 8 | `packages/coding-agent/src/config/keybindings/app-keybindings.ts` | `KEYBINDINGS` 展开 `...FORK_KEYBINDINGS`，+1 import | ~3 | 低 |
| 9 | `packages/coding-agent/src/config/all-settings.ts` | `DOMAINS` 中 `titleSettings` 后加 `forkWorkbenchSettings`，+1 import | ~3 | 低 |
| 10 | `packages/coding-agent/src/ui/keys/hotkeys.ts` | `hotkeyGroups` 返回前追加 `forkHotkeyGroup(keybindings)`，+1 import | ~3 | 低 |
| 11 | `packages/coding-agent/src/cli/build-service.ts` + `test/cli/build-service.test.ts` | `buildServiceUrl(product)` 调用 `forkBuildServiceDefault(product)`，`fetchBuild` 传入 `product`；测试改显式源 | ~12 | 低 |
| 12 | `AGENTS.md` | 末尾保留“Fork 改造”章节 | 0 | 低 |

### 3.2 Fork 自有代码布局与改动规模预估

```text
packages/tui/src/fork/workbench/
├── index.ts        # barrel export + 顶部依赖的上游 API 清单
├── chrome.ts       # FullscreenChrome 接口 + WorkbenchChrome 组合器（~220 行）
├── layout.ts       # 列宽计算、窄终端自动收起、区域命中（~90 行，复用改造）
├── turn-index.ts   # 基于 TranscriptDocument + isPrompt 提取轮次行号（~35 行）
├── rail.ts         # 轮次→行映射、轨道绘制、点击最近轮次（~60 行，基本原样复用）
└── sidebar.ts      # SessionSidebar 状态机与渲染（~320 行，复用核心逻辑适配新 API）

packages/coding-agent/src/fork/
├── build-service.ts       # 按产品选择默认构建源（6 行，原样保留）
├── keybindings.ts         # fork.workbench.toggle / sidebar 键位定义（~25 行）
├── hotkeys.ts             # /hotkeys 的 Workbench 分组（~40 行）
├── workbench-settings.ts  # fork.workbench.enabled 设置项（~25 行）
├── workbench-startup.ts   # openStartupWorkbench / takeStartupWorkbench + 侧边栏缓存（~120 行）
└── workbench.ts           # installWorkbench(mode)：rebind deps、刷新策略、键盘拦截（~160 行）
```

- **删除旧文件**：`packages/tui/src/fork/workbench/shell.ts`（-919 行）、`selection.ts`（-182 行）、旧 `packages/tui/src/fork/{keybindings,hotkeys}.ts` 及旧 TUI 测试（共删除约 **-2200 行**）。
- **新增/改造规模预估**：
  - 上游触点：约 **75 行**（12 处小接口点，隐性依赖从旧版 23 项降至 ~8 项）；
  - Fork 实现代码：约 **1100 行**（比旧版 ~2100 行缩减近半）；
  - Fork 测试代码：约 **750 行**（覆盖真实 `TermBackend` 双坐标路由、静态轨道缓存、侧边栏、双路径启动挂载、热键与构建源路由）。

---

## 4. 分阶段实现规划

全程在基于 `origin/custom` 创建的本地迁移分支 `migrate/v19.4.0` 推进，每完成一个阶段先验证并按 Conventional Commits 提交；全部阶段验收通过后将本地 `custom` 指向 `migrate/v19.4.0` 再执行普通 `git push`（对远端 `origin/custom` 严格 fast-forward 追加，不 force push）。

### 阶段 1：基线合并 `v19.4.0`、保留构建源路由与清理旧外壳

- **改动点**：
  1. 建分支并保留方案文档（本地 `custom` 含未推送提交 `7b5cc0ca19` 且与 `origin/custom` 分叉，不直接 `git pull`）：
     - 先备份/暂存工作区里的 [docs/fork/README.md](../README.md) 与 [docs/fork/v19-migration/workbench-v2-plan.md](workbench-v2-plan.md) 最新内容；
     - 从远端基线建迁移分支：`git checkout -b migrate/v19.4.0 origin/custom`；
     - 将上述两份文档的最新内容写入并提交到 `migrate/v19.4.0`；
  2. 核对 npm 上 `@oh-my-pi/pi-natives-linux-x64@19.4.0` 可用；
  3. 执行 `git merge --no-ff -m "chore(fork): merge upstream v19.4.0" v19.4.0`；
  4. 解决冲突：
     - 保留 `build-service.ts` 按产品路由触点与 `fork-build-service.test.ts`，适配 `test/cli/build-service.test.ts`；
     - 保留 `AGENTS.md` 末尾 Fork 章节；
     - `bun.lock` 取上游版本并运行 `bun install`；
     - 移除所有失效的旧 TUI 触点（已删除的 `tui.ts` / `app-keybindings.ts` / `hotkeys-markdown.ts` / `issue-9597` 测试，以及旧 `main.ts` / `startup-composer.ts` / `all-settings.ts` 接入点）与旧 `fork/workbench*` 代码；
  5. 从 npm 下载 `19.4.0` 版 `.node` native 插件到 `packages/natives/native/`。
- **实现需求**：迁移分支干净升级至 `v19.4.0` 基线，构建源路由与 ABKit 下载路径无回归，上游原生全屏模式可用。
- **验收条件**：
  - `packages/tui` 和 `packages/coding-agent` 分别通过 `bun run check`；
  - `packages/coding-agent` 运行 `bun test test/fork-build-service.test.ts test/cli/build-service.test.ts test/cli/update-cli.test.ts test/tools/browser-webkit-install.test.ts` 全部通过；
  - 本地源码启动 `omp` 并启用 `tui.screen: fullscreen`，确认上游原生全屏、滚轮、拖选复制正常。

### 阶段 2：`FullscreenChrome` 底座与右侧轮次导航条（Turn Rail）

- **改动点**：
  1. 新增/重构 `packages/tui/src/fork/workbench/{index,chrome,layout,turn-index,rail}.ts`，实现 `FullscreenChrome`、`main + doc.entry(node)`（`entry.top + entry.lead`）轮次提取及 `(doc, railHeight)` 两级静态轨道缓存；
  2. 接入上游触点 #1～#4（`backend.ts`、`host.ts`、`shell.ts`、`frame.tsx`），全链路透传响应式 `Accessor<FullscreenChrome | undefined>`，落实整屏坐标（`cover`/`hits`/`chrome`）与主列坐标（`TranscriptPointer`）分离及 `#searchInput` 主列滚轮边界；
  3. 编写 `packages/tui/test/fork-workbench-chrome.test.tsx` 与 `packages/tui/test/fork-workbench-turns.test.ts`（通过真实 `TermBackend` 注入鼠标事件）。
- **实现需求**：
  - 全屏模式下右侧渲染轮次导航条并自动隐藏上游原生 1 列滚动条；动态将 `fullscreenChrome` signal 置为 `undefined` 时自动恢复原生滚动条；
  - 真实提示词在导航条上标出刻度（合成消息不计入），点击跳轮精准对齐 `entry.top + entry.lead`；同 `doc` 同高度连续帧渲染不重复遍历轮次；
  - 非零 `leftCols` 下主列 widget/链接点击、跨栏拖选、硬件光标、`alt+/` 搜索栏、超高 `dock` 裁剪、弹窗遮挡与搜索态滚轮归属全部正确。
- **验收条件**：
  - `packages/tui` 下 `bun run check` 通过；
  - `bun test test/fork-workbench-chrome.test.tsx test/fork-workbench-turns.test.ts test/term/fullscreen-screen.test.tsx` 全部通过；
  - 真实 `TermBackend` 测试明确验证：
    - 非零 `leftCols` 下主列 widget/链接点击命中精确（无双重偏移）、硬件光标 `col` 偏移正确；
    - 主列拖选并跨入左右栏时选区文本精确且不中断；
    - 弹窗（modal / non-modal overlay）覆盖侧栏或主列时点击优先归弹窗、不穿透 chrome、不退回 normal buffer；
    - `alt+/` 搜索打开时：搜索栏按 `mainWidth` 渲染且光标对齐、主列滚轮归搜索、侧栏滚轮归侧栏、导航条点击不破坏搜索锚点；
    - 超高 `dock` 裁剪后导航条行映射不错位；
    - 长会话中同一 `(doc, railHeight)` 连续多帧静态刻度不重算，换宽或增块后刻度和点击目标同步更新，且跳转落点为 `entry.top + entry.lead`。

### 阶段 3：左侧会话侧边栏、预绘制与双路径挂载、`f2` 键位与键盘归属

- **改动点**：
  1. 适配 `packages/tui/src/fork/workbench/sidebar.ts` 到新 `Theme` / `width.ts` 工具，注入过滤匹配器（由 coding-agent 接入 `SessionSearch`），保留 VS16 清理、修改时间倒序、新会话占位、运行中 spinner 与 3 秒二次确认；
  2. 将 `SessionSidebar` 接入 `WorkbenchChrome`（`< 100` 列自动收起、主列 `< 40` 列不显示、左侧栏单击切换与滚轮滚动、点击主列或隐藏时清除侧栏焦点）；
  3. 新增 `packages/coding-agent/src/fork/keybindings.ts`（先注册 `fork.workbench.sidebar` = `f2`）并接入触点 #8（`app-keybindings.ts`）；
  4. 实现 `packages/coding-agent/src/fork/workbench-startup.ts`（含 `workbench-sessions/` 与 `workbench.json` 读取）与 `workbench.ts`（支持预绘制 `rebind`、跳过预绘制直接挂载、以及 §2.3 的完整键盘归属规则），接入触点 #5～#7（`interactive-mode.ts`、`startup-composer.ts`、`main.ts`）；
  5. 编写 `packages/tui/test/fork-workbench-sidebar.test.ts` 与 `packages/coding-agent/test/fork-workbench.test.ts`。
- **实现需求**：
  - 宽终端左侧常驻当前项目会话列表，预绘制首帧展示缓存列表，接管后无缝更新；`--prepaint=off` 等跳过预绘制路径同样在 `installWorkbench` 后通过响应式 signal 正常显示；
  - `f2` 聚焦/展开/收起侧边栏；单击或回车切换会话、`/` 过滤、`n` 新建、`Esc` 归还焦点；运行中切换/新建走 3 秒二次确认；
  - 键盘归属严格遵守：overlay/搜索打开时让出按键并失焦，点击主列、缩窄自动隐藏或切出全屏时自动失焦；
  - `enabled: false` 缓存生效时预绘制首帧不出现侧栏，且保留上游原生全屏与滚动条。
- **验收条件**：
  - `packages/tui` 和 `packages/coding-agent` 下 `bun run check` 通过；
  - `packages/tui`: `bun test test/fork-workbench` 全绿；
  - `packages/coding-agent`: `bun test test/fork-workbench.test.ts test/fullscreen-screen.test.tsx test/startup-composer.test.ts` 全绿；
  - 测试明确覆盖：排序与当前标记、运行中二次确认、`/` 过滤、`n` 新建、窄终端自动收起与 `f2` 覆盖、overlay/搜索/主列点击触发失焦、**三条启动路径（预绘制接管、跳过预绘制、`enabled: false` 首帧无侧栏且保留上游原生全屏）**。

### 阶段 4：`ctrl+n`、设置面板、`/hotkeys`、文档同步与发布验收

- **改动点**：
  1. 在 `packages/coding-agent/src/fork/keybindings.ts` 补充 `fork.workbench.toggle`（`ctrl+n`），实现 `hotkeys.ts` 与 `workbench-settings.ts`（注册 `fork.workbench.enabled` 并在变更时回写 `workbench.json`）；
  2. 接入触点 #9～#10（`all-settings.ts`、`hotkeys.ts`），在 `workbench.ts` 接入 `ctrl+n` 热切 `frame.screen` 与真实设置检查/卸载；
  3. 编写 `packages/coding-agent/test/fork-workbench-hotkeys.test.ts`，扩充 `fork-workbench.test.ts` 覆盖 `fork.workbench.enabled` 开关、设置回写 `workbench.json` 与 `ctrl+n` 热切；
  4. 同步更新 [docs/fork/README.md](../README.md)（更新基线为 `v19.4.0`、新触点表、隐性依赖与文档索引）；
  5. 协助更新用户本机个人配置（见 §6）；
  6. 真终端全流程手动验收后，确认 `origin/custom` 无新提交（若有新提交则先在迁移分支同步），再将本地 `custom` 直接指向迁移分支（丢弃从未推送过的旧本地分叉提交 `7b5cc0ca19`，文档改动已在 `migrate/v19.4.0` 中完整保留），随后普通推送并清理临时分支：
     - `git branch -f custom migrate/v19.4.0 && git checkout custom`
     - `git push origin custom`（对远端严格 fast-forward，严禁 `--force`）
     - `git branch -d migrate/v19.4.0`
  7. Push 后在 GitHub 禁用上游新增工作流 `.github/workflows/stale.yml`（`v19.1.1..v19.4.0` 新增），待 CI 发布完成后本机执行 `omp update` 验证。
- **实现需求**：`ctrl+n` 热切、设置面板、`/hotkeys`、文档、本机配置与 CI 发布链路全部闭环。
- **验收条件**：
  - `bun run check` 及全部 fork 测试与关联上游测试通过；
  - `omp config list | grep workbench` 正确列出 `fork.workbench.enabled`；
  - `git diff v19.4.0 --stat` 核对上游触点与 `docs/fork/README.md` 100% 一致；
  - 真终端手动验收通过：启动即全屏+侧边栏、中文 IME 光标对齐、鼠标拖选 OSC 52 复制、导航条点击跳轮、侧边栏切换与二次确认、`ctrl+n` 热切内联/全屏、退出后终端恢复正常；
  - `fork-release.yml` 运行成功，`omp update` 更新到新构建。

---

## 5. 依赖的上游 API 清单（v2，显著精简）

| API | 位置（`v19.4.0`） | 用途 |
|---|---|---|
| `TermBackendOptions.fullscreenChrome` / `#composeSession` / `#searchInput` / `#onMouse` | `packages/tui/src/term/backend.ts` | 响应式 chrome 挂载、行合成、整屏/主列双坐标路由与搜索滚轮归属 |
| `TranscriptDocument.entry` / `TranscriptEntry` | `packages/tui/src/term/transcript-document.ts` | 配合 `main` 节点列表按 `entry.top + entry.lead` 提取轮次行号 |
| `Shell.interceptInput` / `Shell.overlays.open` / `AppFrame.screen` | `packages/coding-agent/src/ui/shell/`、`modes/interactive/frame.tsx` | 键盘归属、overlay 让权与 `ctrl+n` 热切全屏/内联 |
| `SessionManager.listForPicker` / `sessionDisplayName` / `onSessionNameChanged` | `packages/coding-agent/src/session/` | 会话列表加载与标题更新刷新 |
| `SessionSearch` / `SessionSelectorEntry` | `packages/coding-agent/src/modes/view-model/overlays/session-selector.ts` | 侧边栏 `/` 过滤排序 |
| `InteractiveMode.handleResumeSession` / `handleNewCommand` / `session.isStreaming` | `packages/coding-agent/src/modes/interactive-mode.ts` | 会话切换、新建与运行中状态判定 |
| `getComposerCacheDbPath` | `packages/utils/src/dirs.ts` | `workbench-sessions/` 与 `workbench.json` 启动缓存目录 |
| `BuildProduct.id` / `buildServiceUrl` / `fetchBuild` | `packages/coding-agent/src/cli/build-service.ts` | 按产品区分 fork 与上游构建源 |

---

## 6. 实施完成后需同步的本机个人配置

由于本次方案采用“不改上游默认键位 + 复用上游 `tui.screen`”的零冲突策略，阶段 4 验收完成后将协助修改本机配置以保持原有操作习惯：

1. **开启默认全屏启动**：确认/设置本机配置中 `tui.screen: fullscreen`（`omp config set tui.screen fullscreen` 或编辑当前生效的 `~/.omp/agent/config.yml` / `config.yaml`）。
2. **恢复 `ctrl+up` / `ctrl+down` 跳轮次快捷键**：`v19` 优先读取 `~/.omp/agent/keybindings.yml`（其次 `.yaml`，旧 `.json` 会被自动迁移回写为 `.yml`，见 `packages/coding-agent/src/config/keybindings/config-file.ts`）。阶段 4 完成后将按本机当前生效的键位文件修改：
   ```yaml
   app.transcript.lineUp:
     - ctrl+shift+up
   app.transcript.lineDown:
     - ctrl+shift+down
   app.transcript.previousPrompt:
     - ctrl+up
     - alt+pageUp
   app.transcript.nextPrompt:
     - ctrl+down
     - alt+pageDown
   ```
