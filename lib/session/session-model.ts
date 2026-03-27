export type BrowserSessionStatus = "ready" | "running" | "waiting-user";

export interface BrowserContextSnapshot {
  tabId?: number;
  windowId?: number;
  groupId?: number;
  url?: string;
  title?: string;
}

export interface BrowserSessionRecord {
  sessionId: string;
  groupId: number;
  mainTabId: number;
  windowId: number;
  title: string;
  status: BrowserSessionStatus;
  createdAt: string;
  updatedAt: string;
  lastKnownUrl?: string;
  lastKnownTitle?: string;
  staticIndicatorDismissed?: boolean;
}

export interface BrowserSidepanelState {
  activeTab: BrowserContextSnapshot;
  activeSession: BrowserSessionRecord | null;
  sessions: BrowserSessionRecord[];
  nativeHostState: NativeHostStatusSnapshot;
}

export interface BrowserRuntimeState {
  lastFocusedTab: BrowserContextSnapshot | null;
  lastBackgroundBootAt?: string;
  lastPageReadyAt?: string;
  lastBackgroundStartAttemptAt?: string;
  lastBackgroundStartError?: string;
  lastNativeHostConnectedAt?: string;
}

export interface NativeHostStatusSnapshot {
  connected: boolean;
  hostName: string;
  mcpConnected?: boolean;
  protocol?: string;
  capabilities?: string[];
  note?: string;
  lastError?: string;
  checkedAt?: string;
  connectionMode?: "background-port";
}

export interface ManagedTabGroup {
  chromeGroupId: number;
  session: BrowserSessionRecord | null;
  isUnmanaged: boolean;
}
