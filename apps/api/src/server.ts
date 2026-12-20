import { createLogger } from "@wayfinder/observability";
import { createApp } from "./app.ts";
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

const app = createApp({
  logger,
  health: {
    checkDatabase: async () => false,
    mapsProvider: config.mapsProvider,
    modelProvider: config.modelProvider,
  },
});

app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, maps: config.mapsProvider, model: config.modelProvider }, "api listening");
});
