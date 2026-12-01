# omp fork 改造说明

本目录记录这个 fork（`Grosser-Kurfuerst/oh-my-pi`，`custom` 分支）对上游 omp 的改造。`custom` 通过合并上游稳定版 tag 同步，具体基线以最近一次 `chore(fork): merge upstream vX.Y.Z` 提交为准。

> v19 迁移分支已合并 `v19.4.0`，并接入轮次导航条、会话侧栏和 `f2`。设置面板和全屏切换在下一阶段接入。旧工作台与触点见下文，v2 的迁移步骤见 [workbench-v2-plan.md](v19-migration/workbench-v2-plan.md)。

v2 新触点位于 `packages/tui/src/term/backend.ts` 的全屏合成、搜索和鼠标分发，以及 `HostOptions → ShellStartOptions → AppFrame` 的响应式参数透传。后端改动最容易与上游冲突，丢失时会影响栏宽、光标和鼠标命中。导航条依赖 `TranscriptDocument.entry` 的累计行号、分隔行数及上游的真实提示词标记。`testing/terminal.ts` 顺带透传这两个测试参数，以覆盖真实后端。

侧栏由 `startup-composer.ts` 在预绘制时从缓存挂载，`main.ts` 在 setup wizard 后接管或直接安装。`interactive-mode.ts` 提供帧和退出清理入口，`app-keybindings.ts` 注册 `f2`。启动与设置重构可能丢掉挂载，输入顺序改变可能影响侧栏与搜索、弹窗的键盘归属。侧栏读取 `SessionManager.listForPicker().complete`，采用上游会话选择器的 worktree scope 和 `SessionSearch`，切换目录时重新加载。上游 `term/painters/spinner.ts` 放宽公共帧选择函数的上下文类型，使侧栏也能复用终端的旋转间隔和时钟。上游若改变动画配置或时钟接线，需复查侧栏静态与动态标记。

| 文档 | 内容 |
|---|---|
| 本文 | fork 版的使用方法、改造点总览、上游触点、同步上游时可能冲突的地方 |
| [workbench-plan.md](workbench-plan.md) | 全屏工作台的完整方案与迭代记录（v18 / 旧 TUI） |
| [v19-migration/workbench-v2-plan.md](v19-migration/workbench-v2-plan.md) | 升级 `v19.4.0` 与基于 reactive pi-tui 的工作台 v2 迁移方案 |
| [release-ci.md](release-ci.md) | 同步上游与构建发布的 CI 维护、本机 omp 的安装与更新、新机器搭建开发环境 |

### 文档索引

**使用**

| 要做的事 | 看哪里 |
|---|---|
| 安装 fork 版、从官方版切换 | [本文 §0](#0-使用-fork-版-omp)，细节见 [release-ci §5.1](release-ci.md#51-首次从官方版切换到-fork-版) |
| 日常更新、确认装的是 fork 版 | [本文 §0](#0-使用-fork-版-omp)、[release-ci §5.2](release-ci.md#52-日常更新) |
| 回退到官方版或 fork 的上一个构建 | [release-ci §5.3](release-ci.md#53-回退到官方版)、[§5.4](release-ci.md#54-回退到-fork-的上一个构建) |
| 工作台有哪些功能 | [本文 §1.1](#11-全屏工作台) |
| 快捷键和设置项 | [workbench-plan §6](workbench-plan.md#6-快捷键与设置) |
| 和上游行为不一样的地方 | [本文 §5](#5-与上游的行为差异) |

**开发**

| 要做的事 | 看哪里 |
|---|---|
| 新机器搭开发环境 | [release-ci §6.1](release-ci.md#61-新开发环境初始化只做一次)、[§6.2](release-ci.md#62-本地的-native-插件) |
| 日常改代码到发布 | [release-ci §6.3](release-ci.md#63-日常流程) |
| 改造规则（代码放哪、触点怎么加、要登记什么） | [AGENTS.md "Fork 改造"](../../AGENTS.md#fork-改造custom-分支) |
| fork 代码和测试在哪 | [本文 §2](#2-代码布局)、[workbench-plan §4.1](workbench-plan.md#41-新增文件与上游零冲突) |
| 工作台的设计（渲染、焦点、滚动、导航条、选区、侧边栏） | [workbench-plan §3](workbench-plan.md#3-总体架构)、[§5](workbench-plan.md#5-组件设计)、[§7](workbench-plan.md#7-生命周期与边界情况) |
| 测试怎么写 | [workbench-plan §9](workbench-plan.md#9-测试原则) |

**同步上游与 CI 维护**

| 要做的事 | 看哪里 |
|---|---|
| 合并上游冲突 | [release-ci §7.1](release-ci.md#71-合并上游冲突)，触点冲突按[本文 §3](#3-上游触点)处理 |
| 同步上游后检查 | [本文 §6](#6-同步上游检查清单) |
| 上游一改就可能悄悄失效的依赖 | [本文 §4](#4-不冲突但可能悄悄失效的依赖)、[workbench-plan §11](workbench-plan.md#11-依赖的上游-api-清单) |
| CI 做了什么、版本号规则 | [release-ci §2](release-ci.md#2-工作流做了什么)、[§2.1](release-ci.md#21-版本号规则) |
| CI 失败排查、已知问题 | [release-ci §7.2](release-ci.md#72-查看失败原因)、[§7.3](release-ci.md#73-已知问题与原因) |
| 检查整条发布链路 | [release-ci §7.5](release-ci.md#75-健康检查) |
| 坏构建怎么处理 | [release-ci §7.6](release-ci.md#76-坏构建怎么处理) |
| 修改工作流 | [release-ci §7.7](release-ci.md#77-修改工作流) |
| 仓库配置、PAT 到期 | [release-ci §3](release-ci.md#3-仓库配置已完成换机器或重建-fork-时参考) |
| 维护禁止事项 | [release-ci §8](release-ci.md#8-维护规则) |

**进度**

| 要看的内容 | 看哪里 |
|---|---|
| 当前进度和待办 | [本文 §7](#7-当前进度) |
| 各阶段的验收清单和实施记录 | [workbench-plan §8](workbench-plan.md#8-分阶段迭代规划) |
| `v19.4.0` 升级与工作台 v2 重构方案 | [v19-migration/workbench-v2-plan.md](v19-migration/workbench-v2-plan.md) |
| 暂不实施的多会话并行 | [workbench-plan 附录 B](workbench-plan.md#附录-b多会话并行暂不纳入) |

## 0. 使用 fork 版 omp

fork 版只提供 linux-x64 的独立二进制，由 CI 自动构建，发布在本仓库的 Releases。

**新机器直接安装**：

```bash
curl -fL -o ~/.local/bin/omp https://github.com/Grosser-Kurfuerst/oh-my-pi/releases/latest/download/omp-linux-x64
```

```bash
chmod +x ~/.local/bin/omp
```

**已装官方版时切换**（先备份官方版，方便回退）：

```bash
cp ~/.local/bin/omp ~/.local/bin/omp.official
```

```bash
PI_BUILD_URL=https://raw.githubusercontent.com/Grosser-Kurfuerst/oh-my-pi/build-index omp update
```

提示 `Already up to date` 时加 `--force`。装好后 fork 版内置了更新地址，以后不需要 `PI_BUILD_URL`。

**日常更新**：和官方版一样，启动时会提示有新版，执行 `omp update`。上游发新版和 fork 自己改代码都会发布更高的版本号；只改 fork 代码的构建版本号形如 `18.12.6-kf.3`（规则见 [release-ci.md §2.1](release-ci.md)）。刚发布的构建可能要几分钟后才检测得到。

**确认装的是 fork 版**：`omp --version` 带 `-kf.N` 的一定是 fork 版；版本号和上游相同时，比对 `sha256sum ~/.local/bin/omp` 和[索引](https://raw.githubusercontent.com/Grosser-Kurfuerst/oh-my-pi/build-index/api/products/omp/latest/linux-x86_64)里的 `sha256`。

**回退**：

- 回到官方版：`cp ~/.local/bin/omp.official ~/.local/bin/omp`，或者执行 `PI_BUILD_URL=https://build.stencil.so omp update --force`。
- 回到 fork 的上一个构建：见 [release-ci.md §5.4](release-ci.md)。

注意：

- 不要用 `omp update --canary`，fork 只发布稳定版。
- 更新后要重启正在运行的 omp。
- 从源码目录运行的 omp 不会提示更新。

## 1. 改造点

### 1.1 全屏工作台

常驻的全屏覆盖层（`WorkbenchShell`），启动第一帧即打开，`ctrl+n` 隐藏或重新打开。

- **M1 外壳骨架**：对话内容在上方滚动，编辑器和状态行固定在底部；鼠标滚轮滚动内容区。
- **M2 轮次跳转**：右侧导航条，`ctrl+up` / `ctrl+down` 跳到上一个或下一个提问；内容区下方有未读行时显示"下方还有 N 行 点击回到底部"。
- **M3 鼠标选择与复制**：拖选文字，松开后复制到剪贴板。
- **M3 之后**：默认打开、移除阅读模式、启动预绘制时就进入全屏，鼠标上报在切到 raw 输入时打开。
- **M4 会话侧边栏**：左侧列出当前项目的会话，单击或回车切换，`/` 过滤，`n` 新建；当前回合运行中切换要二次确认。窄于 100 列时自动收起，`f2` 聚焦、收起或展开。启动第一帧就从缓存画出列表。
- **M5 收尾**：设置项 `fork.workbench.enabled`（总开关）、`fork.workbench.autoOpen`（启动即进入），下次启动生效；`/hotkeys` 增加 Workbench 分组。

### 1.2 自动更新指向 fork 的构建

`omp update` 默认从本 fork `build-index` 分支上的静态构建索引安装；ABKit 等其他产品仍使用上游 `build.stencil.so`。显式设置 `PI_BUILD_URL` 会覆盖所有产品的构建源。构建由 [fork-release.yml](../../.github/workflows/fork-release.yml) 自动发布，维护和使用方式见 [release-ci.md](release-ci.md)。

## 2. 代码布局

fork 自有代码都放在 `fork/` 目录，和上游零冲突：

- [packages/tui/src/fork/](../../packages/tui/src/fork/)：快捷键表、`/hotkeys` 分组、外壳及其纯函数模块（布局、轮次索引、导航条、选区）、会话侧边栏；`workbench/index.ts` 顶部有上游 API 依赖清单
- [packages/coding-agent/src/fork/](../../packages/coding-agent/src/fork/)：`installWorkbench`（装配到 InteractiveMode，提供会话列表与切换、读取设置）、`workbench-startup.ts`（预绘制时打开、安装时交接、启动缓存）、`workbench-settings.ts`（设置项）、`build-service.ts`（按产品选择默认构建源）
- 测试：`packages/tui/test/fork-workbench-*.test.ts`、`packages/coding-agent/test/fork-workbench.test.ts`、`packages/coding-agent/test/fork-build-service.test.ts`

## 3. 上游触点

改动上游文件的地方。"近 30 天"是上游 `main` 上该文件的提交数，越高越容易冲突。

| # | 位置 | 改动 | 近 30 天 | 冲突风险 | 丢失后的表现 / 守护 |
|---|---|---|---|---|---|
| ① | [main.ts:737](../../packages/coding-agent/src/main.ts:737) | setup wizard 之后调用 `installWorkbench(mode)`，+1 import | 71 | 中：`runInteractiveMode` 改动频繁，重构后要重新找"`init()` 和首启向导之后"的位置 | 启动外壳不会被接管，只剩编辑器、看不到对话。**没有测试守护**，同步后要手动启动确认 |
| ② | [app-keybindings.ts:97](../../packages/tui/src/app-keybindings.ts:97) | `KEYBINDINGS` 展开 `...FORK_KEYBINDINGS`，+1 import | 8 | 低 | 工作台快捷键全部失效；外壳测试会失败（测试用的 `KeybindingsManager` 基于完整的 `KEYBINDINGS` 表） |
| ⑤ | [startup-composer.ts:87](../../packages/coding-agent/src/modes/startup-composer.ts:87) | `composer.start(...)` 之前调用 `openStartupWorkbench(composer, cwd)`，+1 import | 5 | 低 | 启动先显示约 1 秒内联界面再切全屏；`fork-workbench.test.ts` 启动用例会失败。挪到 `start` 之后也会失败 |
| ③ | [all-settings.ts](../../packages/coding-agent/src/config/all-settings.ts) | `DOMAINS` 中 `titleSettings` 之后加 `forkWorkbenchSettings`，+1 import | 6 | 低：不放数组末尾，上游新增设置域通常追加在末尾（v18.17.0 追加 `spotlightSettings` 时冲突过）；放在 `titleSettings` 之后，fork 项在面板里仍排在 Display 分组最后 | 设置面板和 `omp config` 里看不到这两项；配置文件里的值仍然生效（`fork/workbench.ts` 直接 import 了设置模块）。**没有测试守护**，同步后用 `omp config list \| grep workbench` 确认 |
| ⑥ | [tui.ts:1210](../../packages/tui/src/tui.ts:1210) | 新增只读 getter `inputDeferred` | 67 | 低：纯新增，只有上游改到相邻的 getter 才会冲突 | 上游改名或删掉 `#inputDeferred` 时 `bun run check` 报错 |
| ⑦ | [hotkeys-markdown.ts](../../packages/tui/src/hotkeys-markdown.ts) | `hotkeyGroups` 返回前追加 `forkHotkeyGroup(...)`，+1 import | 5 | 低 | `/hotkeys` 不再列出工作台快捷键；`fork-workbench-hotkeys.test.ts` 会失败 |
| — | [AGENTS.md](../../AGENTS.md) | 末尾加"Fork 改造"一节：少与上游冲突、改造要记进本文 | 3 | 低：加在文件末尾，上游改其他章节不会冲突 | agent 不再知道 fork 的改造规则 |
| — | [build-service.ts](../../packages/coding-agent/src/cli/build-service.ts) | `buildServiceUrl` 接收产品并调用 `forkBuildServiceDefault`，`fetchBuild` 传入产品，+1 import；`DEFAULT_BUILD_URL` 保持上游值。上游测试的指定版本用例改用显式源，fork 默认源由独立测试守护 | 1 | 低 | 丢失接入点会让 `omp update` 装回上游版本；丢失产品参数会让 ABKit 请求 fork 索引；`fork-build-service.test.ts` 守护默认路由和显式源覆盖 |

还改了一个上游测试：[issue-9597-cold-launch-double-clear.test.ts:127](../../packages/coding-agent/test/issue-9597-cold-launch-double-clear.test.ts:127)（近 30 天 4 次）。它检查冷启动只清屏一次；工作台打开期间清屏被推迟，所以断言前先关闭启动外壳（带 `Fork:` 注释）。上游改这个测试时会冲突，保留这几行即可。

方案里预留、尚未实施的触点：④ `tui.ts` 的 `wantAlt` 判断（非全屏弹窗叠在外壳上时的闪烁，目前未处理）。编号沿用 [workbench-plan.md §4.2](workbench-plan.md)。

## 4. 不冲突但可能悄悄失效的依赖

以下上游行为没有文本冲突，但上游一改，外壳就可能出错。完整清单见 [workbench-plan.md §11](workbench-plan.md)，最容易出问题的是：

- **渲染树结构**：外壳只读 `ui.children`，不改动它：用 `instanceof TranscriptContainer` 找到对话区，之前的根节点并入内容区，之后的固定在底部。根节点由 InteractiveMode 的 `setRuntimeChildren` 挂载，上游调整顺序或给对话区再包一层，布局就会错乱。
- **覆盖层与 alt screen**：TUI 只看最顶层覆盖层是否 `fullscreen`，并且每帧重读它的 `mouseTracking`。外壳打开期间清屏会被推迟到退出 alt screen 时执行。
- **焦点归还**：上层覆盖层关闭后，焦点先回到外壳，外壳再转交给编辑器区里它记下的组件。外壳只在自己位于最上层时记录，否则会记下上层覆盖层的内部组件（例如 `/providers` 向导里的登录框），关闭后按键全被它吞掉，连 `ctrl+c` 都失效。外壳靠 `ui.overlayStack`、`setFocus` 的持键覆盖层转发和 `OverlayFocusOwner` 判断归属，上游改动这些时要重新确认。
- **输入路由**：外壳的输入监听器排在上游监听器之前；上游的 `ctrl+o`、`ctrl+t` 等在有覆盖层时让出按键，由外壳代为执行。上游改变这种让出行为，这些按键可能失效或被执行两次。
- **对话组件**：`TranscriptContainer` 的 `blockStates`、对话块的 `setTranscriptAllocation`、`UserMessageComponent` 等提问组件（轮次识别）、`stripPromptZones`。
- **启动预绘制**：`beginStartupComposer` 的 `deferInput` 启动、`enableInput()` 的调用时机、`ComposerLease.adopt()`。
- **会话侧边栏**：`SessionManager.listForPicker`（侧边栏取它的 `complete`，即完整扫描；首批 `sessions` 只含已索引标题的会话。v18.16.0 曾把返回值从数组改成这个结构）、`sessionDisplayName`、`rankSessionSearchMatches`，以及 InteractiveMode 的 `handleResumeSession`、`handleNewCommand`、`session.isStreaming`。签名变化 `bun run check` 能发现；行为变化（例如切换时不再中止当前回合）发现不了。
- **spinner 时钟**：侧边栏运行中标记的帧取自 `spinner-clock.ts` 的 `sharedSpinnerFrame`（v18.17.0 删掉了原来用的 `SPINNER_ADVANCE_MS`）。外壳传给对话块的动画帧 `tick` 按固定 80ms（`ANIMATION_TICK_MS`）计算，与上游 [composer.ts:465](../../packages/tui/src/prompt/composer.ts:465) 一致；上游改那里时外壳要跟着改。
- **构建服务产品路由**：v18.19.0 起 `fetchBuild` 也用于下载 ABKit，依赖 `BuildProduct.id` 和产品参数传递；仅 `omp` 默认走 fork 索引。上游改变产品标识或绕过 `buildServiceUrl` 时，需要重新确认更新检查、指定版本安装和浏览器引擎下载的地址。

## 5. 与上游的行为差异

- 启动第一帧就是全屏工作台；`ctrl+n` 可回到上游的内联界面。`fork.workbench.autoOpen: false` 启动停在内联界面，`fork.workbench.enabled: false` 完全不装工作台（都是下次启动生效）。
- 侧边栏的会话列表按项目缓存在同目录的 `workbench-sessions/`，启动第一帧就画出来（先按新会话显示），接管后换成实时列表。
- 侧边栏显示会话名时去掉 emoji 变体选择符 `U+FE0F`：`🛰️` 这类默认文字样式的图标带上它会被算成 2 列，不少终端只占 1 列，整行右侧会错位。代价是图标在严格按规范显示的终端里可能变成单色。
- 预绘制早于设置加载，是否打开取自 `composer.db` 同目录的 `workbench.json`（默认 `~/.omp/agent/cache/`）。在 `/settings` 里改会立即回写；用 `omp config set` 或手动编辑配置文件改后的第一次启动可能先全屏再退回，之后正常。项目级设置不同的两个项目交替启动时每次都会这样。
- 工作台一直开到退出时，启动时的清屏不会执行，终端保留打开 omp 之前的回滚内容（和 vim、less 一样）。
- 进入全屏到切到 raw 输入之间约 0.4 秒，滚轮在部分终端会变成方向键。
- 工作台打开时不能用终端原生搜索和选择（Tabby 按住 Shift、Mac 按住 Option 可绕过）。
- `omp update` 安装 fork 的构建。只改 fork 代码的构建版本号为 `<下一个 patch>-kf.N`（如 `18.12.6-kf.3`），`omp --version` 也显示这个，规则见 [release-ci.md §2.1](release-ci.md)。

## 6. 同步上游检查清单

1. CI 自动合并上游的稳定版 tag。在本地执行 `git pull && git fetch upstream`：前者拿到合并提交，后者更新 `upstream/main`。根目录 `bun check` 和 VS Code 都以它和 `custom` 的合并基判断分支改了什么，它落后于已合并的 tag 时会混进上游的改动。合并冲突时在本地合并，按第 3 节处理触点冲突（流程见 [release-ci.md §7.1](release-ci.md)）。
2. 按 [release-ci.md §6.2](release-ci.md) 换上新版本的 native 插件（否则第 3 步的测试会报插件版本不符），然后在 `packages/tui` 和 `packages/coding-agent` 下分别运行 `bun run check`。
3. 运行 fork 相关测试：
   - `packages/tui`：`bun test test/fork-workbench`
   - `packages/coding-agent`：`bun test test/fork-workbench.test.ts test/issue-9597-cold-launch-double-clear.test.ts test/startup-composer test/fork-build-service.test.ts test/cli/build-service.test.ts test/cli/update-cli.test.ts test/tools/browser-webkit-install.test.ts`
4. 手动启动 omp，确认：
   - 第一帧就是全屏，能看到对话内容（触点 ① 没有测试守护）；
   - 滚轮能滚动，`ctrl+n` 能切换；
   - 宽终端左侧有会话列表，单击能切换会话；
   - 退出后终端恢复正常。
5. 第 4 节的依赖如有变化，对照 [workbench-plan.md §11](workbench-plan.md) 修复。

## 7. 当前进度

- M1～M5 都已实施并合入 `custom`，已发布在 fork 的构建里。
- 待手动验收：M4 侧边栏、M5 设置项和 `/hotkeys`、M1～M4 回归，清单见 [workbench-plan.md §8](workbench-plan.md) 中未勾选的项。
- 同步上游 v18.16.0 后修过两个问题：侧边栏一直显示"会话列表加载失败"（上游改了 `listForPicker` 的返回值，见第 4 节）；从 `/providers` 的登录框退出后按键全部失效（见第 4 节"焦点归还"）。两者都有回归测试。
- 同步上游 v18.18.0（含 v18.17.0）：`all-settings.ts` 的 `DOMAINS` 末尾冲突，fork 项改放到 `titleSettings` 之后（触点 ③）；侧边栏改用上游的共享 spinner 时钟（见第 4 节）。
- 同步上游 v18.19.0：解决 `build-service.test.ts` 的导入冲突；构建源改为按产品选择，避免新增的 ABKit 下载误用仅发布 omp 的 fork 索引。
- 未实施：触点 ④（非全屏弹窗叠在外壳上时的闪烁）、附录 B 的多会话并行。
