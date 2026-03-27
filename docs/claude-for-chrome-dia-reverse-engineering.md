# Claude for Chrome in Dia 逆向结论

更新时间：`2026-03-28`

本文记录我在本机 Dia 浏览器里已安装的 `Claude` 扩展逆向结果，以及 `os-work-browser-extension` / `os-work-cli` 当前与它的能力差距。

目标不是泛泛分析，而是回答一个具体问题：

- `Claude for Chrome` 是怎么让 Claude / Claude Code 直接操作浏览器的？
- 我们要怎么按同一架构，把 `os-work-cli` 的 browser agent 接到 Dia 浏览器？

## 我实际检查过的对象

### Dia 里的 Claude 扩展

- 扩展 ID：`fcoeoabgfenejglbffodgkkbkcdhcgfn`
- 版本：`1.0.64`
- 安装目录：

```txt
/Users/haipro/Library/Application Support/Dia/User Data/Default/Extensions/fcoeoabgfenejglbffodgkkbkcdhcgfn/1.0.64_0
```

### 关键文件

- `manifest.json`
- `service-worker-loader.js`
- `assets/service-worker.ts-ggxsliSZ.js`
- `assets/mcpPermissions-zxU6uxCu.js`
- `assets/sidepanel-BVhojCTg.js`
- `assets/permissions-Ch7BTe60.js`
- `assets/PermissionManager-DSO4YshW.js`
- `assets/accessibility-tree.js-D8KNCIWO.js`
- `assets/pairing-DHeV9VT8.js`
- `offscreen.js`
- `managed_schema.json`

### Claude 桌面端原生桥接二进制

- 可执行文件：

```txt
/Applications/Claude.app/Contents/Helpers/chrome-native-host
```

### Claude 桌面端应用包

- Electron 包：

```txt
/Applications/Claude.app/Contents/Resources/app.asar
```

## 结论一：Claude 的浏览器接管核心在扩展里，不在桌面端

`Claude` 扩展不是把“浏览器自动化”放在桌面端进程里做，再把结果回传浏览器。

它的真实结构是：

```txt
Claude / Claude Code
  -> 本地 socket / MCP client
  -> chrome-native-host
  -> Chrome Native Messaging
  -> Claude 浏览器扩展 service worker
  -> 扩展内部工具执行器
  -> chrome.debugger / scripting / tabs / tabGroups / sidePanel / offscreen
```

也就是说：

- 浏览器控制执行器在扩展内部
- 桌面端 native host 只是桥接器
- Claude / Claude Code 不是直接控制浏览器，而是控制 native host，再由 host 转发给扩展

这点和我们现在的设计差异非常大。

## 结论二：它依赖重权限扩展 + CDP，不是轻量 content script

从 `manifest.json` 看，它的权限是重型浏览器接管方案：

- `debugger`
- `nativeMessaging`
- `offscreen`
- `tabGroups`
- `tabs`
- `webNavigation`
- `declarativeNetRequestWithHostAccess`
- `downloads`
- `sidePanel`
- `scripting`
- `host_permissions: <all_urls>`

这说明它不是简单的 DOM 注入插件，而是完整浏览器 runtime。

## 结论三：真实自动化底座是 `chrome.debugger` + CDP

在 `assets/mcpPermissions-zxU6uxCu.js` 里，可以明确看到它封装了 CDP：

- `chrome.debugger.attach`
- `chrome.debugger.sendCommand`
- `Page.captureScreenshot`
- `Input.dispatchMouseEvent`
- `Input.dispatchKeyEvent`
- `Input.insertText`
- `Runtime.evaluate`
- `Network.enable`
- `Runtime.enable`
- `DOM.setFileInputFiles`

这意味着它的点击、输入、滚动、拖拽、截图、控制台读取、网络读取、文件上传，都不是靠模拟 DOM 事件糊出来的，而是走浏览器调试协议。

这也是为什么它能稳定做：

- 页面点击
- 键盘输入
- 截图
- 读取 console / network
- 处理对话框
- 文件上传
- 页面 JS 执行

## 结论四：它同时用了三类页面能力

### 1. CDP 动作层

负责：

- click / type / hover / drag / key
- screenshot
- console / network
- evaluate
- file upload

### 2. content script 结构化读取层

它在所有页面注入了 `accessibility-tree.js`，建立 `window.__generateAccessibilityTree` 和 element ref map。

这层负责：

- `read_page`
- `find`
- 用 `ref_id` 定位元素

也就是说，它不是 OCR 猜页面，而是：

- 用截图做视觉判断
- 用 accessibility tree 做结构化元素读取与 ref 定位

### 3. 扩展运行时编排层

service worker 负责：

- native host 连接
- tool_request -> execute_tool
- sidepanel 打开
- tab group/session 管理
- indicator 状态
- offscreen keepalive

## 结论五：native host 不是普通 CLI 命令，而是桥接守护进程

从 `chrome-native-host` 二进制字符串里，能直接看到这些关键信息：

- `claude-mcp-browser-bridge`
- `tool_request`
- `mcp_connected`
- `Forwarding tool request from MCP client`
- `Failed to send message to Chrome`

这说明 Claude 的 native host 至少做了两件事：

1. 作为 Chrome Native Messaging host 和扩展通信
2. 作为本地 socket bridge，接受 Claude / Claude Code 的 MCP 请求，再转发给扩展

所以它不是“扩展直接连 Claude 桌面端”，而是中间有一个本地宿主进程。

## 结论六：Claude 的工具面已经不是“当前 tab 小工具”，而是完整 browser runtime

从 bundle 可见的工具名可以确认，它已经是完整运行时，而不是几个快捷动作：

- `computer`
- `navigate`
- `tabs_context`
- `tabs_create`
- `tabs_context_mcp`
- `tabs_create_mcp`
- `tabs_close_mcp`
- `read_page`
- `find`
- `get_page_text`
- `javascript_tool`
- `file_upload`
- `upload_image`
- `gif_creator`
- `read_console_messages`
- `read_network_requests`
- `resize_window`
- `update_plan`
- `turn_answer_start`
- `shortcuts_list`
- `shortcuts_execute`

它的 `computer` 工具本质上是浏览器内 CUA 动作集合，支持：

- `left_click`
- `right_click`
- `double_click`
- `triple_click`
- `hover`
- `left_click_drag`
- `scroll`
- `type`
- `key`
- `wait`
- `screenshot`
- `zoom`
- `scroll_to`

这已经非常接近“浏览器版 computer use”。

## 对照我们当前仓：差距在哪

### `os-work-browser-extension` 当前状态

当前扩展已经有 native host bridge，但工具执行器很轻，只支持：

- `browser_navigate`
- `browser_back`
- `browser_forward`
- `browser_reload`
- `browser_get_page_info`
- `browser_observe`
- `browser_screenshot`
- `browser_done`

也就是说，我们现在还没有：

- `debugger` 权限
- CDP 执行器
- 结构化 `read_page` / `find`
- click / type / drag / key / scroll
- console / network / dialog / file upload

### `os-work-cli` 当前状态

`os-work-cli` 的 browser agent 现在是 Playwright runtime，不是扩展 runtime。

现状是：

- browser runtime 在 CLI 内部
- 通过 Playwright 启浏览器
- MCP 工具直接调用 `BrowserSession`

同时：

- `os-work-cli` 当前只有 `host --stdio`
- 还没有 Chrome Native Messaging host
- 也没有“CLI <-> 扩展”的浏览器桥接守护进程

## 关键结论：我们要模仿的不是 UI，而是三段式架构

如果目标是“让 `os-work-cli` 的 browser agent 直接操作 Dia 浏览器”，正确模仿对象不是 Claude 的 sidepanel 样式，而是下面这条链：

```txt
os-work-cli browser agent
  -> 本地 browser bridge daemon
  -> Chrome Native Messaging
  -> os-work-browser-extension
  -> extension 内 CDP tool executor
  -> Dia 浏览器当前 tab / 当前 tab group
```

### 这条路线的优点

- 真正操作用户正在用的 Dia 浏览器
- 可以复用 tab group / sidepanel / indicator
- 不需要再额外起一套 Playwright 浏览器窗口
- 会话上下文天然在用户当前浏览器里

### 这条路线和当前 Playwright runtime 的本质区别

- Playwright runtime：CLI 自己持有浏览器
- Dia extension runtime：浏览器是用户自己的，CLI 只是远程调度扩展里的执行器

## 深入细节：Claude 实际有两条接入链

Claude 扩展不是只有一条“桌面端 -> native host -> 扩展”的链路。

我在 `service-worker.ts`、`mcpPermissions` 和 `app.asar` 里确认到，它至少有两条入口：

### 1. Native Messaging / MCP 桌面链

```txt
Claude / Claude Code / Desktop app
  -> 本地 MCP client / socket
  -> chrome-native-host
  -> Chrome Native Messaging
  -> extension service worker
  -> tool executor
  -> Dia tab / tab group
```

这条链对应的扩展 host 名尝试顺序是：

- `com.anthropic.claude_browser_extension`
- `com.anthropic.claude_code_browser_extension`

service worker 会对两个 host 都发：

- `{ type: "ping" }`

10 秒内收到 `pong` 才算 host 可用，然后再发：

- `{ type: "get_status" }`

我在 `app.asar` 里明确看到桌面端会安装的 manifest 名是：

- `com.anthropic.claude_browser_extension.json`

允许的扩展来源包括：

- `chrome-extension://dihbgbndebgnbjfmelmegjepbnkhlgni/`
- `chrome-extension://fcoeoabgfenejglbffodgkkbkcdhcgfn/`
- `chrome-extension://dngcpimnedloihjnnfngkgjoidhnaolf/`

也就是：

- 官方 Chrome 版
- 你本机 Dia 里的这个扩展
- 另一个 Anthropic 扩展 ID

桌面端安装 manifest 的目标目录也不是单浏览器，而是多 Chromium 家族：

- Chrome
- Brave
- Edge
- Chromium
- Arc
- Vivaldi
- Opera

在 macOS 上，桌面端 native host 二进制路径是：

```txt
/Applications/Claude.app/Contents/Helpers/chrome-native-host
```

`app.asar` 里还明确注册了一个本地 MCP server：

- 名称：`Claude in Chrome`
- socket 路径：`${tmpdir}/claude-mcp-browser-bridge-${username}`

所以桌面端不是“直接发命令给浏览器”，而是：

- 安装 native messaging manifest
- 起 `chrome-native-host`
- host 再桥接本地 socket / MCP client

### 2. WebSocket bridge 配对链

`mcpPermissions-zxU6uxCu.js` 里还内置了一套独立的 WebSocket bridge：

- 连接地址：`wss://bridge.claudeusercontent.com/chrome/<userId>`
- `<userId>` 来自扩展拿到的登录用户 ID
- `connect` 首包字段包括：
  - `type: "connect"`
  - `client_type: "chrome-extension"`
  - `device_id`
  - `os_platform`
  - `extension_version`
  - 可选 `display_name`
  - 在 `localBridge` 关闭时附带 `oauth_token`

这条 bridge 处理的消息类型包括：

- `paired`
- `waiting`
- `ping`
- `pong`
- `peer_connected`
- `peer_disconnected`
- `tool_call`
- `pairing_request`
- `permission_response`
- `error`

其中 `pairing_request` 的处理链我已经确认：

1. service worker 收到 `pairing_request`
2. 先发 runtime message：
   - `show_pairing_prompt`
3. sidepanel 如果在线，会直接弹内嵌配对 UI
4. sidepanel 不在线，则打开：
   - `pairing.html?request_id=...&client_type=...&current_name=...`
5. 用户确认后，扩展保存：
   - `bridgeDisplayName`
   - `bridgeDeviceId`
6. 然后回 bridge：
   - `{ type: "pairing_response", request_id, device_id, name }`

这里可以确定：

- `bridgeDisplayName` 是本机显示名
- `bridgeDeviceId` 是持久设备 ID
- pairing 可以走 sidepanel，也可以走独立页面

## 深入细节：service worker 编排

Claude 的 service worker 不只是“收消息然后调工具”，而是完整后台编排器。

### Native host 消息面

扩展明确处理这些 host 消息：

- `tool_request`
- `status_response`
- `mcp_connected`
- `mcp_disconnected`

其中：

- `tool_request` 最终会转成 `execute_tool`
- `mcp_connected` 会：
  - 置 `mcpConnected = true`
  - 初始化 tab group 管理器
  - 启动 tab group change listener
- `mcp_disconnected` 会：
  - 清空 `mcpConnected`
  - 停止 tab group change listener

### Runtime message 面

我确认到 service worker 处理了这些关键 runtime 消息：

- `check_native_host_status`
- `open_side_panel`
- `logout`
- `SEND_MCP_NOTIFICATION`
- `OPEN_OPTIONS_WITH_TASK`
- `EXECUTE_SCHEDULED_TASK`
- `STOP_AGENT`
- `SWITCH_TO_MAIN_TAB`
- `SECONDARY_TAB_CHECK_MAIN`
- `MAIN_TAB_ACK_REQUEST`
- `MAIN_TAB_ACK_RESPONSE`
- `STATIC_INDICATOR_HEARTBEAT`
- `DISMISS_STATIC_INDICATOR_FOR_GROUP`
- `PLAY_NOTIFICATION_SOUND`

其中几个关键点：

- `open_side_panel` 会先确保 sidepanel 已打开，再重试发送：
  - `POPULATE_INPUT_TEXT`
  - `LOAD_CONVERSATION`
- `SEND_MCP_NOTIFICATION` 会转成 native host 消息：
  - `{ type: "notification", jsonrpc: "2.0", method, params }`
- `check_native_host_status` 如果 native port 已连接，会主动再问一次 `get_status`

### offscreen keepalive

这个不是猜测，`offscreen.js` 里写得非常直白：

- offscreen 文档每 20 秒发一次：
  - `{ type: "SW_KEEPALIVE" }`
- 注释明确写了目的：
  - 让 MV3 service worker 避免 30 秒 idle kill
  - 保住 bridge WebSocket 的心跳链

同时 `mcpPermissions` 里还有一个 `bridge-keepalive` alarm：

- 每 30 秒触发一次
- 如果 WS 已连接，会发 `ping`
- 每 18 分钟还会顺手刷新一次 OAuth

所以 Claude 不是单靠一个心跳，而是：

- offscreen keepalive
- alarm keepalive
- websocket ping

三层一起保活。

### clau.de 扩展 URL

service worker 还拦截 `clau.de/chrome/...` 这类 URL：

- `/chrome/permissions`
- `/chrome/reconnect`
- `/chrome/tab/<id>`

它们被用来：

- 打开权限页
- 触发重连
- 从桌面端或网页端切回某个已管理 tab

## 深入细节：tab group / session 状态机

这部分核心在 `permissions-Ch7BTe60.js` 里的 tab group 管理类。

它不是“把 tab 扔进 group 就完了”，而是有完整状态机。

### 存储键

我确认到这些关键 storage key：

- `tabGroups`
- `dismissedTabGroups`
- `mcpTabGroupId`
- `mcpConnected`
- `targetTabId`
- `browserControlPermissionAccepted`
- `permissionStorage`
- `lastPermissionModePreference`

### 普通 Claude group

普通 group 的特征是：

- title：`Claude`
- color：`orange`

成员状态 `indicatorState` 有三种：

- `none`
- `static`
- `pulsing`

含义基本可以理解为：

- `none`：主 tab
- `static`：次 tab，只显示静态提示
- `pulsing`：正在被 agent 驱动

### MCP group

MCP group 会被单独标识：

- title：`Claude (MCP)`
- color：`yellow`

它的 `mcpTabGroupId` 单独落盘，并且有：

- `getOrCreateMcpTabContext({ createIfEmpty })`
- `tabs_context_mcp`
- `tabs_create_mcp`
- `tabs_close_mcp`

如果 MCP group 丢了，扩展会：

- 尝试通过 group title / color 特征重新找回
- 找不到再新建窗口 + 新 tab + 新 group

### bridge session group

除了共享 MCP group，bridge 还支持按 session 独立 group。

我在 bundle 里确认到：

- `SESSION_GROUP_COLORS`
- `getOrCreateSessionTabContext`

也就是说，不同 bridge peer/session 可以拥有：

- 自己的 group
- 自己的 title（通常来自 displayName）
- 自己的颜色

### 主 tab 丢失时的 regroup 策略

这是很关键的实现细节。

当主 tab 被拖出 group 或关闭时，Claude 不会直接丢状态，而是：

- 维护 `pendingRegroups`
- 维护 `processingMainTabRemoval`
- 尝试把主 tab 重新 group 回去
- 如果用户正在拖 tab，失败后会重试最多多次
- 最后实在失败才删除 group metadata

这说明它把“用户乱动 tab”当作正常情况处理，而不是异常终止。

### static indicator 存活判断

次 tab 上的静态提示条不是盲目常驻。

扩展会：

- 次 tab 定时发 `STATIC_INDICATOR_HEARTBEAT`
- service worker 遍历同 group 其他 tab
- 通过 `MAIN_TAB_ACK_REQUEST` / `MAIN_TAB_ACK_RESPONSE` 确认主 tab 是否还活着
- 如果主 tab 不活了，就移除 static indicator

也就是说：

- indicator 不是单纯 DOM 注入
- 它依赖后台对 group 存活状态的持续裁决

## 深入细节：CDP 执行器不是薄封装

Claude 的 CDP 执行器在 `mcpPermissions` 里已经是一个完整控制器，不只是几次 `sendCommand`。

### attach / reattach / timeout

我确认到它有这些行为：

- attach 超时保护
- `sendCommand` 超时保护
- 如果报错里包含 `debugger is not attached`
  - 自动重新 `attachDebugger`
  - 再重发一次命令

也就是说：

- 调试连接掉线不是致命错误
- 它会自动自愈

### attach 后自动 enable

attach 成功后，会按需要自动恢复：

- `Runtime.enable`
- `Network.enable`
- `Page.enable`
- 可选 `Page.startScreencast`

这意味着：

- console/network 跟踪状态会在重新 attach 后恢复
- 不是每个工具各自重新初始化

### beforeunload 对话框处理

`navigate` 工具对“离开此页面？”不是简单忽略。

执行器会：

- 记录 `beforeunloadPolicyByTab`
- 监听 `Page.javascriptDialogOpening`
- 只针对 `beforeunload`
  - 按策略 `accept` / `dismiss`
  - 调 `Page.handleJavaScriptDialog`
- 再通过 `waitForBeforeunloadResolution` / `consumeBeforeunloadOutcome` 收敛结果

对应到工具参数就是：

- `force: true`
  - 有未保存变更也继续导航
- 默认 `force: false`
  - 返回 blocked/error，让 agent 先决定

### console / network 跟踪

它不是每次现查，而是长期缓存。

console 侧：

- `Runtime.consoleAPICalled`
- `Runtime.exceptionThrown`
- 每 tab 最多缓存 `10000` 条
- 仅保留当前 domain 的消息

network 侧：

- `Network.requestWillBeSent`
- `Network.responseReceived`
- `Network.loadingFailed`
- 每 tab 最多缓存 `1000` 条
- 也按当前 domain 维度自动滚动清理

也就是说：

- 切域后，旧域的数据会被自然替换
- 读取工具默认读的是当前页面上下文，不是整 tab 历史

### computer 工具动作映射

`computer` 实际对应的是一组 CDP 原语：

- click / double_click / triple_click / hover
  - `Input.dispatchMouseEvent`
- key / type
  - `Input.dispatchKeyEvent`
  - `Input.insertText`
- screenshot / zoom
  - `Page.captureScreenshot`
- scroll
  - `mouseWheel`
- drag
  - press/move/release 组合

而且每次动作前后会和 indicator 状态联动：

- 动作前隐藏提示
- 动作后恢复提示

## 深入细节：页面读取层不是 Chrome AX Domain

Claude 没走 Chrome 原生 accessibility domain，而是自己在页面里维护了一个轻量 accessibility tree。

### `read_page`

`window.__generateAccessibilityTree(filter, depth, maxChars, refId)` 的核心行为：

- 角色推断优先级：
  - `role` 属性
  - tag/type 映射
- 名称推断优先级：
  - `aria-label`
  - `placeholder`
  - `title`
  - `alt`
  - `label[for=id]`
  - input value
  - 直接文本
- `interactive` 过滤条件：
  - a/button/input/select/textarea/details/summary
  - `onclick`
  - `tabindex`
  - `role=button|link`
  - `contenteditable=true`
- 非 `all` 模式会检查：
  - `aria-hidden`
  - `display/visibility/opacity`
  - `offsetWidth/offsetHeight`
  - `getBoundingClientRect()` 是否在视口内

### `ref_id`

每个元素会分配：

- `ref_<n>`

并保存在：

- `window.__claudeElementMap`

这里不是直接强引用 DOM，而是：

- `new WeakRef(element)`

所以它天然支持：

- DOM 变动后引用失效
- `read_page` 返回“元素已移除，请重新读取页面状态”

这也是它能稳定做：

- `read_page`
- `find`
- `form_input`
- `scroll_to`
- `file_upload`

### `find`

`find` 不是选择器查找，而是：

1. 先拿整棵 accessibility tree
2. 再把 tree 文本交给 Anthropic 小模型
3. 模型返回：
   - `FOUND:`
   - `SHOWING:`
   - `ref_x | role | name | type | reason`

所以它本质是：

- 结构化页面快照
- LLM 排序与召回

不是传统前端自动化里的 CSS/XPath 查询。

## 深入细节：权限模型是可组合状态，不是单开关

权限管理在 `PermissionManager-DSO4YshW.js`，核心数据是 `permissionStorage`。

### 权限 scope

我确认到两类主要 scope：

- `netloc`
- `domain_transition`

对应到能力：

- 某域允许读/点/输
- 从域 A 跳到域 B 是否允许

### 权限时效

它支持两种 duration：

- `once`
- `always`

其中：

- `once` 会绑定 `toolUseId`
- 用完会自动 revoke

### per-turn 域名白名单

`update_plan` 不是展示用工具，而是权限系统一部分。

当 permission mode 是：

- `follow_a_plan`

并且用户批准 plan 后：

- 计划里通过过滤的域名会进入 `turnApprovedDomains`
- 当前轮后续动作对这些域名不再弹 permission prompt

同时它还会先做 blocklist 过滤：

- `category1`
- `category2`
- `category_org_blocked`

被拦截的域名不会进入 turn-approved 列表。

### bridge 专用 permission 模式

bridge 工具调用里会带：

- `permission_mode`
- `allowed_domains`
- `handle_permission_prompts`

当前已确认的模式有：

- `ask`
- `follow_a_plan`
- `skip_all_permission_checks`

含义可以理解为：

- `ask`：每次按常规 permission manager 判定
- `follow_a_plan`：先让用户批计划，再自动批准计划中的域名
- `skip_all_permission_checks`：本轮直接放开

### permission popup 真实链路

当执行器需要用户确认时：

1. service worker 生成 `requestId`
2. 落盘：
   - `mcp_prompt_<requestId>`
3. 打开：
   - `sidepanel.html?tabId=<tab>&mcpPermissionOnly=true&requestId=<id>`
4. sidepanel 读取该 storage key
5. 用户确认后发：
   - `MCP_PERMISSION_RESPONSE`
6. service worker 收到后 resolve promise

所以 permission UI 不是独立页，而是：

- 复用 sidepanel 运行时
- 仅在需要时以 popup 方式打开一个只显示 permission 的 sidepanel 实例

### 首次浏览器控制总开关

sidepanel 启动时还会检查：

- `browserControlPermissionAccepted`

这个是更高层的总确认开关。

如果用户没先接受“允许 Claude 控浏览器”，工具层 permission 根本不会进入正常流程。

## 深入细节：受管策略与站点封锁

除了用户权限，Claude 还有企业/平台侧封锁层。

### managed policy

`managed_schema.json` 只暴露了一个企业策略：

- `blockedUrlPatterns`

它是：

- hostname + path 匹配
- 支持 `*`
- 忽略 `http://` / `https://` / `www.`

只要命中，就直接视为：

- `category_org_blocked`

### Anthropic 远端域分类

扩展还会向服务端查域分类，常见结果包括：

- `category0`
- `category1`
- `category2`
- `category3`
- `category_org_blocked`

我确认到：

- `category1`
- `category2`
- `category_org_blocked`

都会在执行链里被视为阻断态。

其中 `category1` 还会把页面重定向到扩展自带的：

- `blocked.html?url=...`

## 仍未完全证实的点

我刻意把没查实的地方单独列出来，避免后面把猜测当事实：

1. `pairing.html` 在取消时会发 `pairing_dismissed`，但我目前还没在 service worker bundle 里找到明确处理器。
2. sidepanel 会发 `PANEL_OPENED` / `PANEL_CLOSED`，但当前 bundle 里没看到明显消费逻辑，可能是埋点钩子或被别的压缩片段吃掉。
3. service worker 会尝试连接 `com.anthropic.claude_code_browser_extension`，但我在当前 `app.asar` 里只明确看到了 `com.anthropic.claude_browser_extension` 的安装逻辑。

这些点不影响我们一比一复刻主架构，但实现时不要把它们当硬依赖。

## 我建议的实现顺序

### 第一阶段：先补桥，不先补全量工具

先做最小闭环：

1. `os-work-cli` 增加 native messaging host daemon
2. daemon 维护本地 socket / IPC，给 CLI browser runtime 连
3. 扩展侧继续复用现有 `NativeHostBridge`
4. 先打通：
   - `ping`
   - `get_status`
   - `browser_claim_current_tab`
   - `execute_tool`
   - `tool_response`
5. 第一版先只跑通当前扩展已经支持的轻量工具

这一阶段目标不是替代 Playwright，而是先证明：

- CLI 可以通过 daemon -> extension -> Dia 当前 tab 成功执行工具

### 第二阶段：把扩展工具执行器升级成 Claude 同款 CDP 模式

在扩展里新增：

- `debugger` permission
- `CdpTabSession` / `CdpSessionPool`
- 输入事件分发
- `Page.captureScreenshot`
- `Runtime.evaluate`
- `Network` / `Runtime` tracking
- `DOM.setFileInputFiles`

优先补的工具应该是：

1. `browser_click`
2. `browser_hover`
3. `browser_drag`
4. `browser_scroll`
5. `browser_type`
6. `browser_key`
7. `browser_combo`
8. `browser_handle_dialog`
9. `browser_wait`
10. `browser_observe`

### 第三阶段：补结构化 DOM / AX 树读取

新增：

- `read_page`
- `find`
- `scroll_to`
- `get_page_text`

这一步做完后，Agent 才真正能像 Claude 那样：

- 截图判断
- 结构化定位
- 再用 CDP 精确动作

### 第四阶段：让 `os-work-cli` browser runtime 支持 transport 切换

建议把 `BrowserAgentRunConfig` 增加 transport 维度，例如：

- `playwright`
- `dia-extension`

这样：

- 原来的 Playwright runtime 继续保留，适合无浏览器接管场景
- 新的 Dia extension runtime 适合直接接管用户当前 Dia 浏览器

## 我对当前实现方向的判断

如果目标真的是“一比一模仿 Claude for Chrome”，那么：

- 不应该把完整 browser runtime 继续塞在 `os-work-cli` 的 Playwright 里
- 也不应该只在扩展里继续堆 `browser_observe/browser_navigate` 这种轻量工具
- 正确做法是：把浏览器动作执行器放回扩展，用 native host 把 CLI 接进去

这和当前仓 `AGENTS.md` 的边界有一点冲突：

- 现在的约束是“不把完整 browser runtime 塞进扩展仓”
- 但 Claude 这套可工作的架构，恰恰就是“扩展仓内持有浏览器执行器”

所以如果我们决定真的走 Dia 直连路线，就需要明确调整仓边界：

- 重型 Agent 推理仍留在 `os-work-cli`
- 但浏览器动作执行器要上移到扩展仓

## 下一步最值得直接开工的内容

按收益排序，我建议马上做这三件：

1. 给 `os-work-cli` 增加 `browser bridge daemon`，先打通 native messaging host 协议
2. 给扩展加 `debugger` 权限，并落一个最小 `CdpTabController`
3. 先补一组最小动作工具：
   - `browser_click`
   - `browser_type`
   - `browser_scroll`
   - `browser_wait`
   - `browser_observe`

这样做完后，就能先让 browser agent 在 Dia 当前 tab 上完成最小可用闭环。

## 补充说明

这份结论是基于本机已安装版本逆向得出，不依赖猜测：

- Dia 扩展 manifest 与 bundle 我已经直接读取
- Claude 桌面端原生桥接二进制我也已经直接定位并扫过关键字符串

后面如果要继续实现，建议把这份文档作为当前方向的单一信源，不要再重复造第二套“Dia 接管方案”。
