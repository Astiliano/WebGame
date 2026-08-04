// Tests for scripts/check-owner-regions.mjs (task-F8-brief.md Step 1).
// Pure `checkDiff()` core — no git shell-out, no filesystem I/O. Each case
// constructs a synthetic unified diff (--unified=0 shape) plus the target
// file's current (HEAD) content, exactly as the real git-driven main()
// would gather them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDiff, TRACK_DOMAINS } from './check-owner-regions.mjs';

const REDUCER = 'src/core/reducer.ts';

test('TRACK_DOMAINS covers all 13 domains across the 6 tracks', () => {
  const all = Object.values(TRACK_DOMAINS).flat();
  assert.equal(all.length, 13);
  assert.deepEqual(
    [...all].sort(),
    [
      'assets',
      'construction',
      'contracts',
      'economy',
      'events',
      'incidents',
      'network',
      'power',
      'progression',
      'thermal',
      'topology',
      'verdigris',
      'workforce',
    ],
  );
});

test('case A: in-region append passes', () => {
  const fileText = [
    'export const ACTION_OWNER = {',
    '  // === topology region — append-only ===',
    "  'rack.install': 'topology',",
    '};',
    '',
  ].join('\n');
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -2,0 +3 @@',
    "+  'rack.install': 'topology',",
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: fileText },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('case B: cross-region addition fails (adds into a region owned by a different track)', () => {
  const fileText = [
    'export const ACTION_OWNER = {',
    '  // === power region — append-only ===',
    "  'breaker.reset': 'power',",
    '};',
    '',
  ].join('\n');
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -2,0 +3 @@',
    "+  'breaker.reset': 'power',",
    '',
  ].join('\n');

  // PR only touched the topology domain file (Track 1: topology/assets/verdigris) —
  // power belongs to Track 2, so this addition is out of bounds.
  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: fileText },
  });

  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0], /power/);
});

test('case C: own-domain modules-registry stub→real swap passes', () => {
  const fileText = [
    'export const modules = {',
    '  // === topology region — append-only ===',
    '  topology: topologyRealModule,',
    '};',
    '',
  ].join('\n');
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -3 +3 @@',
    '-  topology: topologyStubModule,',
    '+  topology: topologyRealModule,',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: fileText },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('case D: foreign-domain modules-registry edit fails (swap of a domain owned by a different track)', () => {
  const fileText = [
    'export const modules = {',
    '  // === power region — append-only ===',
    '  power: powerRealModule,',
    '};',
    '',
  ].join('\n');
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -3 +3 @@',
    '-  power: powerStubModule,',
    '+  power: powerRealModule,',
    '',
  ].join('\n');

  // PR only touched the topology domain file (Track 1) — power's registry line
  // belongs to Track 2, so editing it (even as a "swap") is illegal here.
  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: fileText },
  });

  assert.equal(result.ok, false);
  assert.ok(result.violations.length >= 1);
  assert.ok(result.violations.some((v) => /power/.test(v)));
});

test('empty diff (no watched-file changes) passes trivially', () => {
  const result = checkDiff({ diffText: '', changedFiles: [], fileTexts: {} });
  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('blank-line-only additions/deletions are ignored', () => {
  const fileText = [
    'export const ACTION_OWNER = {',
    '  // === topology region — append-only ===',
    '',
    '};',
    '',
  ].join('\n');
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -2,0 +3 @@',
    '+',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: fileText },
  });

  assert.equal(result.ok, true);
});
