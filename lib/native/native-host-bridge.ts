import type { NativeHostStatusSnapshot } from "@/lib/session/session-model";

const NATIVE_HOST_NAME = "com.oswork.browser_extension";
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const RESPONSE_TIMEOUT_MS = 10_000;

type NativePort = ReturnType<typeof browser.runtime.connectNative>;

type NativeHostInboundMessage =
  | { type: "pong" }
  | {
    type: "status_response";
    protocol: string;
    nativeHostInstalled: true;
    mcpConnected: boolean;
    capabilities: string[];
    hostName: string;
  }
  | {
    type: "browser_claim_current_tab";
    payload: {
      sessionStatus: "ready" | "running" | "waiting-user";
      workspaceRoot: string;
      title?: string;
      url?: string;
    };
  }
  | {
    type: "execute_tool";
    requestId: string;
    toolName: string;
    args: Record<string, unknown>;
  };

type NativeHostOutboundMessage =
  | { type: "ping" }
  | { type: "get_status" }
  | {
    type: "tool_response";
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  };

type NativeHostStatusListener = (status: NativeHostStatusSnapshot) => Promise<void> | void;
type NativeHostClaimListener = (event: Extract<NativeHostInboundMessage, { type: "browser_claim_current_tab" }>) => Promise<void> | void;
type NativeHostToolRequestListener = (event: Extract<NativeHostInboundMessage, { type: "execute_tool" }>) => Promise<void> | void;

export class NativeHostBridge {
  private port: NativePort | null = null;
  private readonly statusListeners = new Set<NativeHostStatusListener>();
  private readonly claimListeners = new Set<NativeHostClaimListener>();
  private readonly toolRequestListeners = new Set<NativeHostToolRequestListener>();
  private connectPromise: Promise<boolean> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
  private readonly responseQueue: Array<{
    type: NativeHostInboundMessage["type"];
    resolve: (message: NativeHostInboundMessage) => void;
    reject: (error: Error) => void;
    timeoutId: ReturnType<typeof setTimeout>;
  }> = [];
  private status: NativeHostStatusSnapshot = {
    connected: false,
    hostName: NATIVE_HOST_NAME,
    mcpConnected: false,
    connectionMode: "background-port",
    lastError: "Native host has not connected yet.",
  };

  addStatusListener(listener: NativeHostStatusListener): () => void {
    this.statusListeners.add(listener);
    void listener(this.status);

    return () => {
      this.statusListeners.delete(listener);
    };
  }

  addClaimListener(listener: NativeHostClaimListener): () => void {
    this.claimListeners.add(listener);
    return () => {
      this.claimListeners.delete(listener);
    };
  }

  addToolRequestListener(listener: NativeHostToolRequestListener): () => void {
    this.toolRequestListeners.add(listener);
    return () => {
      this.toolRequestListeners.delete(listener);
    };
  }

  getStatus(): NativeHostStatusSnapshot {
    return this.status;
  }

  async start(): Promise<boolean> {
    return await this.ensureConnected();
  }

  async stop(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.rejectAllWaiters(new Error("Native host bridge stopped."));
    this.disposePort();
  }

  async ensureConnected(): Promise<boolean> {
    if (this.port) {
      return true;
    }

    if (this.connectPromise) {
      return await this.connectPromise;
    }

    this.connectPromise = this.connectInternal();
    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  private async connectInternal(): Promise<boolean> {
    try {
      const port = browser.runtime.connectNative(NATIVE_HOST_NAME);
      this.attachPort(port);

      await this.requestWithPort(port, "pong", { type: "ping" });
      const statusResponse = await this.requestWithPort(port, "status_response", { type: "get_status" }) as Extract<NativeHostInboundMessage, { type: "status_response" }>;

      this.reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
      await this.updateStatus({
        connected: true,
        hostName: statusResponse.hostName,
        mcpConnected: statusResponse.mcpConnected,
        protocol: statusResponse.protocol,
        capabilities: statusResponse.capabilities,
        checkedAt: new Date().toISOString(),
        connectionMode: "background-port",
      });

      return true;
    } catch (error) {
      this.rejectAllWaiters(this.normalizeError(error));
      this.disposePort();
      await this.updateStatus({
        connected: false,
        hostName: NATIVE_HOST_NAME,
        mcpConnected: false,
        lastError: this.normalizeError(error).message,
        checkedAt: new Date().toISOString(),
        connectionMode: "background-port",
      });
      this.scheduleReconnect();
      return false;
    }
  }

  private async request(
    expectedType: NativeHostInboundMessage["type"],
    message: NativeHostOutboundMessage,
  ): Promise<NativeHostInboundMessage> {
    const connected = await this.ensureConnected();
    if (!connected || !this.port) {
      throw new Error("Native host is not connected.");
    }

    return await this.requestWithPort(this.port, expectedType, message);
  }

  private async requestWithPort(
    port: NativePort,
    expectedType: NativeHostInboundMessage["type"],
    message: NativeHostOutboundMessage,
  ): Promise<NativeHostInboundMessage> {
    return await new Promise<NativeHostInboundMessage>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.removeResponseWaiter(resolve);
        reject(new Error(`Timed out waiting for native host response: ${expectedType}`));
      }, RESPONSE_TIMEOUT_MS);

      this.responseQueue.push({
        type: expectedType,
        resolve,
        reject,
        timeoutId,
      });

      try {
        port.postMessage(message);
      } catch (error) {
        clearTimeout(timeoutId);
        this.removeResponseWaiter(resolve);
        reject(this.normalizeError(error));
      }
    });
  }

  private attachPort(port: NativePort): void {
    this.disposePort();
    this.port = port;
    port.onMessage.addListener(this.handlePortMessage);
    port.onDisconnect.addListener(this.handlePortDisconnect);
  }

  private disposePort(): void {
    if (!this.port) {
      return;
    }

    this.port.onMessage.removeListener(this.handlePortMessage);
    this.port.onDisconnect.removeListener(this.handlePortDisconnect);

    try {
      this.port.disconnect();
    } catch {
      // Ignore disconnect failures during teardown.
    }

    this.port = null;
  }

  private readonly handlePortMessage = (message: NativeHostInboundMessage) => {
    if (message.type === "browser_claim_current_tab") {
      void Promise.allSettled(
        [...this.claimListeners].map(async (listener) => {
          await listener(message);
        }),
      );
      return;
    }

    if (message.type === "execute_tool") {
      void Promise.allSettled(
        [...this.toolRequestListeners].map(async (listener) => {
          await listener(message);
        }),
      );
      return;
    }

    const waiter = this.responseQueue.find((candidate) => candidate.type === message.type);
    if (!waiter) {
      if (message.type === "status_response") {
        void this.updateStatus({
          connected: true,
          hostName: message.hostName,
          mcpConnected: message.mcpConnected,
          protocol: message.protocol,
          capabilities: message.capabilities,
          checkedAt: new Date().toISOString(),
          connectionMode: "background-port",
        });
      }
      return;
    }

    clearTimeout(waiter.timeoutId);
    this.removeResponseWaiter(waiter.resolve);
    waiter.resolve(message);
  };

  private readonly handlePortDisconnect = () => {
    const disconnectError = new Error(
      browser.runtime.lastError?.message || "Native host disconnected.",
    );

    this.rejectAllWaiters(disconnectError);
    this.disposePort();
    void this.updateStatus({
      connected: false,
      hostName: NATIVE_HOST_NAME,
      mcpConnected: false,
      lastError: disconnectError.message,
      checkedAt: new Date().toISOString(),
      connectionMode: "background-port",
    });
    this.scheduleReconnect();
  };

  private rejectAllWaiters(error: Error): void {
    for (const waiter of this.responseQueue) {
      clearTimeout(waiter.timeoutId);
      waiter.reject(error);
    }

    this.responseQueue.length = 0;
  }

  private removeResponseWaiter(resolve: (message: NativeHostInboundMessage) => void): void {
    const index = this.responseQueue.findIndex((candidate) => candidate.resolve === resolve);
    if (index >= 0) {
      this.responseQueue.splice(index, 1);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.ensureConnected();
    }, this.reconnectDelayMs);

    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, MAX_RECONNECT_DELAY_MS);
  }

  private async updateStatus(status: NativeHostStatusSnapshot): Promise<void> {
    this.status = status;

    await Promise.allSettled(
      [...this.statusListeners].map(async (listener) => {
        await listener(status);
      }),
    );
  }

  private normalizeError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
  }

  sendToolResponse(
    requestId: string,
    response: { ok: true; result: unknown } | { ok: false; error: string },
  ): void {
    if (!this.port) {
      return;
    }

    const message: NativeHostOutboundMessage = response.ok
      ? {
        type: "tool_response",
        requestId,
        ok: true,
        result: response.result,
      }
      : {
        type: "tool_response",
        requestId,
        ok: false,
        error: response.error,
      };

    this.port.postMessage(message);
  }
}
