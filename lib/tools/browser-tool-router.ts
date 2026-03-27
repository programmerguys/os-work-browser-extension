import { IndicatorController } from "@/lib/indicator/indicator-controller";
import type { ExtensionLogger } from "@/lib/runtime/extension-logger";
import { SessionPool } from "@/lib/session/session-pool";
import { CdpTabController } from "@/lib/tools/cdp-tab-controller";

interface BrowserToolRouterContext {
  getCurrentTabId(): Promise<number | undefined>;
  sessionPool: SessionPool;
  indicatorController: IndicatorController;
  cdpTabController: CdpTabController;
  logger: ExtensionLogger;
}

export class BrowserToolRouter {
  constructor(private readonly context: BrowserToolRouterContext) {}

  async execute(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    this.context.logger.info("开始执行浏览器工具", {
      toolName,
      args: summarizeArgs(args),
    });

    const result = await this.executeInternal(toolName, args);

    this.context.logger.info("浏览器工具执行完成", {
      toolName,
    });
    return result;
  }

  async handleTabClosed(tabId: number): Promise<void> {
    await this.context.cdpTabController.releaseTab(tabId);
  }

  private async executeInternal(toolName: string, args: Record<string, unknown>): Promise<unknown> {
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
      case "browser_click":
        return await this.click(args, "left", 1);
      case "browser_double_click":
        return await this.click(args, "left", 2);
      case "browser_right_click":
        return await this.click(args, "right", 1);
      case "browser_hover":
        return await this.hover(args);
      case "browser_drag":
        return await this.drag(args);
      case "browser_scroll":
        return await this.scroll(args);
      case "browser_type":
        return await this.type(args);
      case "browser_key":
        return await this.key(args);
      case "browser_combo":
        return await this.combo(args);
      case "browser_create_tab":
        return await this.createTab(args);
      case "browser_close_tab":
        return await this.closeTab(args);
      case "browser_switch_tab":
        return await this.switchTab(args);
      case "browser_get_tab_list":
        return await this.getTabList();
      case "browser_evaluate":
        return await this.evaluate(args);
      case "browser_click_selector":
        return await this.clickSelector(args);
      case "browser_get_links":
        return await this.getLinks();
      case "browser_get_form_fields":
        return await this.getFormFields();
      case "browser_handle_dialog":
        return await this.handleDialog(args);
      case "browser_wait":
        return await this.wait(args);
      case "browser_done":
        return await this.markDone(args);
      default:
        throw new Error(`Unsupported browser extension tool: ${toolName}`);
    }
  }

  private async navigate(args: Record<string, unknown>): Promise<string> {
    const url = requireString(args.url, "browser_navigate requires args.url");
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

          if (parent.closest("[data-os-work-browser-overlay-root='1']")) {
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

  private async click(
    args: Record<string, unknown>,
    button: "left" | "right",
    clickCount: number,
  ): Promise<string> {
    const coordinates = requirePoint(args, "browser_click requires args.x and args.y");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.click(tab.id!, coordinates.x, coordinates.y, button, clickCount);
  }

  private async hover(args: Record<string, unknown>): Promise<string> {
    const coordinates = requirePoint(args, "browser_hover requires args.x and args.y");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.hover(tab.id!, coordinates.x, coordinates.y);
  }

  private async drag(args: Record<string, unknown>): Promise<string> {
    const fromX = requireNumber(args.fromX, "browser_drag requires args.fromX");
    const fromY = requireNumber(args.fromY, "browser_drag requires args.fromY");
    const toX = requireNumber(args.toX, "browser_drag requires args.toX");
    const toY = requireNumber(args.toY, "browser_drag requires args.toY");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.drag(tab.id!, fromX, fromY, toX, toY);
  }

  private async scroll(args: Record<string, unknown>): Promise<string> {
    const direction = args.direction === "up" || args.direction === "down" ? args.direction : null;
    if (!direction) {
      throw new Error("browser_scroll requires args.direction to be 'up' or 'down'.");
    }

    const amount = typeof args.amount === "number" ? args.amount : 1;
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.scroll(tab.id!, direction, amount);
  }

  private async type(args: Record<string, unknown>): Promise<string> {
    const text = requireString(args.text, "browser_type requires args.text");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.type(tab.id!, text);
  }

  private async key(args: Record<string, unknown>): Promise<string> {
    const key = requireString(args.key, "browser_key requires args.key");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.key(tab.id!, key);
  }

  private async combo(args: Record<string, unknown>): Promise<string> {
    const keys = requireString(args.keys, "browser_combo requires args.keys");
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.combo(tab.id!, keys);
  }

  private async createTab(args: Record<string, unknown>): Promise<string> {
    const currentTab = await this.requireCurrentTab();
    const url = typeof args.url === "string" ? args.url : undefined;
    const createdTab = await browser.tabs.create({
      active: true,
      ...(currentTab.windowId !== undefined ? { windowId: currentTab.windowId } : {}),
      ...(url ? { url } : {}),
    });

    if (!createdTab.id) {
      throw new Error("Browser failed to create a new tab.");
    }

    return String(createdTab.id);
  }

  private async closeTab(args: Record<string, unknown>): Promise<string> {
    const tabId = args.targetId !== undefined
      ? parseTargetTabId(args.targetId)
      : (await this.requireCurrentTab()).id;

    if (tabId === undefined) {
      throw new Error("No browser tab available to close.");
    }

    await this.context.cdpTabController.releaseTab(tabId);
    await browser.tabs.remove(tabId);
    return `closed:${tabId}`;
  }

  private async switchTab(args: Record<string, unknown>): Promise<string> {
    const targetId = parseTargetTabId(args.targetId);
    const targetTab = await browser.tabs.get(targetId);

    if (targetTab.windowId !== undefined) {
      await browser.windows.update(targetTab.windowId, { focused: true });
    }

    await browser.tabs.update(targetId, { active: true });
    return `active:${targetId}`;
  }

  private async getTabList(): Promise<Array<{
    targetId: string;
    title: string;
    url: string;
    active: boolean;
  }>> {
    const currentTab = await this.requireCurrentTab();
    const tabs = await browser.tabs.query(currentTab.windowId !== undefined ? { windowId: currentTab.windowId } : {});

    return tabs
      .filter((tab) => tab.id !== undefined)
      .map((tab) => ({
        targetId: String(tab.id),
        title: tab.title || "",
        url: tab.url || "",
        active: tab.active,
      }));
  }

  private async evaluate(args: Record<string, unknown>): Promise<string> {
    const expression = requireString(args.expression, "browser_evaluate requires args.expression");
    const tab = await this.requireCurrentTab();
    const [{ result }] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: (source) => globalThis.eval(source),
      args: [expression],
    });

    return stringifyToolResult(result);
  }

  private async clickSelector(args: Record<string, unknown>): Promise<string> {
    const selector = requireString(args.selector, "browser_click_selector requires args.selector");
    const tab = await this.requireCurrentTab();
    const [{ result }] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: (cssSelector) => {
        const element = document.querySelector<HTMLElement>(cssSelector);
        if (!element) {
          return false;
        }

        element.click();
        return true;
      },
      args: [selector],
    });

    if (!result) {
      throw new Error(`Unable to find selector in current page: ${selector}`);
    }

    return `clicked-selector:${selector}`;
  }

  private async getLinks(): Promise<string> {
    const tab = await this.requireCurrentTab();
    const [{ result }] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: () => {
        return Array.from(document.querySelectorAll("a"))
          .map((anchor) => ({
            text: anchor.textContent?.trim() ?? "",
            href: anchor.href,
          }))
          .filter((item) => item.text || item.href);
      },
    });

    return stringifyToolResult(result ?? []);
  }

  private async getFormFields(): Promise<string> {
    const tab = await this.requireCurrentTab();
    const [{ result }] = await browser.scripting.executeScript({
      target: { tabId: tab.id! },
      func: () => {
        return Array.from(document.querySelectorAll("input, textarea, select")).map((element) => {
          const htmlElement = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
          return {
            tagName: htmlElement.tagName.toLowerCase(),
            type: "type" in htmlElement ? htmlElement.type || null : null,
            name: htmlElement.getAttribute("name"),
            id: htmlElement.id || null,
            placeholder: "placeholder" in htmlElement ? htmlElement.placeholder || null : null,
            value: "value" in htmlElement ? htmlElement.value : null,
          };
        });
      },
    });

    return stringifyToolResult(result ?? []);
  }

  private async handleDialog(args: Record<string, unknown>): Promise<string> {
    if (typeof args.accept !== "boolean") {
      throw new Error("browser_handle_dialog requires args.accept");
    }

    const promptText = typeof args.promptText === "string" ? args.promptText : undefined;
    const tab = await this.requireCurrentTab();
    return await this.context.cdpTabController.handleDialog(tab.id!, args.accept, promptText);
  }

  private async wait(args: Record<string, unknown>): Promise<string> {
    const ms = requireNumber(args.ms, "browser_wait requires args.ms");
    await sleep(ms);
    return `waited:${ms}`;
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

function requirePoint(args: Record<string, unknown>, errorMessage: string): { x: number; y: number } {
  return {
    x: requireNumber(args.x, errorMessage),
    y: requireNumber(args.y, errorMessage),
  };
}

function requireString(value: unknown, errorMessage: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(errorMessage);
  }

  return value;
}

function requireNumber(value: unknown, errorMessage: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new Error(errorMessage);
  }

  return value;
}

function parseTargetTabId(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number(value);
  }

  throw new Error("browser tab targetId must be a numeric string.");
}

function stringifyToolResult(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value, null, 2);
}

function summarizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" && value.length > 80) {
      summary[key] = `${value.slice(0, 77)}...`;
      continue;
    }

    summary[key] = value;
  }

  return summary;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
