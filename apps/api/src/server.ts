import { createLogger } from "@wayfinder/observability";
import { createApp } from "./app.ts";
import { startCleanup } from "./cleanup.ts";
import { composeDependencies } from "./compose.ts";
import { ConfigError, loadConfig } from "./config.ts";

let config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger({ level: config.LOG_LEVEL });
const deps = composeDependencies(config, logger);
const server = createApp(deps).listen(config.PORT, () => {
  logger.info({ port: config.PORT, maps: config.mapsProvider, model: config.modelProvider, store: config.STORE }, "api listening");
});
const stopCleanup = startCleanup(deps.store, logger);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopCleanup();
    server.close(() => void deps.close().finally(() => process.exit(0)));
  });
}
