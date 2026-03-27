import type {
  BrowserContextSnapshot,
  BrowserSidepanelState,
} from "@/lib/session/session-model";
import { NativeHostBridge } from "@/lib/native/native-host-bridge";
import { IndicatorController } from "@/lib/indicator/indicator-controller";
import { createExtensionLogger } from "@/lib/runtime/extension-logger";
import { SessionPool } from "@/lib/session/session-pool";
import { BrowserToolRouter } from "@/lib/tools/browser-tool-router";
import { CdpTabController } from "@/lib/tools/cdp-tab-controller";
import {
  loadRuntimeState,
  saveNativeHostState,
  saveRuntimeState,
  updateRuntimeState,
} from "@/lib/session/session-store";
import { ensureOffscreenDocument } from "@/lib/runtime/offscreen";
import type { OsWorkExtensionMessage } from "@/lib/runtime/messages";

const nativeHostBridge = new NativeHostBridge();
const sessionPool = new SessionPool();
const indicatorController = new IndicatorController();
const logger = createExtensionLogger("browser.background");
const cdpTabController = new CdpTabController({
  logger: createExtensionLogger("browser.runtime.cdp"),
});
const toolRouter = new BrowserToolRouter({
  getCurrentTabId: async () => (await getBrowserContext()).tabId,
  sessionPool,
  indicatorController,
  cdpTabController,
  logger: createExtensionLogger("browser.tool.router"),
});

interface BrowserTab {
  id?: number;
  windowId?: number;
  groupId?: number;
  title?: string;
  url?: string;
}

let startupPromise: Promise<void> | null = null;

export default defineBackground(() => {
  void updateRuntimeState((state) => ({
    ...state,
    lastBackgroundBootAt: new Date().toISOString(),
  }));

  nativeHostBridge.addStatusListener(async (status) => {
    await saveNativeHostState(status);
    if (status.connected) {
      await updateRuntimeState((state) => ({
        ...state,
        lastNativeHostConnectedAt: new Date().toISOString(),
      }));
    }
  });
  nativeHostBridge.addClaimListener(async (event) => {
    await claimCurrentFocusedTab(event.payload.sessionStatus);
  });
  nativeHostBridge.addToolRequestListener(async (event) => {
    try {
      const result = await toolRouter.execute(event.toolName, event.args);
      nativeHostBridge.sendToolResponse(event.requestId, {
        ok: true,
        result,
      });
    } catch (error) {
      nativeHostBridge.sendToolResponse(event.requestId, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  browser.runtime.onInstalled.addListener(() => {
    logger.info("扩展已安装", { id: browser.runtime.id });
    void startBackgroundRuntime();
  });

  browser.runtime.onStartup.addListener(() => {
    void startBackgroundRuntime();
  });

  void startBackgroundRuntime();

  browser.action.onClicked.addListener(async (tab) => {
    if (!tab.id) {
      return;
    }

    await startBackgroundRuntime();
    await rememberTabContext(tab);
    await openSidepanel(tab.id);

    const session = await sessionPool.createOrAdoptGroup(tab);
    await indicatorController.syncSession(session);
  });

  browser.tabs.onActivated.addListener(async ({ tabId }) => {
    const tab = await browser.tabs.get(tabId);
    await rememberTabContext(tab);
  });

  browser.windows.onFocusChanged.addListener(async (windowId) => {
    if (windowId === browser.windows.WINDOW_ID_NONE) {
      return;
    }

    const [tab] = await browser.tabs.query({
      active: true,
      windowId,
    });

    if (tab) {
      await rememberTabContext(tab);
    }
  });

  browser.tabs.onRemoved.addListener(async (tabId) => {
    await toolRouter.handleTabClosed(tabId);
    await sessionPool.handleTabClosed(tabId);
  });

  browser.tabGroups.onRemoved.addListener(async (group) => {
    await indicatorController.hideAll(group.id);
    await sessionPool.handleGroupClosed(group.id);
  });

  browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    const session = await sessionPool.handleTabUpdated(tabId, changeInfo, tab);
    if (session) {
      await indicatorController.syncSession(session);
    }
  });

  browser.runtime.onMessage.addListener(async (
    message: OsWorkExtensionMessage,
    sender,
  ) => {
    switch (message.action) {
      case "page-ready":
        await updateRuntimeState((state) => ({
          ...state,
          lastPageReadyAt: new Date().toISOString(),
        }));
        await startBackgroundRuntime();
        if (sender.tab) {
          await rememberTabContext(sender.tab);
        }
        return { ok: true };

      case "get-browser-context":
        return {
          ok: true,
          context: await getBrowserContext(),
        };

      case "get-sidepanel-state":
        return {
          ok: true,
          state: await getSidepanelState(),
        };

      case "release-session": {
        const session = await sessionPool.getSessionById(message.sessionId);
        if (session) {
          await indicatorController.hideAll(session.groupId);
          await sessionPool.releaseSession(message.sessionId);
        }
        return { ok: true };
      }

      case "set-session-status": {
        const session = await sessionPool.updateSessionStatus(message.sessionId, message.status);
        await indicatorController.syncSession(session);
        return {
          ok: true,
          session,
        };
      }

      case "switch-to-main-tab":
        return {
          ok: true,
          success: await switchToMainTab(sender.tab?.id),
        };

      case "dismiss-static-indicator-for-group":
        return {
          ok: true,
          success: await dismissStaticIndicatorForGroup(sender.tab?.id),
        };

      case "static-indicator-heartbeat":
        return {
          ok: true,
          success: await resolveStaticIndicatorHeartbeat(sender.tab?.id),
        };

      case "offscreen-keepalive":
        return {
          ok: true,
        };
    }
  });
});

async function startBackgroundRuntime(): Promise<void> {
  if (startupPromise) {
    return await startupPromise;
  }

  startupPromise = (async () => {
    await updateRuntimeState((state) => ({
      ...state,
      lastBackgroundStartAttemptAt: new Date().toISOString(),
      lastBackgroundStartError: undefined,
    }));

    try {
      await ensureOffscreenDocument();
    } catch (error) {
      logger.warn("创建 offscreen 文档失败，后台将继续启动", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const connected = await nativeHostBridge.start();
    if (!connected) {
      await updateRuntimeState((state) => ({
        ...state,
        lastBackgroundStartError: nativeHostBridge.getStatus().lastError,
      }));
    }
  })();

  try {
    await startupPromise;
  } finally {
    startupPromise = null;
  }
}

async function openSidepanel(tabId: number): Promise<void> {
  if (!browser.sidePanel) {
    return;
  }

  try {
    await browser.sidePanel.setOptions({
      tabId,
      path: "sidepanel.html",
      enabled: true,
    });
    await browser.sidePanel.open({ tabId });
  } catch (error) {
    logger.warn("打开 sidepanel 失败", {
      tabId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function getBrowserContext(): Promise<BrowserContextSnapshot> {
  const runtimeState = await loadRuntimeState();
  if (runtimeState.lastFocusedTab?.tabId !== undefined) {
    return runtimeState.lastFocusedTab;
  }

  const [tab] = await browser.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  return {
    tabId: tab?.id,
    windowId: tab?.windowId,
    groupId: tab?.groupId,
    title: tab?.title,
    url: tab?.url,
  };
}

async function getSidepanelState(): Promise<BrowserSidepanelState> {
  if (!nativeHostBridge.getStatus().connected) {
    void nativeHostBridge.start();
  }

  const activeTab = await getBrowserContext();
  const activeSession = await sessionPool.getActiveSession(activeTab);
  const sessions = await sessionPool.listSessions();

  return {
    activeTab,
    activeSession,
    sessions,
    nativeHostState: nativeHostBridge.getStatus(),
  };
}

async function claimCurrentFocusedTab(status: "ready" | "running" | "waiting-user"): Promise<void> {
  const context = await getBrowserContext();
  if (context.tabId === undefined) {
    return;
  }

  const tab = await browser.tabs.get(context.tabId);
  await rememberTabContext(tab);
  await openSidepanel(context.tabId);
  const session = await sessionPool.createOrAdoptGroup(tab);

  if (session.status !== status) {
    const updatedSession = await sessionPool.updateSessionStatus(session.sessionId, status);
    await indicatorController.syncSession(updatedSession);
    return;
  }

  await indicatorController.syncSession(session);
}

async function switchToMainTab(fromTabId?: number): Promise<boolean> {
  if (!fromTabId) {
    return false;
  }

  const mainTabId = await sessionPool.getMainTabId(fromTabId);
  if (!mainTabId) {
    return false;
  }

  const mainTab = await browser.tabs.get(mainTabId);
  if (mainTab.windowId !== undefined) {
    await browser.windows.update(mainTab.windowId, { focused: true });
  }
  await browser.tabs.update(mainTabId, { active: true });

  return true;
}

async function dismissStaticIndicatorForGroup(tabId?: number): Promise<boolean> {
  if (!tabId) {
    return false;
  }

  const tab = await browser.tabs.get(tabId);
  if (tab.groupId === undefined || tab.groupId < 0) {
    return false;
  }

  const session = await sessionPool.dismissStaticIndicatorsForGroup(tab.groupId);
  if (!session) {
    return false;
  }

  await indicatorController.hideStaticIndicator(session.groupId);
  return true;
}

async function resolveStaticIndicatorHeartbeat(tabId?: number): Promise<boolean> {
  if (!tabId) {
    return false;
  }

  const managedGroup = await sessionPool.findGroupByTab(tabId);
  return Boolean(managedGroup?.session);
}

async function rememberTabContext(tab: BrowserTab): Promise<void> {
  if (!tab.id || tab.windowId === undefined) {
    return;
  }

  await saveRuntimeState({
    lastFocusedTab: {
      tabId: tab.id,
      windowId: tab.windowId,
      groupId: tab.groupId,
      title: tab.title,
      url: tab.url,
    },
  });
}
