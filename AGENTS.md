# AGENTS.md

## 沟通与输出

- 默认使用简体中文沟通、注释和总结，除非用户明确要求英文。
- 命名、日志和协议字段优先追求一眼可懂。

## 仓库角色

- `os-work-browser-extension` 是 `OSWork` 体系里的浏览器接管层。
- `../os-work` 是原生工作台与最终操作面。
- `../os-work-cli` 是执行层与协议层。
- 当前仓不拥有完整 browser agent runtime，只负责浏览器侧状态、sidepanel、页面指示器和 native host bridge。

## 先读这些文件

- `README.md`
- `entrypoints/background.ts`
- `entrypoints/content.ts`
- `entrypoints/sidepanel/sidepanel-app.tsx`
- `lib/native/native-host-bridge.ts`
- `lib/session/session-model.ts`
- `lib/session/session-pool.ts`
- `lib/session/session-store.ts`
- `lib/tools/current-tab-tool-executor.ts`
- `lib/indicator/indicator-controller.ts`
- `lib/runtime/messages.ts`
- `wxt.config.ts`

## 单一信源

- `background.ts` 是后台行为编排入口，不要把同类流程复制到多个 entrypoint。
- `session-model.ts` 是 session / runtime state / native host state 的结构化信源。
- `session-pool.ts` 负责 session 生命周期，不要在 sidepanel 或工具执行器里重复实现会话管理。
- `native-host-bridge.ts` 是 native messaging 协议入口。
- `current-tab-tool-executor.ts` 只负责“当前 tab 快速接管”工具面，不要把完整 browser runtime 塞进扩展仓。

## 关键运行时契约

- native host 名固定为 `com.oswork.browser_extension`。
- native host 当前消息面包括：`ping`、`get_status`、`browser_claim_current_tab`、`execute_tool`、`tool_response`。
- session 状态固定为：`ready`、`running`、`waiting-user`。
- 当前扩展会把认领的 tab group 标题设为 `OSWork`，颜色设为 `blue`。
- content script 负责两类页面指示器：运行中边框提示、静态 group 提示。
- sidepanel 当前通过 runtime message 读取 `get-sidepanel-state`，并允许 `release-session` 与 `set-session-status`。
- 当前扩展侧工具只支持：`browser_navigate`、`browser_back`、`browser_forward`、`browser_reload`、`browser_get_page_info`、`browser_observe`、`browser_screenshot`、`browser_done`。

## 工程规则

- 只维护当前方案，不保留 legacy/兼容层/双实现。
- 协议字段、message action、storage key 改名时，必须同步检查 background、sidepanel、content、native host 三侧。
- 不要把 session 状态散落在 React 组件、background 和 storage 多处独立演算，统一由 session 层管理。
- 不要把浏览器自动化核心逻辑搬进扩展仓；重型执行仍应留在 `../os-work-cli`。
- 如果改的是 native host 或 tool 契约，必须同步检查 `../os-work-cli` 与 `../os-work`。

## 常用命令

- `pnpm install`
- `pnpm dev`
- `pnpm dev:firefox`
- `pnpm build`
- `pnpm build:firefox`
- `pnpm zip`
- `pnpm load:dia`
- `pnpm compile`

## 文档约定

- `README.md` 面向人，解释职责、架构和调试方式。
- `AGENTS.md` 是 Codex 的主上下文文件，也是当前仓机器信源。
- `CLAUDE.md` 必须尽量薄，只导入或补充 `AGENTS.md`，不要复制出第二套规则。
