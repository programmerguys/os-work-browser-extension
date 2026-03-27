setInterval(() => {
  chrome.runtime.sendMessage({
    action: "offscreen-keepalive",
  }).catch(() => {
    // Ignore restarts while the service worker is spinning up again.
  });
}, 20_000);
