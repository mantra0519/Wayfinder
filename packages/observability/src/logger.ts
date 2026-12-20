import { pino, type Logger } from "pino";
import { currentContext } from "./context.ts";
import { redact } from "./redact.ts";

export function createLogger(options: { level?: string; pretty?: boolean } = {}): Logger {
  return pino({
    level: options.level ?? "info",
    base: null,
    mixin() {
      const context = currentContext();
      return context ? { requestId: context.requestId } : {};
    },
    hooks: {
      logMethod(args, method) {
        const redacted = args.map((arg) => redact(arg)) as Parameters<typeof method>;
        return method.apply(this, redacted);
      },
    },
  });
}

export type { Logger };
