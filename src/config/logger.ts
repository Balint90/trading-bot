import pino from "pino";

import { config } from "./env.js";

export const logger = pino({
  name: "paper-trading-bot",
  level: config.LOG_LEVEL,
});

