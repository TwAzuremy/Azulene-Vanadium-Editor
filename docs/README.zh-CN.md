<div align="center">

<img src="../public/azulene.svg" alt="Azulene Vanadium" width="120" height="120" />

# Azulene Vanadium

**当文件与目录变得庞大时，依然保持流畅的桌面文本编辑器。**

<a href="../LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-blue" /></a>
<img alt="Version" src="https://img.shields.io/badge/version-0.0.1-informational" />
<img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" />
<img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" />
<img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />

<sub><a href="../README.md">English</a> · 简体中文</sub>

</div>

---

Azulene Vanadium 是一款跨平台桌面文本编辑器，面向以**文件夹**为单位工作、而不只是打开单个文件的人。它把 CodeMirror 6 的编辑能力与 Rust 后端结合起来，并把文件 I/O 视为需要精确控制边界的一等操作——因此打开一个 100 MB 的日志，或让包含五万个文件的工程保持响应，都不必靠运气。

项目从零实现：Tauri 2 外壳、类型化的 Rust 核心、React 19 前端，以及一套自行编写的组件库。它以 GPL-3.0 协议发布，是自由软件。

## 目录

- [功能特性](#功能特性)
- [平台支持](#平台支持)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [项目结构](#项目结构)
- [架构设计](#架构设计)
- [配置与数据](#配置与数据)
- [脚本](#脚本)
- [构建发布版本](#构建发布版本)
- [参与贡献](#参与贡献)
- [许可证](#许可证)
- [致谢](#致谢)

## 功能特性

### 工作区

- **以文件夹为工作区**：文件树采用虚拟化渲染，即使目录下有数万个条目也能流畅滚动。
- **文件搜索**：支持模糊子序列（默认）、全词与正则表达式三种匹配方式，并可切换是否区分大小写。在 Windows 上可借助 Everything 索引；其他平台由进程内的遍历器完成。两种后端都会遵循 `.gitignore` 与用户维护的排除列表，并把结果上限设为 512 条，让界面响应保持可预期。
- **就地管理文件**：新建、重命名、移动、复制、剪切、粘贴以及复制路径，都收在右键菜单里；文件树内可拖拽移动，Windows 上还能把文件拖出到其他应用。
- **外部变更追踪**：磁盘上的文件发生变化时，工作区会自动刷新（Windows）。
- **工作区历史**：可选择在启动时恢复上次打开的工作区。

### 编辑

- **CodeMirror 6**，为大量文件类型提供语法高亮与语言支持。
- **标签页**：支持拖拽排序，并为每个标签缓存编辑状态，切回某个文件时能恢复滚动位置与选区。
- **自动保存**：带防抖与最长等待上限，失焦时同样触发，并在关闭标签页或退出窗口前强制落盘。
- **编码与换行符保真**：打开时识别 UTF-8、带 BOM 的 UTF-8、UTF-16 LE 与 UTF-16 BE，写回时保持原样；LF 与 CRLF 均按原样保留，不做归一化。
- **冲突检测与原子写入**：如果文件在打开后被外部改动，保存会被拒绝；写入时先生成同目录下的临时文件，再原子替换目标文件，而不是原地截断。

#### 处理大文件

编辑器适配文件，而不是让文件迁就编辑器。加载任何内容之前，一次轻量的 `stat_file` 探测会返回文件大小、编码、换行符以及采样到的最长行，前端据此选择处理档位。

| 文件大小      | 行为                                         |
| ------------- | -------------------------------------------- |
| 不超过 1 MiB  | 完整编辑器，可编辑                           |
| 不超过 10 MiB | 完整编辑器，可编辑；行过长时强制关闭自动换行 |
| 超过 10 MiB   | 只读编辑器                                   |
| 超过 50 MiB   | 分页只读查看器，按需加载更多行               |
| 超过 500 MiB  | 拒绝打开，给出说明而不是让窗口卡死           |

采样到的最长行超过 64 KiB 时同样强制只读。以上阈值均可配置。

### 界面

- 无边框窗口，自绘标题栏与窗口控制按钮。
- 浅色、深色、跟随系统三种主题。
- 设置对话框包含 General、Appearance、Editor、Key Mapping、About 五个分区。
- 快捷键可录制，并会校验修饰键，可设置保存、关闭标签页以及切换上/下一个标签页。
- 支持英文与简体中文，可在运行时切换。
- 取色器可以直接采样桌面上任意像素的颜色（Windows、macOS、Linux）。
- 所有数据都留在本机：没有遥测，也没有后台网络请求。

## 平台支持

核心编辑器、工作区、设置、主题与多语言均为跨平台实现。部分系统集成能力目前仅支持 Windows，因为它们直接绑定 Win32 API。

| 能力                                             | Windows | macOS | Linux |
| ------------------------------------------------ | :-----: | :---: | :---: |
| 编辑器、工作区、标签页、搜索、设置、多语言、主题 |   ✅    |  ✅   |  ✅   |
| 通过 Everything 索引搜索                         |   ✅    |   —   |   —   |
| 通过原生遍历搜索                                 |   ✅    |  ✅   |  ✅   |
| 新建、重命名与移动文件                           |   ✅    |  ✅   |  ✅   |
| 文件剪贴板（经系统剪贴板剪切 / 复制 / 粘贴）     |   ✅    |   —   |   —   |
| 删除到回收站                                     |   ✅    |   —   |   —   |
| 把文件拖出到其他应用                             |   ✅    |   —   |   —   |
| 工作区文件监听（自动刷新）                       |   ✅    |   —   |   —   |
| 屏幕取色                                         |   ✅    |  ✅   |  ✅   |

> 状态：0.0.1，早期预览版。Windows 是参考平台，也是目前唯一具备完整系统集成能力的平台。项目尚未配置 CI，也未发布安装包。

## 技术栈

| 层次     | 选型                                                         |
| -------- | ------------------------------------------------------------ |
| 应用外壳 | [Tauri 2](https://v2.tauri.app/)                             |
| 后端     | Rust（edition 2024，nightly 工具链）                         |
| 前端     | React 19 + TypeScript 6                                      |
| 构建     | Vite 8                                                       |
| 编辑内核 | CodeMirror 6（`@codemirror/*`、`@codemirror/language-data`） |
| 状态管理 | Zustand 5                                                    |
| 样式     | SCSS 设计变量加自研 `Ave*` 组件库                            |
| 动效     | GSAP                                                         |
| 国际化   | i18next + react-i18next                                      |
| IPC      | tauri-specta，由 Rust 命令签名生成类型化 TypeScript 绑定     |
| 日志     | tauri-plugin-log                                             |
| 虚拟化   | `@tanstack/react-virtual`                                    |

## 快速开始

### 环境要求

- **Node.js** 22 或更高版本，以及 **pnpm** 12（由 `packageManager` 字段锁定）。
- **Rust**：仓库在 `src-tauri/rust-toolchain.toml` 中固定的 nightly 工具链，`rustup` 会自动选用。
- **平台构建依赖**：Windows 需要 WebView2，macOS 需要 Xcode 命令行工具，Linux 需要 `webkit2gtk` 及其他常见构建依赖。参见 [Tauri 环境准备](https://v2.tauri.app/start/prerequisites/)。

### 运行

```console
pnpm install
pnpm tauri dev
```

单独运行 `pnpm dev` 会在浏览器中启动 Vite 前端，适合快速调整界面；此时 IPC 命令不可用，需要完整的应用能力请使用 `pnpm tauri dev`。

### 重新生成 IPC 绑定

`src/bindings.ts` 由 Rust 命令签名生成，并已提交到仓库。修改命令后请重新生成，而不是手动编辑：

```console
cd src-tauri
cargo run --bin export-bindings --features export-bindings
```

调试构建在启动时同样会重写该文件，这也是开发过程中绑定能始终与后端同步的原因。

## 项目结构

```text
.
├── public/                       # 静态资源（logo）
├── src/                          # React 前端
│   ├── app/                      # 应用外壳与窗口组装
│   ├── api/                      # 覆盖在生成式 IPC 绑定之上的薄封装
│   ├── components/
│   │   ├── layout/               # 标题栏、侧边栏、文件树、状态栏、设置
│   │   └── ui/                   # 自研组件库（AveButton、AveDialog 等）
│   ├── features/                 # 编辑会话、自动保存、搜索、标签页、主题、快捷键
│   ├── stores/                   # Zustand 状态（配置、文档、标签页、工作区等）
│   ├── i18n/                     # i18next 初始化
│   ├── styles/                   # SCSS 设计变量、混入与全局样式
│   ├── bindings.ts               # tauri-specta 生成，请勿手动编辑
│   └── types/                    # 共享 TypeScript 类型
├── src-tauri/                    # Rust 后端
│   ├── src/commands/             # 按命令分组的模块（fs、io、search、watch 等）
│   ├── src/utils/                # 分层配置、搜索后端、gitignore 处理
│   ├── src/config.rs             # 配置结构、默认值与迁移
│   ├── resources/lang/           # en_us.json、zh_cn.json
│   ├── resources/everything/     # Everything SDK（Windows）
│   └── tauri.conf.json           # 窗口、CSP、打包与资源映射
└── package.json
```

## 架构设计

整个代码库主要由四个决定塑造。

**端到端的类型化 IPC。** 每个命令都是注册在同一处的 Rust 函数（`src-tauri/src/commands.rs`），tauri-specta 会把它的签名导出到 `src/bindings.ts`。前端从不直接调用 `invoke`，而是统一走 `src/api/` 下的封装，因此命令改名会在编译期报错，而不是留到运行期才发现。唯一刻意的例外是两个传输原始字节的命令 `read_file_bytes` 与 `save_chunk`：它们的请求体不在类型化 schema 之内，所以由 `src/api/io.ts` 直接调用。

**文件 I/O 被显式分阶段。** 打开文件时先做一次轻量的 `stat_file` 探测——大小、编码、换行符、采样到的最长行——前端据此选择编辑档位。随后字节按块传输；保存则是一个会话过程：`save_begin` 记录文件自打开以来未被修改，`save_chunk` 把内容流式写入同目录的临时文件，`save_commit` 再次校验后原子替换目标文件，`save_abort` 丢弃临时文件。磁盘上的并发修改不可能被静默覆盖。

**搜索后端统一在一个命令之后。** 索引搜索（Everything，Windows）与原生遍历共享请求解析、过滤逻辑与结果上限，因此无论底层引擎是什么，行为都保持一致；两者都会应用 `.gitignore` 规则与用户的排除列表。

**配置分层且可恢复。** 只读层随应用一同分发，用户层位于平台的应用数据目录；写入是原子的，配置损坏时会先备份为 `config.json.bak`，再恢复默认值。

## 配置与数据

用户数据位于平台的应用数据目录：

| 平台    | 目录                                                                       |
| ------- | -------------------------------------------------------------------------- |
| Windows | `%APPDATA%\com.azuremy.azulene-vanadium`                                   |
| macOS   | `~/Library/Application Support/com.azuremy.azulene-vanadium`               |
| Linux   | `$XDG_DATA_HOME/com.azuremy.azulene-vanadium`（通常为 `~/.local/share/…`） |

| 文件                     | 用途                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `config.json`            | 用户设置：语言、主题、启动工作区、通知、快捷键、编辑器默认值                                                        |
| `config.json.bak`        | 配置损坏并被恢复为默认值之前写下的备份                                                                              |
| `search-exclusions.json` | 搜索时跳过的目录（`{"directories": ["node_modules", "target", …]}`），初始值包含 `.git`、`node_modules` 与 `target` |
| `logs/`                  | 应用日志，启动时轮转，单文件上限 50 KB                                                                              |

主要的配置分组：

- **General** — `language`、`startupWorkspace`（`empty`、`last` 或 `path`）、`startupWorkspacePath`、`workspaceHistoryLimit`、`notificationDurationSeconds`。
- **Appearance** — `isDark`、`followSystemTheme`、`isMaximized`。
- **Editor** — 自动保存、文件大小阈值、制表符宽度、缩进、换行、行号、字体与字号、状态缓存容量、打开并发数。
- **Key map** — 保存、关闭标签页以及切换上/下一个标签页的录制快捷键，以 `KeyboardEvent.code` 的值存储。

可通过 `APP_LOG_LEVEL`（例如 `trace`、`info`、`warn`）覆盖日志级别，非法值会被忽略。调试构建默认为 debug，发布构建默认为 info。

## 脚本

| 脚本                | 作用                                                      |
| ------------------- | --------------------------------------------------------- |
| `pnpm dev`          | 在 1420 端口启动 Vite 开发服务器（仅前端）                |
| `pnpm build`        | 类型检查并构建前端                                        |
| `pnpm preview`      | 预览构建产物                                              |
| `pnpm tauri`        | Tauri CLI 透传（`pnpm tauri dev`、`pnpm tauri build` 等） |
| `pnpm lint`         | 对整个仓库运行 ESLint                                     |
| `pnpm lint:fix`     | 运行 ESLint 并自动修复                                    |
| `pnpm format`       | 用 Prettier 格式化                                        |
| `pnpm format:check` | 检查 Prettier 格式                                        |
| `pnpm check`        | 先执行 `lint`，再执行 `format:check`                      |

## 构建发布版本

```console
pnpm install
pnpm tauri build
```

Tauri 会在 `src-tauri/target/release/bundle/` 下生成对应平台的安装包。Tauri 不支持交叉编译，请在目标平台上构建。

## 参与贡献

欢迎提交 issue 与 pull request。发起 PR 之前：

1. 保持 `pnpm check` 通过、`cargo check` 无报错。
2. 遵循现有的提交风格：Conventional Commits，并按模块加作用域（`feat(explorer): …`、`fix(editor): …`、`chore(license): …`）。
3. 与周围代码保持一致——仓库统一使用英文，包括标识符、注释与提交信息。
4. 提交即表示你同意以 GPL-3.0 协议授权你的贡献。

项目仍处于早期阶段，较大的改动请先开 issue 讨论方向。

## 许可证

Copyright © 2026 Azuremy。

Azulene Vanadium 是自由软件：你可以依据自由软件基金会发布的 **GNU 通用公共许可证第 3 版（仅此版本）**（GPL-3.0-only）重新分发和/或修改它。

本程序分发时希望它有用，但**不提供任何担保**；甚至不包含适销性或特定用途适用性的默示担保。完整条款见 [LICENSE](../LICENSE)。

## 致谢

- 图标：[Feather](https://feathericons.com/)、[IconPark](https://iconpark.oceanengine.com/official) 与 [Storyset](https://storyset.com/)。
- 字体：JetBrains Mono 与 Poppins（SIL OFL 1.1）、思源黑体 Source Han Sans（SIL OFL 1.1）。
- Windows 上的索引搜索由 [Everything](https://www.voidtools.com/) SDK 提供。

<div align="center">

由 [Azuremy（天蔚）](https://github.com/TwAzuremy) 制作。

</div>
