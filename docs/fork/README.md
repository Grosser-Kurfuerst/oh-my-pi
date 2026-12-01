# omp fork 改造说明

本目录记录 `Grosser-Kurfuerst/oh-my-pi` 的 `custom` 分支对上游 omp 的改造。当前工作台 v2 基于上游 **`v19.4.0`**，后续基线以最近一次 `chore(fork): merge upstream vX.Y.Z` 提交为准。

- [workbench-v2-plan.md](v19-migration/workbench-v2-plan.md) — v19 升级、工作台 v2 架构、分阶段验收与本机配置
- [release-ci.md](release-ci.md) — 同步上游、构建发布、安装更新与开发环境
- [workbench-plan.md](workbench-plan.md) — v18 旧工作台的方案与迭代记录

### 文档索引

**使用**

| 要做的事 | 看哪里 |
|---|---|
| 安装 fork 版、从官方版切换 | [本文 §0](#0-使用-fork-版-omp)，细节见 [release-ci §5.1](release-ci.md#51-首次从官方版切换到-fork-版) |
| 日常更新、确认装的是 fork 版 | [本文 §0](#0-使用-fork-版-omp)、[release-ci §5.2](release-ci.md#52-日常更新) |
| 回退到官方版或 fork 的上一个构建 | [release-ci §5.3](release-ci.md#53-回退到官方版)、[§5.4](release-ci.md#54-回退到-fork-的上一个构建) |
| 工作台有哪些功能 | [本文 §1.1](#11-全屏工作台) |
| 快捷键和设置项 | [本文 §1.1](#11-全屏工作台) |
| 和上游行为不一样的地方 | [本文 §5](#5-与上游的行为差异) |

**开发**

| 要做的事 | 看哪里 |
|---|---|
| 新机器搭开发环境 | [release-ci §6.1](release-ci.md#61-新开发环境初始化只做一次)、[§6.2](release-ci.md#62-本地的-native-插件) |
| 日常改代码到发布 | [release-ci §6.3](release-ci.md#63-日常流程) |
| 改造规则（代码放哪、触点怎么加、要登记什么） | [AGENTS.md "Fork 改造"](../../AGENTS.md#fork-改造custom-分支) |
| fork 代码和测试在哪 | [本文 §2](#2-代码布局) |
| 工作台的设计（渲染、焦点、滚动、导航条、选区、侧边栏） | [workbench-v2-plan §2](v19-migration/workbench-v2-plan.md#2-总体架构设计) |
| 测试怎么写 | [本文 §6](#6-同步上游检查清单) |

**同步上游与 CI 维护**

| 要做的事 | 看哪里 |
|---|---|
| 合并上游冲突 | [release-ci §7.1](release-ci.md#71-合并上游冲突)，触点冲突按[本文 §3](#3-上游触点)处理 |
| 同步上游后检查 | [本文 §6](#6-同步上游检查清单) |
| 上游一改就可能悄悄失效的依赖 | [本文 §4](#4-不冲突但可能悄悄失效的依赖) |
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
| 各阶段的验收清单和实施记录 | [workbench-v2-plan §4](v19-migration/workbench-v2-plan.md#4-分阶段实现规划) |
| `v19.4.0` 升级与工作台 v2 重构方案 | [v19-migration/workbench-v2-plan.md](v19-migration/workbench-v2-plan.md) |
| 暂不实施的多会话并行 | [workbench-plan 附录 B](workbench-plan.md#附录-b多会话并行暂不纳入) |

## 0. 使用 fork 版 omp

fork 版只提供 linux-x64 的独立二进制，由 CI 自动构建，发布在本仓库的 Releases。

新机器可以直接安装。

```bash
curl -fL -o ~/.local/bin/omp https://github.com/Grosser-Kurfuerst/oh-my-pi/releases/latest/download/omp-linux-x64
```

```bash
chmod +x ~/.local/bin/omp
```

已装官方版时，先备份官方版再切换。

```bash
cp ~/.local/bin/omp ~/.local/bin/omp.official
```

```bash
PI_BUILD_URL=https://raw.githubusercontent.com/Grosser-Kurfuerst/oh-my-pi/build-index omp update
```

提示 `Already up to date` 时加 `--force`。装好后 fork 版内置了更新地址，以后不需要 `PI_BUILD_URL`。

日常使用时，启动时会提示有新版，执行 `omp update`。上游发新版和 fork 自己改代码都会发布更高的版本号；只改 fork 代码的构建版本号形如 `18.12.6-kf.3`（规则见 [release-ci.md §2.1](release-ci.md)）。刚发布的构建可能要几分钟后才检测得到。

`omp --version` 带 `-kf.N` 的一定是 fork 版；版本号和上游相同时，比对 `sha256sum ~/.local/bin/omp` 和[索引](https://raw.githubusercontent.com/Grosser-Kurfuerst/oh-my-pi/build-index/api/products/omp/latest/linux-x86_64)里的 `sha256`。

**回退方式**

- 回到官方版：`cp ~/.local/bin/omp.official ~/.local/bin/omp`，或者执行 `PI_BUILD_URL=https://build.stencil.so omp update --force`。
- 回到 fork 的上一个构建：见 [release-ci.md §5.4](release-ci.md)。

- 不要用 `omp update --canary`，fork 只发布稳定版。
- 更新后要重启正在运行的 omp。
- 从源码目录运行的 omp 不会提示更新。

## 1. 改造点

### 1.1 全屏工作台

工作台在上游 `tui.screen: fullscreen` 的主列两侧添加会话侧栏和轮次导航条，复用上游对话区、输入框、搜索和选区。

- 右侧导航条标出用户提示词所在轮次，点击刻度附近跳到对应提示词。默认 `alt+pageUp` / `alt+pageDown` 也能跳轮，`alt+/` 搜索全文。
- 左侧显示当前项目的会话，单击或回车切换，`/` 过滤，`n` 新建。回合运行中需在 3 秒内再次确认。100 列以下自动收起，主列宽度允许时可用 `f2` 展开或聚焦，再按一次收起。
- `ctrl+n` 在当前进程内切换全屏和内联，启动模式继续由 `tui.screen` 决定。搜索和弹窗持有键盘时优先处理输入。两项 fork 键位及用户改绑可在 `/hotkeys` 的 Workbench 分组查看。
- `/settings` 的 Appearance → Display → Workbench 对应 `fork.workbench.enabled`，默认开启。关闭立即撤下两侧栏并恢复上游滚动条，保留当前全屏或内联模式。
- 预绘制可从缓存画出首帧会话列表。正式会话接管后，会显示实时列表；关闭预绘制时，初始化完成后在现有帧上装配工作台。

### 1.2 自动更新指向 fork 的构建

`omp update` 默认从本 fork `build-index` 分支上的静态索引安装，ABKit 等其他产品使用上游 `build.stencil.so`。显式设置 `PI_BUILD_URL` 可覆盖构建源。发布由 [fork-release.yml](../../.github/workflows/fork-release.yml) 自动执行，流程见 [release-ci.md](release-ci.md)。

## 2. 代码布局

- [packages/tui/src/fork/workbench/](../../packages/tui/src/fork/workbench/) — 全屏栏位合成、轮次索引和轨道、会话侧栏状态与渲染。
- [packages/coding-agent/src/fork/](../../packages/coding-agent/src/fork/) — 启动缓存、实时会话装配、设置、键位、快捷键参考和构建源。
- [packages/tui/test/](../../packages/tui/test/) · [packages/coding-agent/test/](../../packages/coding-agent/test/) — fork 测试文件以 `fork-workbench` 或 `fork-build-service` 开头。

## 3. 上游触点

| 位置 | 改动 | 冲突风险和丢失后的表现 |
|---|---|---|
| [packages/tui/src/term/backend.ts](../../packages/tui/src/term/backend.ts) | 读取可选 chrome，按主列宽度渲染并平移光标、命中区，按整屏与主列坐标分发鼠标和搜索 | 中。全屏布局、搜索或覆盖层重构会影响宽度、命中、拖选和光标 |
| [packages/tui/src/host.ts](../../packages/tui/src/host.ts) · [packages/coding-agent/src/ui/shell/shell.ts](../../packages/coding-agent/src/ui/shell/shell.ts) · [packages/coding-agent/src/modes/interactive/frame.tsx](../../packages/coding-agent/src/modes/interactive/frame.tsx) | AppFrame → Shell → Host → TermBackend 透传响应式 `fullscreenChrome` | 低。断任一层会让已启动的后端忽略挂载和设置切换 |
| [packages/tui/src/term/painters/spinner.ts](../../packages/tui/src/term/painters/spinner.ts) | 让共享帧选择函数接受工作台所需的最小渲染上下文 | 低。改签名或时钟会影响运行中标记和静态动画设置 |
| [packages/tui/src/testing/terminal.ts](../../packages/tui/src/testing/terminal.ts) | 透传 chrome 和提示词判断，供终端测试走生产后端 | 低。测试将无法验证真实布局和按键、鼠标路由 |
| [packages/coding-agent/src/main.ts](../../packages/coding-agent/src/main.ts) · [packages/coding-agent/src/modes/interactive-mode.ts](../../packages/coding-agent/src/modes/interactive-mode.ts) | 让工作台接管运行中的帧并随模式退出清理。初始屏幕取 `tui.screen`，设置变更时仅重读其自身的变化 | 中。安装或清理时机改变会影响挂载、快捷键和缓存更新。无关的显示设置可能覆盖热切状态 |
| [packages/coding-agent/src/modes/startup-composer.ts](../../packages/coding-agent/src/modes/startup-composer.ts) | 启动帧开始前读取并挂载侧栏缓存 | 低。启动首帧丢失缓存列表 |
| [packages/coding-agent/src/config/keybindings/app-keybindings.ts](../../packages/coding-agent/src/config/keybindings/app-keybindings.ts) · [packages/coding-agent/src/ui/keys/hotkeys.ts](../../packages/coding-agent/src/ui/keys/hotkeys.ts) | 注册工作台键位，向 `/hotkeys` 追加 Workbench 分组 | 低。键位或快捷键参考失效 |
| [packages/coding-agent/src/config/all-settings.ts](../../packages/coding-agent/src/config/all-settings.ts) | 在 `titleSettings` 后注册工作台设置域 | 低。设置面板与 `omp config list` 找不到开关 |
| [packages/coding-agent/src/cli/build-service.ts](../../packages/coding-agent/src/cli/build-service.ts) · [packages/coding-agent/test/cli/build-service.test.ts](../../packages/coding-agent/test/cli/build-service.test.ts) | 按产品选择默认构建源，上游用例使用显式地址 | 低。`omp update` 可能更新到上游版本，ABKit 可能请求 fork 索引 |
| [.github/workflows/stale.yml](../../.github/workflows/stale.yml) | 将上游自动标记和关闭 issue / PR 的 job 限定到上游仓库 | 低。条件丢失时，在启用该工作流的 fork 默认分支可能触发定时操作 |
| [AGENTS.md](../../AGENTS.md) · [docs/README.md](../README.md) | 增补 fork 开发规则和文档索引 | 低。维护者可能漏查本文记录的触点 |

## 4. 不冲突但可能悄悄失效的依赖

- **轮次**。依赖 `TermBackendOptions.isPrompt` 标识真实用户提示词，`TranscriptDocument.entry(node)` 的 `top + lead` 确定正文行。提示词身份或分隔行定义改变时，刻度和落点可能偏移。
- **输入**。工作台在 `Shell.interceptInput` 处理键位，由 `Shell.overlays.open` 让权；搜索先由 TermBackend 消费输入。鼠标捕获与覆盖层命中优先使用整屏坐标，主列选区使用局部坐标。改分发顺序时检查搜索、弹窗和焦点交接。
- **启动与缓存**。依赖 `AppFrame.start`、预绘制接管时机和 `getComposerCacheDbPath`。两条启动路径必须共用信号，实时设置在接管时比缓存优先。
- **会话**。依赖 `SessionManager.listForPicker().complete`、当前 cwd、会话名变更和回合结束事件，以及 `SessionSearch` 排序。调用上游 `handleResumeSession` / `handleNewCommand` 完成实际切换。检查跨项目恢复、worktree 范围和二次确认。
- **动画**。侧栏运行中标记使用 TermBackend 的时钟和 `tui.spinnerInterval`。关闭动画时显示静态帧，二次确认和修改时间使用壁钟。
- **构建源**。仅 `BuildProduct.id` 为 omp 的产品默认走 fork 索引。新增产品、更新检查和指定版本安装仍需把产品传给 `buildServiceUrl`。

## 5. 与上游的行为差异

- 工作台只给普通终端的全屏布局增加侧栏和轮次导航条。启动全屏与个人跳轮键位见 [迁移方案 §6](v19-migration/workbench-v2-plan.md#6-实施完成后需同步的本机个人配置)。
- `workbench.json` 与 `workbench-sessions/` 存在 `composer.db` 同目录。`/settings` 的修改会回写启用状态。直接编辑配置后，首次预绘制可能显示旧设置，接管时会与实际设置对齐。
- 会话名去掉 emoji 变体选择符 `U+FE0F`，使若干终端采用的单列符号与侧栏测宽一致。
- 上游的全屏鼠标滚动、拖选复制和退出策略由 `tui.fullscreenMouse`、`tui.copyOnSelect` 等设置控制。外壳鼠标模式变更时也要检查左栏和导航条点击。

## 6. 同步上游检查清单

1. 确认最新稳定 tag 及对应 native 插件版本，按 [release-ci.md §6.2](release-ci.md#62-本地的-native-插件) 安装。逐项核对上游触点和 API。
2. 在 `packages/tui`、`packages/coding-agent` 分别运行 `bun run check`。
3. 运行 `packages/tui` 的 `bun test test/fork-workbench test/term/fullscreen-`。在 `packages/coding-agent` 运行 `bun test test/fork- test/startup-composer test/fullscreen-screen.test.tsx test/cli/build-service.test.ts test/cli/update-cli.test.ts test/tools/browser-webkit-install.test.ts`。
4. 验证 `omp config list` 列出 `fork.workbench.enabled`，在终端验证启动首帧、中文输入光标、拖选复制、侧栏切换与二次确认、点击导航条、热切和退出恢复。
5. 发布后检查 [fork-release.yml](../../.github/workflows/fork-release.yml) 和构建索引，并用 `omp update` 安装该版本。

## 7. 当前进度

工作台 v2 的代码位于 `v19.4.0` 迁移提交中，发布以 fork 的 [Actions](https://github.com/Grosser-Kurfuerst/oh-my-pi/actions/workflows/fork-release.yml) 和[构建索引](https://raw.githubusercontent.com/Grosser-Kurfuerst/oh-my-pi/build-index/api/products/omp/latest/linux-x86_64) 为准。v18 的实现过程和历史验收保存在 [workbench-plan.md](workbench-plan.md)。
