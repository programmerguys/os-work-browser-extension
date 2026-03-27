import type {
  BrowserContextSnapshot,
  BrowserSessionRecord,
  BrowserSessionStatus,
  BrowserSidepanelState,
} from "@/lib/session/session-model";

export type OsWorkBrowserAction =
  | "get-browser-context"
  | "get-sidepanel-state"
  | "release-session"
  | "set-session-status";

export type OsWorkBackgroundControlAction =
  | "page-ready"
  | "switch-to-main-tab"
  | "dismiss-static-indicator-for-group"
  | "static-indicator-heartbeat"
  | "offscreen-keepalive";

export interface OsWorkRuntimeMessageMap {
  "get-browser-context": {
    action: "get-browser-context";
  };
  "get-sidepanel-state": {
    action: "get-sidepanel-state";
  };
  "release-session": {
    action: "release-session";
    sessionId: string;
  };
  "set-session-status": {
    action: "set-session-status";
    sessionId: string;
    status: BrowserSessionStatus;
  };
}

export interface OsWorkRuntimeResponseMap {
  "get-browser-context": {
    ok: true;
    context: BrowserContextSnapshot;
  };
  "get-sidepanel-state": {
    ok: true;
    state: BrowserSidepanelState;
  };
  "release-session": {
    ok: true;
  };
  "set-session-status": {
    ok: true;
    session: BrowserSessionRecord;
  };
}

export type OsWorkRuntimeMessage = OsWorkRuntimeMessageMap[OsWorkBrowserAction];
export type OsWorkRuntimeResponse = OsWorkRuntimeResponseMap[OsWorkBrowserAction];

export type OsWorkContentMessage =
  | { action: "show-agent-indicators" }
  | { action: "hide-agent-indicators" }
  | { action: "show-static-indicator" }
  | { action: "hide-static-indicator" };

export type OsWorkBackgroundControlMessage =
  | { action: "page-ready" }
  | { action: "switch-to-main-tab" }
  | { action: "dismiss-static-indicator-for-group" }
  | { action: "static-indicator-heartbeat" }
  | { action: "offscreen-keepalive" };

export type OsWorkExtensionMessage =
  | OsWorkRuntimeMessage
  | OsWorkBackgroundControlMessage;
