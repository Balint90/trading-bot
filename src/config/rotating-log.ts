import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  type WriteStream,
} from "node:fs";
import { resolve } from "node:path";
import { Writable } from "node:stream";

export interface RotatingLogOptions {
  directory: string;
  retentionDays: number;
  maxTotalBytes: number;
  maxFileBytes: number;
}

interface LogFileInfo {
  path: string;
  modifiedAt: number;
  size: number;
}

const logFilePattern = /^bot-\d{4}-\d{2}-\d{2}-\d+-\d+\.jsonl$/;

function utcDate(timestamp = Date.now()): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Daily/size segmented JSONL output with bounded local disk retention. */
export class RotatingLogStream extends Writable {
  private readonly directory: string;
  private readonly maxTotalBytes: number;
  private readonly maxFileBytes: number;
  private readonly retentionMs: number;
  private currentDate = "";
  private currentBytes = 0;
  private segment = 0;
  private destination?: WriteStream;

  constructor(options: RotatingLogOptions) {
    super();
    this.directory = resolve(options.directory);
    this.retentionMs = options.retentionDays * 86_400_000;
    this.maxTotalBytes = options.maxTotalBytes;
    this.maxFileBytes = options.maxFileBytes;
    mkdirSync(this.directory, { recursive: true });
    this.prune();
  }

  override _write(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    const date = utcDate();
    if (!this.destination || date !== this.currentDate || this.currentBytes + buffer.length > this.maxFileBytes) {
      this.rotate(date);
    }

    this.currentBytes += buffer.length;
    this.destination!.write(buffer, callback);
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (!this.destination) {
      callback();
      return;
    }
    this.destination.end(callback);
  }

  private rotate(date: string): void {
    this.destination?.end();
    if (date !== this.currentDate) this.segment = 0;
    else this.segment += 1;
    this.currentDate = date;
    const path = resolve(this.directory, `bot-${date}-${process.pid}-${this.segment}.jsonl`);
    this.currentBytes = existsSync(path) ? statSync(path).size : 0;
    this.destination = createWriteStream(path, { flags: "a", encoding: "utf8" });
    this.prune();
  }

  private prune(now = Date.now()): void {
    const files: LogFileInfo[] = readdirSync(this.directory)
      .filter((name) => logFilePattern.test(name))
      .map((name) => {
        const path = resolve(this.directory, name);
        const stats = statSync(path);
        return { path, modifiedAt: stats.mtimeMs, size: stats.size };
      })
      .sort((left, right) => left.modifiedAt - right.modifiedAt);

    for (const file of files) {
      if (now - file.modifiedAt > this.retentionMs) unlinkSync(file.path);
    }

    const remaining = files.filter((file) => existsSync(file.path));
    let totalBytes = remaining.reduce((total, file) => total + file.size, 0);
    for (const file of remaining) {
      if (totalBytes <= this.maxTotalBytes) break;
      unlinkSync(file.path);
      totalBytes -= file.size;
    }
  }
}
