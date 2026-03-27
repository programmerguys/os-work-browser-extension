import { SessionPool } from "@/lib/session/session-pool";
import { IndicatorController } from "@/lib/indicator/indicator-controller";

interface ToolExecutionContext {
  getCurrentTabId(): Promise<number | undefined>;
  sessionPool: SessionPool;
  indicatorController: IndicatorController;
}

export class CurrentTabToolExecutor {
  constructor(private readonly context: ToolExecutionContext) {}

  async execute(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    switch (toolName) {
      case "browser_navigate":
        return await this.navigate(args);
      case "browser_back":
        return await this.goHistory("back");
      case "browser_forward":
        return await this.goHistory("forward");
      case "browser_reload":
        return await this.reload();
      case "browser_get_page_info":
        return await this.getPageInfo();
      case "browser_observe":
      case "browser_screenshot":
        return await this.observe();
      case "browser_done":
        return await this.markDone(args);
      default:
        throw new Error(`Unsupported browser extension tool: ${toolName}`);
    }
  }

  private async navigate(args: Record<string, unknown>): Promise<string> {
    const url = typeof args.url === "string" ? args.url : null;
    if (!url) {
      throw new Error("browser_navigate requires args.url");
    }

    const tab = await this.requireCurrentTab();
    await browser.tabs.update(tab.id!, { url });
    return `navigated:${url}`;
  }

  private async goHistory(direction: "back" | "forward"): Promise<string> {
    const tab = await this.requireCurrentTab();
    await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: (historyDirection) => {
        if (historyDirection === "back") {
          history.back();
          return;
        }

        history.forward();
      },
      args: [direction],
    });

    return `${direction}:${tab.id}`;
  }

  private async reload(): Promise<string> {
    const tab = await this.requireCurrentTab();
    const tabId = tab.id!;
    await browser.tabs.reload(tabId);
    return `reload:${tabId}`;
  }

  private async getPageInfo(): Promise<{
    tabId: number;
    title: string;
    url: string;
  }> {
    const tab = await this.requireCurrentTab();
    return {
      tabId: tab.id!,
      title: tab.title || "",
      url: tab.url || "",
    };
  }

  private async observe(): Promise<{
    title: string;
    url: string;
    text: string;
    screenshotBase64: string | null;
    mimeType: "image/png";
  }> {
    const tab = await this.requireCurrentTab();
    const [{ result }] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: () => {
        const lines: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const value = node.textContent?.replace(/\s+/g, " ").trim();
          if (!value) {
            continue;
          }

          const parent = node.parentElement;
          if (!parent) {
            continue;
          }

          const style = window.getComputedStyle(parent);
          if (style.display === "none" || style.visibility === "hidden") {
            continue;
          }

          const rect = parent.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) {
            continue;
          }

          lines.push(value);
        }

        return {
          title: document.title,
          url: location.href,
          text: lines.join("\n").slice(0, 20_000),
        };
      },
    });

    let screenshotBase64: string | null = null;
    try {
      const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      screenshotBase64 = dataUrl.replace(/^data:image\/png;base64,/, "");
    } catch {
      screenshotBase64 = null;
    }

    return {
      title: result?.title || tab.title || "",
      url: result?.url || tab.url || "",
      text: result?.text || "",
      screenshotBase64,
      mimeType: "image/png",
    };
  }

  private async markDone(args: Record<string, unknown>): Promise<string> {
    const status = typeof args.status === "string" ? args.status : "completed";
    const summary = typeof args.summary === "string" ? args.summary : "";
    const currentTabId = await this.context.getCurrentTabId();
    if (currentTabId === undefined) {
      return JSON.stringify({ status, summary });
    }

    const activeSession = await this.context.sessionPool.getActiveSession({
      tabId: currentTabId,
    });
    if (!activeSession) {
      return JSON.stringify({ status, summary });
    }

    const nextStatus = status === "waiting_user" ? "waiting-user" : "ready";
    const session = await this.context.sessionPool.updateSessionStatus(activeSession.sessionId, nextStatus);
    await this.context.indicatorController.syncSession(session);
    return JSON.stringify({ status, summary });
  }

  private async requireCurrentTab() {
    const tabId = await this.context.getCurrentTabId();
    if (tabId === undefined) {
      throw new Error("No active browser tab available for extension tool execution.");
    }

    return await browser.tabs.get(tabId);
  }
}
