import type { ExtensionLogger } from "@/lib/runtime/extension-logger";

const CDP_PROTOCOL_VERSION = "1.3";
const DRAG_MOVE_STEPS = 8;

interface CdpTabControllerOptions {
  logger: ExtensionLogger;
}

interface ChromeApi {
  debugger: ChromeDebuggerApi;
  runtime: {
    lastError?: {
      message?: string;
    };
  };
}

interface ChromeDebuggerApi {
  onDetach: {
    addListener(listener: (source: ChromeDebuggerDebuggee, reason: string) => void): void;
  };
  attach(debuggee: ChromeDebuggerDebuggee, requiredVersion: string, callback: () => void): void;
  detach(debuggee: ChromeDebuggerDebuggee, callback: () => void): void;
  sendCommand(
    debuggee: ChromeDebuggerDebuggee,
    method: string,
    callback: (result: unknown) => void,
  ): void;
  sendCommand(
    debuggee: ChromeDebuggerDebuggee,
    method: string,
    params: Record<string, unknown>,
    callback: (result: unknown) => void,
  ): void;
}

interface ChromeDebuggerDebuggee {
  tabId?: number;
}

interface ViewportMetrics {
  width: number;
  height: number;
}

type MouseButton = "left" | "middle" | "right";

type CdpKeyboardModifier = "Alt" | "Control" | "Meta" | "Shift";

interface KeyDefinition {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  text?: string;
}

interface KeyDispatchPayload {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  modifiers: number;
  text?: string;
}

export class CdpTabController {
  private readonly logger: ExtensionLogger;
  private readonly attachedTabIds = new Set<number>();
  private readonly chromeApi = getChromeApi();

  constructor(options: CdpTabControllerOptions) {
    this.logger = options.logger;
    this.chromeApi.debugger.onDetach.addListener((source, reason) => {
      if (source.tabId === undefined) {
        return;
      }

      this.attachedTabIds.delete(source.tabId);
      this.logger.warn("CDP 已断开", {
        tabId: source.tabId,
        reason,
      });
    });
  }

  async click(tabId: number, x: number, y: number, button: MouseButton = "left", clickCount = 1): Promise<string> {
    const point = await this.resolveNormalizedPoint(tabId, x, y);
    await this.moveMouse(tabId, point.x, point.y);

    for (let index = 1; index <= clickCount; index += 1) {
      await this.dispatchMouseEvent(tabId, {
        type: "mousePressed",
        x: point.x,
        y: point.y,
        button,
        clickCount: index,
      });
      await this.dispatchMouseEvent(tabId, {
        type: "mouseReleased",
        x: point.x,
        y: point.y,
        button,
        clickCount: index,
      });
    }

    return `clicked:${button}:${point.x},${point.y}`;
  }

  async hover(tabId: number, x: number, y: number): Promise<string> {
    const point = await this.resolveNormalizedPoint(tabId, x, y);
    await this.moveMouse(tabId, point.x, point.y);
    return `hover:${point.x},${point.y}`;
  }

  async drag(tabId: number, fromX: number, fromY: number, toX: number, toY: number): Promise<string> {
    const from = await this.resolveNormalizedPoint(tabId, fromX, fromY);
    const to = await this.resolveNormalizedPoint(tabId, toX, toY);

    await this.moveMouse(tabId, from.x, from.y);
    await this.dispatchMouseEvent(tabId, {
      type: "mousePressed",
      x: from.x,
      y: from.y,
      button: "left",
      clickCount: 1,
    });

    for (let step = 1; step <= DRAG_MOVE_STEPS; step += 1) {
      await this.dispatchMouseEvent(tabId, {
        type: "mouseMoved",
        x: interpolate(from.x, to.x, step / DRAG_MOVE_STEPS),
        y: interpolate(from.y, to.y, step / DRAG_MOVE_STEPS),
        button: "left",
        buttons: 1,
      });
    }

    await this.dispatchMouseEvent(tabId, {
      type: "mouseReleased",
      x: to.x,
      y: to.y,
      button: "left",
      clickCount: 1,
    });

    return `drag:${from.x},${from.y}->${to.x},${to.y}`;
  }

  async scroll(tabId: number, direction: "up" | "down", amount = 1): Promise<string> {
    const viewport = await this.getViewportMetrics(tabId);
    const x = Math.round(viewport.width / 2);
    const y = Math.round(viewport.height / 2);
    const deltaY = Math.round(viewport.height * 0.65 * Math.max(1, amount)) * (direction === "down" ? 1 : -1);

    await this.dispatchMouseEvent(tabId, {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
    });

    return `scroll:${direction}:${deltaY}`;
  }

  async type(tabId: number, text: string): Promise<string> {
    await this.sendCommand(tabId, "Input.insertText", { text });
    return `typed:${text.length}`;
  }

  async key(tabId: number, key: string): Promise<string> {
    const normalizedKey = normalizeKeyInput(key);
    if (normalizedKey.length === 1 && isPrintableCharacter(normalizedKey)) {
      await this.sendCommand(tabId, "Input.insertText", { text: normalizedKey });
      return `key:${normalizedKey}`;
    }

    await this.pressKeyStroke(tabId, normalizedKey, []);
    return `key:${normalizedKey}`;
  }

  async combo(tabId: number, value: string): Promise<string> {
    const segments = value
      .split("+")
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (segments.length === 0) {
      throw new Error("browser_combo requires at least one key segment.");
    }

    const modifierNames: CdpKeyboardModifier[] = [];
    let keySegment: string | null = null;

    for (const segment of segments) {
      const modifier = resolveModifier(segment);
      if (modifier) {
        modifierNames.push(modifier);
        continue;
      }

      keySegment = segment;
    }

    if (!keySegment) {
      throw new Error("browser_combo requires one non-modifier key.");
    }

    await this.pressKeyStroke(tabId, normalizeKeyInput(keySegment), modifierNames);
    return `combo:${normalizeCombo(value)}`;
  }

  async handleDialog(tabId: number, accept: boolean, promptText?: string): Promise<string> {
    await this.sendCommand(tabId, "Page.handleJavaScriptDialog", accept
      ? {
          accept: true,
          ...(promptText ? { promptText } : {}),
        }
      : { accept: false });

    return `dialog:${accept ? "accepted" : "dismissed"}`;
  }

  async releaseTab(tabId: number): Promise<void> {
    if (!this.attachedTabIds.has(tabId)) {
      return;
    }

    const debuggee = this.toDebuggee(tabId);
    await this.callChromeDebugger<void>((callback) => {
      this.chromeApi.debugger.detach(debuggee, () => {
        callback(undefined);
      });
    }).catch((error) => {
      this.logger.warn("CDP detach 失败，已忽略", {
        tabId,
        error: normalizeError(error).message,
      });
    });
    this.attachedTabIds.delete(tabId);
  }

  private async pressKeyStroke(tabId: number, key: string, modifiers: CdpKeyboardModifier[]): Promise<void> {
    let modifierMask = 0;

    for (const modifier of modifiers) {
      modifierMask |= modifierToMask(modifier);
      const payload = createModifierDispatchPayload(modifier, modifierMask);
      await this.dispatchKeyEvent(tabId, "rawKeyDown", payload);
    }

    const keyDefinition = resolveKeyDefinition(key);
    const keyPayload: KeyDispatchPayload = {
      key: keyDefinition.key,
      code: keyDefinition.code,
      windowsVirtualKeyCode: keyDefinition.windowsVirtualKeyCode,
      modifiers: modifierMask,
      ...(modifiers.length === 0 && keyDefinition.text ? { text: keyDefinition.text } : {}),
    };

    if (keyDefinition.text && modifiers.length === 0) {
      await this.dispatchKeyEvent(tabId, "keyDown", keyPayload);
      await this.dispatchKeyEvent(tabId, "char", keyPayload);
      await this.dispatchKeyEvent(tabId, "keyUp", {
        ...keyPayload,
        text: undefined,
      });
    } else {
      await this.dispatchKeyEvent(tabId, "rawKeyDown", keyPayload);
      await this.dispatchKeyEvent(tabId, "keyUp", {
        ...keyPayload,
        text: undefined,
      });
    }

    for (const modifier of [...modifiers].reverse()) {
      modifierMask &= ~modifierToMask(modifier);
      const payload = createModifierDispatchPayload(modifier, modifierMask);
      await this.dispatchKeyEvent(tabId, "keyUp", payload);
    }
  }

  private async dispatchMouseEvent(
    tabId: number,
    params: Record<string, unknown>,
  ): Promise<void> {
    await this.sendCommand(tabId, "Input.dispatchMouseEvent", params);
  }

  private async moveMouse(tabId: number, x: number, y: number): Promise<void> {
    await this.dispatchMouseEvent(tabId, {
      type: "mouseMoved",
      x,
      y,
      button: "none",
    });
  }

  private async dispatchKeyEvent(
    tabId: number,
    type: "char" | "keyDown" | "keyUp" | "rawKeyDown",
    payload: KeyDispatchPayload,
  ): Promise<void> {
    await this.sendCommand(tabId, "Input.dispatchKeyEvent", {
      type,
      key: payload.key,
      code: payload.code,
      windowsVirtualKeyCode: payload.windowsVirtualKeyCode,
      nativeVirtualKeyCode: payload.windowsVirtualKeyCode,
      modifiers: payload.modifiers,
      ...(payload.text ? { text: payload.text, unmodifiedText: payload.text } : {}),
    });
  }

  private async resolveNormalizedPoint(tabId: number, x: number, y: number): Promise<{ x: number; y: number }> {
    const viewport = await this.getViewportMetrics(tabId);
    return {
      x: normalizedToPixels(x, viewport.width),
      y: normalizedToPixels(y, viewport.height),
    };
  }

  private async getViewportMetrics(tabId: number): Promise<ViewportMetrics> {
    const metrics = await this.sendCommand<{
      cssLayoutViewport?: { clientWidth?: number; clientHeight?: number };
      layoutViewport?: { clientWidth?: number; clientHeight?: number };
      cssVisualViewport?: { clientWidth?: number; clientHeight?: number };
      visualViewport?: { clientWidth?: number; clientHeight?: number };
    }>(tabId, "Page.getLayoutMetrics");

    const width = metrics.cssLayoutViewport?.clientWidth
      ?? metrics.layoutViewport?.clientWidth
      ?? metrics.cssVisualViewport?.clientWidth
      ?? metrics.visualViewport?.clientWidth;
    const height = metrics.cssLayoutViewport?.clientHeight
      ?? metrics.layoutViewport?.clientHeight
      ?? metrics.cssVisualViewport?.clientHeight
      ?? metrics.visualViewport?.clientHeight;

    if (!width || !height) {
      throw new Error("Unable to resolve CDP viewport metrics for current tab.");
    }

    return {
      width,
      height,
    };
  }

  private async sendCommand<Result = unknown>(
    tabId: number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Result> {
    await this.ensureAttached(tabId);
    const debuggee = this.toDebuggee(tabId);

    return await this.callChromeDebugger<Result>((callback) => {
      if (params === undefined) {
        this.chromeApi.debugger.sendCommand(debuggee, method, callback);
        return;
      }

      this.chromeApi.debugger.sendCommand(debuggee, method, params, callback);
    }).catch(async (error) => {
      if (!isDetachedError(error)) {
        throw normalizeError(error);
      }

      this.logger.warn("CDP 已丢失，将重新附着后重试", {
        tabId,
        method,
        error: normalizeError(error).message,
      });
      this.attachedTabIds.delete(tabId);
      await this.ensureAttached(tabId);
      return await this.callChromeDebugger<Result>((callback) => {
        if (params === undefined) {
          this.chromeApi.debugger.sendCommand(debuggee, method, callback);
          return;
        }

        this.chromeApi.debugger.sendCommand(debuggee, method, params, callback);
      });
    });
  }

  private async ensureAttached(tabId: number): Promise<void> {
    if (this.attachedTabIds.has(tabId)) {
      return;
    }

    const debuggee = this.toDebuggee(tabId);
    await this.callChromeDebugger<void>((callback) => {
      this.chromeApi.debugger.attach(debuggee, CDP_PROTOCOL_VERSION, () => {
        callback(undefined);
      });
    }).catch((error) => {
      if (!isAlreadyAttachedError(error)) {
        throw normalizeError(error);
      }
    });

    this.attachedTabIds.add(tabId);
    await this.sendCommand(tabId, "Page.enable");

    this.logger.info("CDP 已附着到标签页", {
      tabId,
    });
  }

  private toDebuggee(tabId: number): ChromeDebuggerDebuggee {
    return { tabId };
  }

  private async callChromeDebugger<Result>(
    executor: (callback: (value: unknown) => void) => void,
  ): Promise<Result> {
    return await new Promise<Result>((resolve, reject) => {
      executor((value) => {
        const runtimeError = this.chromeApi.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        resolve(value as Result);
      });
    });
  }
}

function getChromeApi(): ChromeApi {
  const chromeApi = (globalThis as typeof globalThis & { chrome?: ChromeApi }).chrome;
  if (!chromeApi?.debugger || !chromeApi.runtime) {
    throw new Error("Chrome debugger API is unavailable in the current extension runtime.");
  }

  return chromeApi;
}

function normalizeKeyInput(value: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error("Key value must not be empty.");
  }

  const alias = KEY_ALIASES[normalized.toLowerCase()];
  return alias ?? normalized;
}

function resolveKeyDefinition(key: string): KeyDefinition {
  const predefined = PREDEFINED_KEYS[key];
  if (predefined) {
    return predefined;
  }

  if (key.length === 1) {
    return createPrintableKeyDefinition(key);
  }

  throw new Error(`Unsupported key for CDP dispatch: ${key}`);
}

function createPrintableKeyDefinition(key: string): KeyDefinition {
  const upper = key.toUpperCase();
  const keyCode = upper.charCodeAt(0);

  if (/^[a-z]$/i.test(key)) {
    return {
      key,
      code: `Key${upper}`,
      windowsVirtualKeyCode: keyCode,
      text: key,
    };
  }

  if (/^[0-9]$/.test(key)) {
    return {
      key,
      code: `Digit${key}`,
      windowsVirtualKeyCode: keyCode,
      text: key,
    };
  }

  if (key === " ") {
    return {
      key: " ",
      code: "Space",
      windowsVirtualKeyCode: 32,
      text: " ",
    };
  }

  return {
    key,
    code: "",
    windowsVirtualKeyCode: keyCode,
    text: key,
  };
}

function createModifierDispatchPayload(modifier: CdpKeyboardModifier, modifiers: number): KeyDispatchPayload {
  const definition = MODIFIER_KEYS[modifier];
  return {
    key: definition.key,
    code: definition.code,
    windowsVirtualKeyCode: definition.windowsVirtualKeyCode,
    modifiers,
  };
}

function resolveModifier(value: string): CdpKeyboardModifier | null {
  switch (value.trim().toLowerCase()) {
    case "alt":
    case "option":
      return "Alt";
    case "cmd":
    case "command":
    case "meta":
      return "Meta";
    case "ctrl":
    case "control":
      return "Control";
    case "shift":
      return "Shift";
    default:
      return null;
  }
}

function modifierToMask(modifier: CdpKeyboardModifier): number {
  switch (modifier) {
    case "Alt":
      return 1;
    case "Control":
      return 2;
    case "Meta":
      return 4;
    case "Shift":
      return 8;
  }
}

function normalizedToPixels(value: number, dimension: number): number {
  const safeValue = Math.max(0, Math.min(999, value));
  return Math.round((safeValue / 999) * Math.max(0, dimension - 1));
}

function interpolate(from: number, to: number, ratio: number): number {
  return Math.round(from + (to - from) * ratio);
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function isAlreadyAttachedError(error: unknown): boolean {
  const message = normalizeError(error).message.toLowerCase();
  return message.includes("already attached");
}

function isDetachedError(error: unknown): boolean {
  const message = normalizeError(error).message.toLowerCase();
  return message.includes("cannot access a chrome://")
    || message.includes("debugger is not attached")
    || message.includes("target closed");
}

function normalizeCombo(value: string): string {
  return value
    .split("+")
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join("+");
}

function isPrintableCharacter(value: string): boolean {
  return value.length === 1 && value >= " " && value !== "\u007f";
}

const MODIFIER_KEYS: Record<CdpKeyboardModifier, Omit<KeyDefinition, "text">> = {
  Alt: {
    key: "Alt",
    code: "AltLeft",
    windowsVirtualKeyCode: 18,
  },
  Control: {
    key: "Control",
    code: "ControlLeft",
    windowsVirtualKeyCode: 17,
  },
  Meta: {
    key: "Meta",
    code: "MetaLeft",
    windowsVirtualKeyCode: 91,
  },
  Shift: {
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
  },
};

const PREDEFINED_KEYS: Record<string, KeyDefinition> = {
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
};

const KEY_ALIASES: Record<string, string> = {
  backspace: "Backspace",
  del: "Delete",
  delete: "Delete",
  down: "ArrowDown",
  end: "End",
  enter: "Enter",
  esc: "Escape",
  escape: "Escape",
  home: "Home",
  left: "ArrowLeft",
  pagedown: "PageDown",
  pageup: "PageUp",
  return: "Enter",
  right: "ArrowRight",
  space: "Space",
  tab: "Tab",
  up: "ArrowUp",
};
