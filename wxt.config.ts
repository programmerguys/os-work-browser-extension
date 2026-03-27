import { defineConfig } from "wxt";

export default defineConfig({
  manifestVersion: 3,
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "OSWork Browser",
    key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAs/IyZVXhv8jyzuuqzkiH9fJLekI3321klheptRnrqaoKQ/K9zxpX7U2rD0jCO9sfTBb59a2/RYX123tUdrc+PCBp/yC3QFM2NwM5H+Y0tpkG/I1O1luGYgRFsmONRvaWwfUF5NcWUT5RehmHBcpAuMB1+3aMil06RlWyzQ5mEM+vP8QlpEXqKPTXxPcUFz3VaaoiGe2LjuOZc2/ZesGP6G0UVrLXyO5uBTK4EH0na5m4H+TPm527M9QfEQFyZidcvlj7lv19ZfNXgDDiZEnCTeZodTsl0MVOK1aKK3AQrOosuIdJmaFOZnslfIz7KCzpUMhapEF8pK2eWmO4NZDRmQIDAQAB",
    short_name: "OSWork",
    description: "Browser extension for os-work sidepanel workflows and browser takeover.",
    permissions: [
      "activeTab",
      "alarms",
      "debugger",
      "webNavigation",
      "tabs",
      "tabGroups",
      "scripting",
      "storage",
      "sidePanel",
      "offscreen",
      "nativeMessaging",
    ],
    host_permissions: [
      "<all_urls>",
    ],
    action: {
      default_title: "Take over current page with OSWork",
    },
    side_panel: {
      default_path: "sidepanel.html",
    },
  },
});
