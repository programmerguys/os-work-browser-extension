import type { OsWorkContentMessage } from "@/lib/runtime/messages";

const ACTIVE_BORDER_ID = "oswork-agent-glow-border";
const ACTIVE_CONTAINER_ID = "oswork-agent-stop-container";
const STATIC_CONTAINER_ID = "oswork-static-indicator-container";
const ACTIVE_STYLE_ID = "oswork-agent-animation-styles";
const HEARTBEAT_INTERVAL_MS = 5_000;

export default defineContentScript({
  matches: ["<all_urls>"],
  main() {
    void browser.runtime.sendMessage({
      action: "page-ready",
    }).catch(() => {
      // Ignore worker restarts during page bootstrap.
    });

    let activeBorder: HTMLDivElement | null = null;
    let activeContainer: HTMLDivElement | null = null;
    let staticContainer: HTMLDivElement | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    browser.runtime.onMessage.addListener((message: OsWorkContentMessage) => {
      switch (message.action) {
        case "show-agent-indicators":
          showAgentIndicators();
          return { ok: true };
        case "hide-agent-indicators":
          hideAgentIndicators();
          return { ok: true };
        case "show-static-indicator":
          showStaticIndicator();
          return { ok: true };
        case "hide-static-indicator":
          hideStaticIndicator();
          return { ok: true };
      }
    });

    window.addEventListener("beforeunload", () => {
      hideAgentIndicators();
      hideStaticIndicator();
    });

    function showAgentIndicators() {
      ensureAnimationStyles();

      if (!activeBorder) {
        activeBorder = document.createElement("div");
        activeBorder.id = ACTIVE_BORDER_ID;
        activeBorder.style.cssText = [
          "position: fixed",
          "inset: 0",
          "pointer-events: none",
          "z-index: 2147483646",
          "opacity: 0",
          "transition: opacity 0.3s ease-in-out",
          "animation: oswork-pulse 2s ease-in-out infinite",
          "box-shadow: inset 0 0 10px rgba(76, 129, 255, 0.35), inset 0 0 22px rgba(76, 129, 255, 0.18), inset 0 0 32px rgba(76, 129, 255, 0.08)",
        ].join(";");
        document.body.appendChild(activeBorder);
      }

      if (!activeContainer) {
        activeContainer = document.createElement("div");
        activeContainer.id = ACTIVE_CONTAINER_ID;
        activeContainer.style.cssText = [
          "position: fixed",
          "bottom: 16px",
          "left: 50%",
          "transform: translateX(-50%)",
          "display: flex",
          "justify-content: center",
          "align-items: center",
          "pointer-events: none",
          "z-index: 2147483647",
        ].join(";");

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Open OSWork";
        button.style.cssText = [
          "transform: translateY(100px)",
          "padding: 12px 16px",
          "background: #f5f8ff",
          "color: #111827",
          "border: 1px solid rgba(37, 99, 235, 0.18)",
          "border-radius: 12px",
          "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          "font-size: 14px",
          "font-weight: 600",
          "cursor: pointer",
          "display: inline-flex",
          "align-items: center",
          "justify-content: center",
          "box-shadow: 0 30px 80px rgba(37, 99, 235, 0.18), 0 4px 14px rgba(15, 23, 42, 0.16)",
          "transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
          "opacity: 0",
          "user-select: none",
          "pointer-events: auto",
          "white-space: nowrap",
          "margin: 0 auto",
        ].join(";");
        button.addEventListener("click", async () => {
          try {
            await browser.runtime.sendMessage({
              action: "switch-to-main-tab",
            });
          } catch {
            // Ignore runtime failures while the extension restarts.
          }
        });

        activeContainer.appendChild(button);
        document.body.appendChild(activeContainer);
      }

      requestAnimationFrame(() => {
        if (activeBorder) {
          activeBorder.style.opacity = "1";
        }

        const button = activeContainer?.querySelector("button");
        if (button) {
          button.style.transform = "translateY(0)";
          button.style.opacity = "1";
        }
      });
    }

    function hideAgentIndicators() {
      if (activeBorder) {
        activeBorder.style.opacity = "0";
      }

      const button = activeContainer?.querySelector("button");
      if (button) {
        button.style.transform = "translateY(100px)";
        button.style.opacity = "0";
      }

      setTimeout(() => {
        if (activeBorder?.parentNode) {
          activeBorder.parentNode.removeChild(activeBorder);
        }
        if (activeContainer?.parentNode) {
          activeContainer.parentNode.removeChild(activeContainer);
        }

        activeBorder = null;
        activeContainer = null;
      }, 300);
    }

    function showStaticIndicator() {
      if (!staticContainer) {
        staticContainer = document.createElement("div");
        staticContainer.id = STATIC_CONTAINER_ID;
        staticContainer.style.cssText = [
          "position: fixed",
          "bottom: 16px",
          "left: 50%",
          "transform: translateX(-50%)",
          "display: inline-flex",
          "align-items: center",
          "justify-content: center",
          "gap: 6px",
          "padding: 6px 6px 6px 16px",
          "background: rgba(250, 249, 245, 0.98)",
          "border: 0.5px solid rgba(31, 30, 29, 0.30)",
          "border-radius: 14px",
          "box-shadow: 0 40px 80px rgba(0, 0, 0, 0.15)",
          "z-index: 2147483647",
          "pointer-events: none",
          "white-space: nowrap",
          "user-select: none",
          "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        ].join(";");

        const label = document.createElement("span");
        label.textContent = "OSWork is active in this tab group";
        label.style.cssText = [
          "display: inline-flex",
          "align-items: center",
          "font-size: 13px",
          "font-weight: 600",
          "color: #141413",
        ].join(";");

        const openButton = buildStaticButton("Open chat", async () => {
          try {
            await browser.runtime.sendMessage({
              action: "switch-to-main-tab",
            });
          } catch {
            // Ignore runtime failures while the extension restarts.
          }
        });

        const dismissButton = buildStaticButton("Dismiss", async () => {
          try {
            await browser.runtime.sendMessage({
              action: "dismiss-static-indicator-for-group",
            });
          } catch {
            // Ignore runtime failures while the extension restarts.
          }
        });

        staticContainer.appendChild(label);
        staticContainer.appendChild(openButton);
        staticContainer.appendChild(dismissButton);
        document.body.appendChild(staticContainer);
      }

      if (!heartbeatTimer) {
        heartbeatTimer = setInterval(async () => {
          try {
            const response = await browser.runtime.sendMessage({
              action: "static-indicator-heartbeat",
            });

            if (!response?.ok || response.success === false) {
              hideStaticIndicator();
            }
          } catch {
            hideStaticIndicator();
          }
        }, HEARTBEAT_INTERVAL_MS);
      }
    }

    function hideStaticIndicator() {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      if (staticContainer?.parentNode) {
        staticContainer.parentNode.removeChild(staticContainer);
      }

      staticContainer = null;
    }

    function ensureAnimationStyles() {
      if (document.getElementById(ACTIVE_STYLE_ID)) {
        return;
      }

      const style = document.createElement("style");
      style.id = ACTIVE_STYLE_ID;
      style.textContent = `
        @keyframes oswork-pulse {
          0% {
            box-shadow:
              inset 0 0 10px rgba(76, 129, 255, 0.35),
              inset 0 0 22px rgba(76, 129, 255, 0.18),
              inset 0 0 32px rgba(76, 129, 255, 0.08);
          }
          50% {
            box-shadow:
              inset 0 0 14px rgba(76, 129, 255, 0.45),
              inset 0 0 26px rgba(76, 129, 255, 0.24),
              inset 0 0 38px rgba(76, 129, 255, 0.12);
          }
          100% {
            box-shadow:
              inset 0 0 10px rgba(76, 129, 255, 0.35),
              inset 0 0 22px rgba(76, 129, 255, 0.18),
              inset 0 0 32px rgba(76, 129, 255, 0.08);
          }
        }
      `;
      document.head.appendChild(style);
    }

    function buildStaticButton(label: string, onClick: () => Promise<void>) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.style.cssText = [
        "display: inline-flex",
        "align-items: center",
        "justify-content: center",
        "padding: 6px 10px",
        "background: transparent",
        "border: none",
        "border-radius: 8px",
        "cursor: pointer",
        "pointer-events: auto",
        "font-size: 12px",
        "font-weight: 600",
        "color: #111827",
      ].join(";");
      button.addEventListener("mouseenter", () => {
        button.style.background = "#f0eee6";
      });
      button.addEventListener("mouseleave", () => {
        button.style.background = "transparent";
      });
      button.addEventListener("click", async () => {
        await onClick();
      });
      return button;
    }
  },
});
