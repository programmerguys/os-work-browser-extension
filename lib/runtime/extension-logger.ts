export interface ExtensionLogger {
  debug(message: string, details?: unknown): void;
  info(message: string, details?: unknown): void;
  warn(message: string, details?: unknown): void;
  error(message: string, details?: unknown): void;
}

export function createExtensionLogger(scope: string): ExtensionLogger {
  const prefix = `[${scope}]`;

  return {
    debug(message, details) {
      write("debug", prefix, message, details);
    },
    info(message, details) {
      write("info", prefix, message, details);
    },
    warn(message, details) {
      write("warn", prefix, message, details);
    },
    error(message, details) {
      write("error", prefix, message, details);
    },
  };
}

function write(
  level: "debug" | "info" | "warn" | "error",
  prefix: string,
  message: string,
  details?: unknown,
): void {
  const payload = details === undefined ? [prefix, message] : [prefix, message, details];
  const writer = level === "debug"
    ? console.debug
    : level === "info"
      ? console.info
      : level === "warn"
        ? console.warn
        : console.error;

  writer(...payload);
}
