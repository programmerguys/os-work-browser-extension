import type {
  BrowserContextSnapshot,
  BrowserSessionRecord,
  BrowserSessionStatus,
  ManagedTabGroup,
} from "@/lib/session/session-model";
import {
  findSessionByGroupId,
  findSessionBySessionId,
  findSessionByTabOrGroup,
  loadSessions,
  removeSession,
  upsertSession,
} from "@/lib/session/session-store";

const OS_WORK_GROUP_TITLE = "OSWork";
const OS_WORK_GROUP_COLOR = "blue";

interface BrowserTab {
  id?: number;
  windowId?: number;
  groupId?: number;
  title?: string;
  url?: string;
}
type BrowserTabUpdateInfo = Parameters<Parameters<typeof browser.tabs.onUpdated.addListener>[0]>[1];

export class SessionPool {
  async listSessions(): Promise<BrowserSessionRecord[]> {
    const sessions = await loadSessions();
    return sessions.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async getActiveSession(context: BrowserContextSnapshot): Promise<BrowserSessionRecord | null> {
    return await findSessionByTabOrGroup(context.tabId, context.groupId);
  }

  async getSessionById(sessionId: string): Promise<BrowserSessionRecord | null> {
    return await findSessionBySessionId(sessionId);
  }

  async findGroupByTab(tabId: number): Promise<ManagedTabGroup | null> {
    const tab = await browser.tabs.get(tabId);
    if (tab.groupId === undefined || tab.groupId < 0) {
      return null;
    }

    const session = await findSessionByGroupId(tab.groupId);
    return {
      chromeGroupId: tab.groupId,
      session,
      isUnmanaged: session === null,
    };
  }

  async getMainTabId(tabId: number): Promise<number | null> {
    const managedGroup = await this.findGroupByTab(tabId);
    return managedGroup?.session?.mainTabId ?? null;
  }

  async createOrAdoptGroup(tab: BrowserTab): Promise<BrowserSessionRecord> {
    if (!tab.id || tab.windowId === undefined) {
      throw new Error("No active tab available.");
    }

    const managedGroup = await this.findGroupByTab(tab.id);
    if (managedGroup?.session) {
      return await this.refreshSessionMetadata(managedGroup.session, tab);
    }

    const chromeGroupId = managedGroup?.chromeGroupId ?? await browser.tabs.group({ tabIds: [tab.id] });
    await browser.tabGroups.update(chromeGroupId, {
      title: OS_WORK_GROUP_TITLE,
      color: OS_WORK_GROUP_COLOR,
      collapsed: false,
    });

    const now = new Date().toISOString();
    const session: BrowserSessionRecord = {
      sessionId: crypto.randomUUID(),
      groupId: chromeGroupId,
      mainTabId: tab.id,
      windowId: tab.windowId,
      title: tab.title || "Untitled tab",
      status: "ready",
      createdAt: now,
      updatedAt: now,
      lastKnownTitle: tab.title,
      lastKnownUrl: tab.url,
      staticIndicatorDismissed: false,
    };

    await upsertSession(session);
    return session;
  }

  async adoptOrphanedGroup(tabId: number, chromeGroupId: number): Promise<BrowserSessionRecord> {
    const tab = await browser.tabs.get(tabId);
    if (!tab.id || tab.windowId === undefined) {
      throw new Error("Tab is not available for adoption.");
    }

    if (tab.groupId !== chromeGroupId) {
      throw new Error(`Tab ${tabId} is not part of group ${chromeGroupId}.`);
    }

    return await this.createOrAdoptGroup(tab);
  }

  async releaseSession(sessionId: string): Promise<void> {
    const session = await findSessionBySessionId(sessionId);
    if (!session) {
      return;
    }

    const tabs = await browser.tabs.query({ groupId: session.groupId });
    const tabIds = tabs
      .map((tab) => tab.id)
      .filter((candidate): candidate is number => candidate !== undefined);

    if (tabIds.length === 1) {
      await browser.tabs.ungroup(tabIds[0]);
    } else if (tabIds.length > 1) {
      await browser.tabs.ungroup(tabIds as [number, ...number[]]);
    }

    await removeSession(sessionId);
  }

  async updateSessionStatus(
    sessionId: string,
    status: BrowserSessionStatus,
  ): Promise<BrowserSessionRecord> {
    const session = await findSessionBySessionId(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const nextSession: BrowserSessionRecord = {
      ...session,
      status,
      updatedAt: new Date().toISOString(),
    };

    await upsertSession(nextSession);
    return nextSession;
  }

  async dismissStaticIndicatorsForGroup(groupId: number): Promise<BrowserSessionRecord | null> {
    const session = await findSessionByGroupId(groupId);
    if (!session) {
      return null;
    }

    const nextSession: BrowserSessionRecord = {
      ...session,
      staticIndicatorDismissed: true,
      updatedAt: new Date().toISOString(),
    };

    await upsertSession(nextSession);
    return nextSession;
  }

  async handleTabClosed(tabId: number): Promise<void> {
    const sessions = await loadSessions();
    const targetSession = sessions.find((session) => session.mainTabId === tabId);
    if (targetSession) {
      await removeSession(targetSession.sessionId);
    }
  }

  async handleGroupClosed(groupId: number): Promise<void> {
    const session = await findSessionByGroupId(groupId);
    if (session) {
      await removeSession(session.sessionId);
    }
  }

  async handleTabUpdated(
    tabId: number,
    changeInfo: BrowserTabUpdateInfo,
    tab: BrowserTab,
  ): Promise<BrowserSessionRecord | null> {
    if (!changeInfo.title && !changeInfo.url) {
      return null;
    }

    const session = await findSessionByTabOrGroup(tabId, tab.groupId);
    if (!session) {
      return null;
    }

    return await this.refreshSessionMetadata(session, tab, changeInfo);
  }

  private async refreshSessionMetadata(
    session: BrowserSessionRecord,
    tab: BrowserTab,
    changeInfo?: BrowserTabUpdateInfo,
  ): Promise<BrowserSessionRecord> {
    const nextSession: BrowserSessionRecord = {
      ...session,
      updatedAt: new Date().toISOString(),
      title: tab.title || session.title,
      lastKnownTitle: changeInfo?.title ?? tab.title,
      lastKnownUrl: changeInfo?.url ?? tab.url,
    };

    await upsertSession(nextSession);
    return nextSession;
  }
}
