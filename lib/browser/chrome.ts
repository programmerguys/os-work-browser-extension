import type {
  OsWorkRuntimeMessageMap,
  OsWorkRuntimeResponseMap,
  OsWorkBrowserAction,
} from "@/lib/runtime/messages";

export async function sendRuntimeMessage<Action extends OsWorkBrowserAction>(
  message: OsWorkRuntimeMessageMap[Action],
): Promise<OsWorkRuntimeResponseMap[Action]> {
  return await browser.runtime.sendMessage(message) as OsWorkRuntimeResponseMap[Action];
}

export async function queryActiveTab() {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  return tab;
}

export async function readExtensionStorage<T>(key: string): Promise<T | undefined> {
  const result = await browser.storage.local.get(key);
  return result[key] as T | undefined;
}
