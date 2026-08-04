export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  level: LogLevel;
  domain: string;
  tags: Record<string, string>;
  msg: string;
  tick: number;
}

export interface RingLogger {
  log(level: LogLevel, domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  debug(domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  info(domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  warn(domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  error(domain: string, tags: Record<string, string>, msg: string, tick: number): void;
  // default INFO; DEBUG is the ?debug=1 firehose switch
  setLevel(min: LogLevel): void;
  query(filter: { domain?: string; tag?: [string, string]; level?: LogLevel }): LogEntry[];
  entries(): readonly LogEntry[];
}

const LEVEL_RANK: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

const DEFAULT_CAPACITY = 2000; // design §8.3

class RingBufferLogger implements RingLogger {
  private readonly capacity: number;
  private readonly buffer: (LogEntry | undefined)[];
  private head = 0; // index of the oldest live entry
  private count = 0;
  private minLevel: LogLevel = 'INFO';

  constructor(capacity: number) {
    this.capacity = capacity;
    this.buffer = new Array<LogEntry | undefined>(capacity);
  }

  log(level: LogLevel, domain: string, tags: Record<string, string>, msg: string, tick: number): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[this.minLevel]) return;

    const entry: LogEntry = { level, domain, tags, msg, tick };
    if (this.count < this.capacity) {
      const writeIndex = (this.head + this.count) % this.capacity;
      this.buffer[writeIndex] = entry;
      this.count += 1;
    } else {
      this.buffer[this.head] = entry;
      this.head = (this.head + 1) % this.capacity;
    }
  }

  debug(domain: string, tags: Record<string, string>, msg: string, tick: number): void {
    this.log('DEBUG', domain, tags, msg, tick);
  }

  info(domain: string, tags: Record<string, string>, msg: string, tick: number): void {
    this.log('INFO', domain, tags, msg, tick);
  }

  warn(domain: string, tags: Record<string, string>, msg: string, tick: number): void {
    this.log('WARN', domain, tags, msg, tick);
  }

  error(domain: string, tags: Record<string, string>, msg: string, tick: number): void {
    this.log('ERROR', domain, tags, msg, tick);
  }

  setLevel(min: LogLevel): void {
    this.minLevel = min;
  }

  entries(): readonly LogEntry[] {
    const result: LogEntry[] = [];
    for (let i = 0; i < this.count; i++) {
      const idx = (this.head + i) % this.capacity;
      const entry = this.buffer[idx];
      if (entry) result.push(entry);
    }
    return result;
  }

  query(filter: { domain?: string; tag?: [string, string]; level?: LogLevel }): LogEntry[] {
    return this.entries().filter((entry) => {
      if (filter.domain !== undefined && entry.domain !== filter.domain) return false;
      if (filter.level !== undefined && entry.level !== filter.level) return false;
      if (filter.tag !== undefined) {
        const [key, value] = filter.tag;
        if (entry.tags[key] !== value) return false;
      }
      return true;
    });
  }
}

export function createLogger(capacity: number = DEFAULT_CAPACITY): RingLogger {
  return new RingBufferLogger(capacity);
}

// module singleton — save-EXCLUDED by construction (never referenced by save.ts)
export const logger: RingLogger = createLogger();
