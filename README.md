# os-work-browser-extension

`os-work-browser-extension` 是 `OSWork` 体系里的浏览器接管层，负责把“当前 tab / 当前 tab group”变成可持续跟踪、可回到主会话、可被 Agent 接管的浏览器工作对象。

它不是通用 WXT 模板，也不负责整套 Agent 执行逻辑。它专注做浏览器侧状态、页面指示器、sidepanel 和 native messaging bridge。

## 三仓关系

| 仓库 | 角色 | 当前连接方式 |
| --- | --- | --- |
| `../os-work` | 原生工作台 | 最终展示与操作 Browser Console、Chat Dock 和工作台状态 |
| `../os-work-cli` | 执行层 / 协议层 | Browser agent、native host、工具执行协议会与本仓协同 |
| `os-work-browser-extension` | 浏览器接管层 | 当前仓 |

## 主要职责

- 维护当前聚焦标签页上下文。
- 认领或接管当前 tab group，并把它标记为 `OSWork` 工作组。
- 维护 session 列表、活动 session、状态切换和释放逻辑。
- 打开并刷新 sidepanel，展示当前 tab、native host 和 session 状态。
- 通过 content script 在页面上绘制运行中指示器和静态指示器。
- 通过 native messaging bridge 和本地 host 通信，响应 `browser_claim_current_tab` 与 `execute_tool`。

## 当前架构

```txt
entrypoints/
  background.ts          # 后台主流程
  content.ts             # 页面指示器
  sidepanel/             # sidepanel React UI

lib/
  native/                # native host bridge
  session/               # session model / pool / storage
  indicator/             # 页面指示器控制
  runtime/               # runtime message / offscreen
  tools/                 # 当前 tab 工具执行器
  browser/               # 浏览器 API 适配

scripts/
  relaunch-dia-with-extension.sh
```

## 运行时模型

### Background

`entrypoints/background.ts` 是单一后台入口，负责：

- 启动 offscreen document
- 建立 native host 连接
- 监听浏览器安装、启动、tab 激活、窗口切换、tab 更新、tab/group 关闭
- 打开 sidepanel
- 维护当前 tab 上下文
- 调度 `SessionPool`、`IndicatorController`、`CurrentTabToolExecutor`

### Session

当前 session 状态只有三种：

- `ready`
- `running`
- `waiting-user`

一个 session 绑定一个 tab group，并记录：

- `sessionId`
- `groupId`
- `mainTabId`
- `windowId`
- 标题、URL、更新时间
- 是否已手动关闭静态指示器

### Native Host

native host 名固定为：

```txt
com.oswork.browser_extension
```

当前桥接消息面包括：

- `ping`
- `get_status`
- `browser_claim_current_tab`
- `execute_tool`
- `tool_response`

### Sidepanel

sidepanel 当前展示：

- 当前 tab 标题与 URL
- native host 连接状态
- 当前 session
- 已追踪 group 列表
- session 状态切换按钮

## 当前支持的浏览器工具

当前扩展侧 `CurrentTabToolExecutor` 只支持“当前 tab 快速接管”这一小组工具：

- `browser_navigate`
- `browser_back`
- `browser_forward`
- `browser_reload`
- `browser_get_page_info`
- `browser_observe`
- `browser_screenshot`
- `browser_done`

说明：

- 这不是完整 browser agent 工具面
- 更重的自动化能力仍由 `../os-work-cli` 的 browser runtime 持有
- 当前扩展侧工具更像“当前页面接管期的轻量执行器”

## 快速开始

```bash
cd ~/Dev/Personal/os-work-browser-extension
pnpm install
pnpm build
```

开发模式：

```bash
pnpm dev
```

Firefox：

```bash
pnpm dev:firefox
pnpm build:firefox
```

生成压缩包：

```bash
pnpm zip
pnpm zip:firefox
```

## 加载方式

构建后 Chromium MV3 输出目录默认是：

```txt
.output/chrome-mv3
```

如果你用 Dia 调试：

```bash
pnpm load:dia
```

这条脚本会重启 Dia，并用未打包扩展目录重新拉起。

## Manifest 权限

当前 manifest 重点权限：

- `activeTab`
- `tabs`
- `tabGroups`
- `scripting`
- `storage`
- `sidePanel`
- `offscreen`
- `nativeMessaging`
- `host_permissions: <all_urls>`

## 开发与调试

```bash
pnpm compile
pnpm build
pnpm dev
```

定位问题时，优先看：

- `entrypoints/background.ts`
- `lib/native/native-host-bridge.ts`
- `lib/session/session-pool.ts`
- `lib/tools/current-tab-tool-executor.ts`
- `entrypoints/sidepanel/sidepanel-app.tsx`
- `entrypoints/content.ts`

## 对其它仓的重要契约

- 本仓不拥有完整 Agent 运行时，只拥有浏览器侧接管状态和轻量工具执行。
- 如果你修改 native host 消息格式、session 状态名、tool name、sidepanel 协议，请同步检查 `../os-work-cli` 和 `../os-work`。
- 当前扩展假定 native host 会主动发 `browser_claim_current_tab` 和 `execute_tool`。如果 host 行为变更，扩展侧要一起改。

## 面向 Agent 的文档

- `README.md`: 给人读，说明职责、架构和运行方式
- `AGENTS.md`: 给 Codex 读，作为当前仓机器上下文主信源
- `CLAUDE.md`: 给 Claude Code 读，导入 `AGENTS.md`，不重复维护两套规则
