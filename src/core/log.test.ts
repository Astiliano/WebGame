import { describe, expect, test } from 'vitest';
import { createLogger } from '@core/log';

describe('level gating', () => {
  test('DEBUG is suppressed at the default INFO min-level', () => {
    const log = createLogger();
    log.debug('power', {}, 'debug message', 1);
    expect(log.entries()).toHaveLength(0);
  });

  test('WARN is not suppressed at the default INFO min-level', () => {
    const log = createLogger();
    log.warn('power', {}, 'warn message', 1);
    expect(log.entries()).toHaveLength(1);
  });

  test('setLevel raises/lowers the gate', () => {
    const log = createLogger();
    log.setLevel('DEBUG');
    log.debug('power', {}, 'debug message', 1);
    expect(log.entries()).toHaveLength(1);

    log.setLevel('ERROR');
    log.warn('power', {}, 'warn message', 2);
    expect(log.entries()).toHaveLength(1);
  });
});

describe('ring eviction', () => {
  test('pushing capacity+1 entries evicts the oldest, length stays at capacity', () => {
    const log = createLogger(2000);
    for (let i = 0; i < 2001; i++) {
      log.info('power', {}, `entry-${String(i)}`, i);
    }
    const entries = log.entries();
    expect(entries).toHaveLength(2000);
    expect(entries[0]?.msg).toBe('entry-1');
    expect(entries[entries.length - 1]?.msg).toBe('entry-2000');
  });

  test('respects a custom capacity', () => {
    const log = createLogger(3);
    log.info('power', {}, 'a', 1);
    log.info('power', {}, 'b', 2);
    log.info('power', {}, 'c', 3);
    log.info('power', {}, 'd', 4);
    const entries = log.entries();
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.msg)).toEqual(['b', 'c', 'd']);
  });
});

describe('query', () => {
  test('filters by tag key/value', () => {
    const log = createLogger();
    log.info('power', { rackId: 'r1' }, 'tagged r1', 1);
    log.info('power', { rackId: 'r2' }, 'tagged r2', 2);
    log.info('power', {}, 'untagged', 3);

    const results = log.query({ tag: ['rackId', 'r1'] });
    expect(results).toHaveLength(1);
    expect(results[0]?.msg).toBe('tagged r1');
  });

  test('filters by domain', () => {
    const log = createLogger();
    log.info('power', {}, 'power entry', 1);
    log.info('cooling', {}, 'cooling entry', 2);

    const results = log.query({ domain: 'power' });
    expect(results).toHaveLength(1);
    expect(results[0]?.msg).toBe('power entry');
  });

  test('filters by level', () => {
    const log = createLogger();
    log.setLevel('DEBUG');
    log.debug('power', {}, 'debug entry', 1);
    log.warn('power', {}, 'warn entry', 2);

    const results = log.query({ level: 'WARN' });
    expect(results).toHaveLength(1);
    expect(results[0]?.msg).toBe('warn entry');
  });
});
