import { useEffect, useState } from "react";

import type {
  NativeHostStatusSnapshot,
  BrowserSessionRecord,
  BrowserSidepanelState,
} from "@/lib/session/session-model";
import { readExtensionStorage, sendRuntimeMessage } from "@/lib/browser/chrome";

const SESSION_STORAGE_KEY = "oswork.browser.sessions.v1";
const NATIVE_HOST_STORAGE_KEY = "oswork.browser.native-host.v1";

type NativeHostStatusState = NativeHostStatusSnapshot;

export function SidepanelApp() {
  const [state, setState] = useState<BrowserSidepanelState | null>(null);
  const [fallbackSessions, setFallbackSessions] = useState<BrowserSessionRecord[]>([]);
  const [fallbackNativeHostStatus, setFallbackNativeHostStatus] = useState<NativeHostStatusState | null>(null);

  async function refreshState() {
    const fallbackPayload = await readExtensionStorage<{
      version: number;
      sessions?: BrowserSessionRecord[];
    }>(SESSION_STORAGE_KEY);
    const fallbackNativeHostState = await readExtensionStorage<NativeHostStatusSnapshot>(
      NATIVE_HOST_STORAGE_KEY,
    );
    setFallbackSessions(fallbackPayload?.sessions ?? []);
    setFallbackNativeHostStatus(fallbackNativeHostState ?? null);

    try {
      const stateResult = await sendRuntimeMessage<"get-sidepanel-state">({
        action: "get-sidepanel-state",
      });

      setState(stateResult.state);
    } catch (error) {
      console.warn("Failed to refresh OSWork Browser state", error);
    }
  }

  useEffect(() => {
    void refreshState();

    const intervalId = window.setInterval(() => {
      void refreshState();
    }, 1500);

    const handleFocus = () => {
      void refreshState();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, []);

  async function releaseSession(sessionId: string) {
    await sendRuntimeMessage({
      action: "release-session",
      sessionId,
    } as const);
    await refreshState();
  }

  async function setSessionStatus(
    session: BrowserSessionRecord,
    status: BrowserSessionRecord["status"],
  ) {
    await sendRuntimeMessage<"set-session-status">({
      action: "set-session-status",
      sessionId: session.sessionId,
      status,
    });
    await refreshState();
  }

  const activeTab = state?.activeTab;
  const activeSession = state?.activeSession;
  const sessions = state?.sessions?.length ? state.sessions : fallbackSessions;
  const nativeHostStatus = state?.nativeHostState ?? fallbackNativeHostStatus;
  const visibleSession = activeSession ?? sessions[0] ?? null;
  const visibleTabTitle = activeTab?.title || visibleSession?.lastKnownTitle || "No active tab title yet";
  const visibleTabUrl = activeTab?.url || visibleSession?.lastKnownUrl || "Open any page to inspect browser context.";

  return (
    <main className="sidepanel-shell">
      <section className="hero-card">
        <p className="eyebrow">OSWork Browser</p>
        <h1>Browser sessions follow the agent.</h1>
        <p className="body-copy">
          Start a browser task in OSWork and the current tab group will be claimed automatically.
        </p>
      </section>

      <section className="context-card">
        <p className="section-title">Current tab</p>
        <p className="context-primary">{visibleTabTitle}</p>
        <p className="context-secondary">{visibleTabUrl}</p>
      </section>

      <section className="context-card">
        <p className="section-title">Native host</p>
        <p className="context-primary">
          {nativeHostStatus?.connected ? "Connected" : "Waiting to connect"}
        </p>
        <p className="context-secondary">
          {nativeHostStatus?.connected
            ? `${nativeHostStatus.hostName} · ${nativeHostStatus.protocol || "protocol unknown"}`
            : nativeHostStatus?.lastError || "The background bridge will reconnect automatically."}
        </p>
      </section>

      <section className="context-card">
        <div className="session-row">
          <div className="session-copy">
            <p className="section-title">Current session</p>
            <p className="context-primary">
              {visibleSession ? visibleSession.title : "No claimed tab group yet"}
            </p>
            <p className="context-secondary">
              {visibleSession
                ? `Group ${visibleSession.groupId} · ${visibleSession.status}`
                : "Open X and start a browser agent flow from OSWork."}
            </p>
          </div>

          {visibleSession ? (
            <button className="primary-button subtle-button" onClick={() => releaseSession(visibleSession.sessionId)}>
              Release
            </button>
          ) : (
            <span className="context-secondary">Awaiting browser agent</span>
          )}
        </div>
      </section>

      {visibleSession ? (
        <section className="context-card">
          <p className="section-title">Session state</p>
          <div className="button-row">
            <button className="status-button" onClick={() => setSessionStatus(visibleSession, "ready")}>
              Ready
            </button>
            <button className="status-button" onClick={() => setSessionStatus(visibleSession, "running")}>
              Running
            </button>
            <button className="status-button" onClick={() => setSessionStatus(visibleSession, "waiting-user")}>
              Waiting
            </button>
          </div>
        </section>
      ) : null}

      {sessions.length > 0 ? (
        <section className="context-card">
          <p className="section-title">Tracked groups</p>
          <div className="session-list">
            {sessions.map((session) => (
              <article className="session-list-item" key={session.sessionId}>
                <p className="session-list-title">{session.title}</p>
                <p className="session-list-meta">
                  Group {session.groupId} · {session.status}
                </p>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <button className="refresh-link" onClick={refreshState}>
        Refresh state
      </button>
    </main>
  );
}
