import type {
  BrowserRuntimeState,
  BrowserSessionRecord,
  NativeHostStatusSnapshot,
} from "@/lib/session/session-model";

const STORAGE_KEY = "oswork.browser.sessions.v1";
const RUNTIME_STATE_KEY = "oswork.browser.runtime.v1";
const NATIVE_HOST_STATE_KEY = "oswork.browser.native-host.v1";

interface SessionStoragePayload {
  version: 1;
  sessions: BrowserSessionRecord[];
}

export async function loadSessions(): Promise<BrowserSessionRecord[]> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const payload = result[STORAGE_KEY] as SessionStoragePayload | undefined;
  return payload?.sessions ?? [];
}

export async function loadRuntimeState(): Promise<BrowserRuntimeState> {
  const result = await browser.storage.local.get(RUNTIME_STATE_KEY);
  return (result[RUNTIME_STATE_KEY] as BrowserRuntimeState | undefined) ?? {
    lastFocusedTab: null,
  };
}

export async function saveRuntimeState(state: BrowserRuntimeState): Promise<void> {
  await browser.storage.local.set({
    [RUNTIME_STATE_KEY]: state,
  });
}

export async function updateRuntimeState(
  updater: (state: BrowserRuntimeState) => BrowserRuntimeState,
): Promise<BrowserRuntimeState> {
  const currentState = await loadRuntimeState();
  const nextState = updater(currentState);
  await saveRuntimeState(nextState);
  return nextState;
}

export async function loadNativeHostState(): Promise<NativeHostStatusSnapshot | null> {
  const result = await browser.storage.local.get(NATIVE_HOST_STATE_KEY);
  return (result[NATIVE_HOST_STATE_KEY] as NativeHostStatusSnapshot | undefined) ?? null;
}

export async function saveNativeHostState(state: NativeHostStatusSnapshot): Promise<void> {
  await browser.storage.local.set({
    [NATIVE_HOST_STATE_KEY]: state,
  });
}

export async function saveSessions(sessions: BrowserSessionRecord[]): Promise<void> {
  await browser.storage.local.set({
    [STORAGE_KEY]: {
      version: 1,
      sessions,
    } satisfies SessionStoragePayload,
  });
}

export async function upsertSession(session: BrowserSessionRecord): Promise<void> {
  const sessions = await loadSessions();
  const nextSessions = sessions.filter((candidate) => candidate.sessionId !== session.sessionId);
  nextSessions.unshift(session);
  await saveSessions(nextSessions);
}

export async function removeSession(sessionId: string): Promise<void> {
  const sessions = await loadSessions();
  await saveSessions(sessions.filter((candidate) => candidate.sessionId !== sessionId));
}

export async function findSessionBySessionId(sessionId: string): Promise<BrowserSessionRecord | null> {
  const sessions = await loadSessions();
  return sessions.find((candidate) => candidate.sessionId === sessionId) ?? null;
}

export async function findSessionByTabOrGroup(
  tabId?: number,
  groupId?: number,
): Promise<BrowserSessionRecord | null> {
  const sessions = await loadSessions();

  return sessions.find((candidate) => {
    if (groupId !== undefined && groupId >= 0) {
      return candidate.groupId === groupId;
    }

    if (tabId !== undefined) {
      return candidate.mainTabId === tabId;
    }

    return false;
  }) ?? null;
}

export async function findSessionByGroupId(groupId: number): Promise<BrowserSessionRecord | null> {
  const sessions = await loadSessions();
  return sessions.find((candidate) => candidate.groupId === groupId) ?? null;
}
