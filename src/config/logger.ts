import pino from "pino";

import { config } from "./env.js";
import { RotatingLogStream } from "./rotating-log.js";

export const logger = pino({
  name: "paper-trading-bot",
  level: config.LOG_LEVEL,
}, pino.multistream([
  { stream: process.stdout },
  {
    stream: new RotatingLogStream({
      directory: config.LOG_DIRECTORY,
      retentionDays: config.LOG_RETENTION_DAYS,
      maxTotalBytes: config.LOG_MAX_TOTAL_MB * 1_048_576,
      maxFileBytes: config.LOG_MAX_FILE_MB * 1_048_576,
    }),
  },
]));
