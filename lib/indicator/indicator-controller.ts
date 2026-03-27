import type { BrowserSessionRecord } from "@/lib/session/session-model";

type IndicatorMessage =
  | { action: "show-agent-indicators" }
  | { action: "hide-agent-indicators" }
  | { action: "show-static-indicator" }
  | { action: "hide-static-indicator" };

export class IndicatorController {
  async syncSession(session: BrowserSessionRecord): Promise<void> {
    if (session.status === "running") {
      await this.showAgentIndicators(session.groupId);
      await this.hideStaticIndicator(session.groupId);
      return;
    }

    await this.hideAgentIndicators(session.groupId);

    if (session.staticIndicatorDismissed) {
      await this.hideStaticIndicator(session.groupId);
      return;
    }

    await this.showStaticIndicator(session.groupId);
  }

  async hideAll(groupId: number): Promise<void> {
    await Promise.allSettled([
      this.hideAgentIndicators(groupId),
      this.hideStaticIndicator(groupId),
    ]);
  }

  async showAgentIndicators(groupId: number): Promise<void> {
    await this.broadcast(groupId, { action: "show-agent-indicators" });
  }

  async hideAgentIndicators(groupId: number): Promise<void> {
    await this.broadcast(groupId, { action: "hide-agent-indicators" });
  }

  async showStaticIndicator(groupId: number): Promise<void> {
    await this.broadcast(groupId, { action: "show-static-indicator" });
  }

  async hideStaticIndicator(groupId: number): Promise<void> {
    await this.broadcast(groupId, { action: "hide-static-indicator" });
  }

  private async broadcast(groupId: number, message: IndicatorMessage): Promise<void> {
    const tabs = await browser.tabs.query({ groupId });
    const tabIds = tabs
      .map((tab) => tab.id)
      .filter((tabId): tabId is number => tabId !== undefined);

    await Promise.allSettled(
      tabIds.map(async (tabId) => {
        await browser.tabs.sendMessage(tabId, message);
      }),
    );
  }
}
