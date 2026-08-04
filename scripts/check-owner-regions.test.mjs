// Tests for scripts/check-owner-regions.mjs (task-F8-brief.md Step 1, fixed
// per the T5.1-review bug report: only the three named blocks in
// reducer.ts (modules/ACTION_OWNER/EVENT_OWNER) and the region-marked
// interface+union block in domain-events.ts are protected append-only
// surfaces — everything else in either file (Track 5's engine functions,
// imports, KNOWN_EVENT_KINDS, helper types) is unrestricted.
//
// checkDiff() is pure — no git shell-out, no filesystem I/O. Each case
// supplies both the pre-PR ("old") and post-PR ("new"/HEAD) full text of a
// watched file, exactly as the real git-driven main() gathers them (`git
// show <baseRef>:<file>` and `git show HEAD:<file>`), because correctly
// bounding a protected block requires knowing where it starts/ends on
// BOTH sides of the diff — additions are checked against the new file's
// regions, deletions against the old file's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDiff, TRACK_DOMAINS } from './check-owner-regions.mjs';

const REDUCER = 'src/core/reducer.ts';
const DOMAIN_EVENTS = 'src/core/domain-events.ts';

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

// --- Regression: T5.1 review bug report -------------------------------

test("bug (a): appending Track 5 engine code after EVENT_OWNER's close passes (unrestricted, not attributed to the last region)", () => {
  const oldLines = [
    'export const EVENT_OWNER = {',
    '  // === topology region — append-only ===',
    "  'topology.rowEnergized': 'topology',",
    '};',
    '',
    'export function tick(state) {',
    '  return state;',
    '}',
  ];
  const newLines = [...oldLines, '', 'export function settle(state) {', '  return state;', '}'];
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -8,0 +9,4 @@',
    '+',
    '+export function settle(state) {',
    '+  return state;',
    '+}',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: [], // Track 5: no src/core/domains/* files touched
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('bug (b): editing a function body outside the marked blocks passes (unrestricted)', () => {
  const oldLines = [
    'export const EVENT_OWNER = {',
    '  // === topology region — append-only ===',
    "  'topology.rowEnergized': 'topology',",
    '};',
    '',
    'export function tick(state) {',
    '  return state;',
    '}',
  ];
  const newLines = [...oldLines];
  newLines[6] = '  return { ...state };';
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -7 +7 @@',
    '-  return state;',
    '+  return { ...state };',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: [],
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

// --- Original four scenarios (adapted to old/new pairs) ----------------

test('case A: in-region append passes', () => {
  const oldLines = ['export const ACTION_OWNER = {', '  // === topology region — append-only ===', '};'];
  const newLines = [
    'export const ACTION_OWNER = {',
    '  // === topology region — append-only ===',
    "  'rack.install': 'topology',",
    '};',
  ];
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
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('case B: cross-region addition fails (adds into a region owned by a different track)', () => {
  const oldLines = ['export const ACTION_OWNER = {', '  // === power region — append-only ===', '};'];
  const newLines = [
    'export const ACTION_OWNER = {',
    '  // === power region — append-only ===',
    "  'breaker.reset': 'power',",
    '};',
  ];
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -2,0 +3 @@',
    "+  'breaker.reset': 'power',",
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'], // Track 1 — power belongs to Track 2
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0], /power/);
});

test('case C: own-domain modules-registry stub→real swap passes', () => {
  const oldLines = [
    'export const modules = {',
    '  // === topology region — append-only ===',
    '  topology: topologyStubModule,',
    '};',
  ];
  const newLines = [
    'export const modules = {',
    '  // === topology region — append-only ===',
    '  topology: topologyRealModule,',
    '};',
  ];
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
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('case D: foreign-domain modules-registry edit fails (swap of a domain owned by a different track)', () => {
  const oldLines = [
    'export const modules = {',
    '  // === power region — append-only ===',
    '  power: powerStubModule,',
    '};',
  ];
  const newLines = [
    'export const modules = {',
    '  // === power region — append-only ===',
    '  power: powerRealModule,',
    '};',
  ];
  const diffText = [
    `--- a/${REDUCER}`,
    `+++ b/${REDUCER}`,
    '@@ -3 +3 @@',
    '-  power: powerStubModule,',
    '+  power: powerRealModule,',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'], // Track 1 — power belongs to Track 2
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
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
  const oldLines = ['export const ACTION_OWNER = {', '  // === topology region — append-only ===', '', '};'];
  const newLines = ['export const ACTION_OWNER = {', '  // === topology region — append-only ===', '', '', '};'];
  const diffText = [`--- a/${REDUCER}`, `+++ b/${REDUCER}`, '@@ -2,0 +3 @@', '+', ''].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: ['src/core/domains/topology.ts'],
    fileTexts: { [REDUCER]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
});

// --- domain-events.ts: block bounded at the DomainEvent union's close --

const DOMAIN_EVENTS_FIXTURE = [
  '// === topology region — owner: topology — append-only ===',
  'export interface TopologyFooEvent {',
  "  readonly kind: 'topology.foo';",
  '}',
  '',
  '// === progression region — owner: progression — append-only ===',
  'export interface MilestoneReachedEvent {',
  "  readonly kind: 'milestone.reached';",
  '}',
  '',
  'export type DomainEvent =',
  '  | TopologyFooEvent',
  '  | MilestoneReachedEvent;',
  '',
  'export const KNOWN_EVENT_KINDS = [',
  "  'topology.foo',",
  "  'milestone.reached',",
  '] as const;',
];

test('domain-events.ts: appending to KNOWN_EVENT_KINDS (outside the union) is unrestricted', () => {
  const oldLines = DOMAIN_EVENTS_FIXTURE;
  const newLines = [...oldLines];
  newLines.splice(16, 0, "  'power.bar',"); // insert after 'milestone.reached', before the closing ]
  const diffText = [`--- a/${DOMAIN_EVENTS}`, `+++ b/${DOMAIN_EVENTS}`, '@@ -16,0 +17 @@', "+  'power.bar',", ''].join(
    '\n',
  );

  const result = checkDiff({
    diffText,
    changedFiles: [], // no domain owns this addition, but it doesn't need one
    fileTexts: { [DOMAIN_EVENTS]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('domain-events.ts: an addition inside a domain interface region (within the union block) still enforces domain ownership', () => {
  const oldLines = DOMAIN_EVENTS_FIXTURE;
  const newLines = [...oldLines];
  newLines.splice(3, 0, '  readonly extra?: string;'); // inside TopologyFooEvent, before its closing brace
  const diffText = [
    `--- a/${DOMAIN_EVENTS}`,
    `+++ b/${DOMAIN_EVENTS}`,
    '@@ -3,0 +4 @@',
    '+  readonly extra?: string;',
    '',
  ].join('\n');

  const result = checkDiff({
    diffText,
    changedFiles: [], // nobody owns topology here
    fileTexts: { [DOMAIN_EVENTS]: { old: oldLines.join('\n') + '\n', new: newLines.join('\n') + '\n' } },
  });

  assert.equal(result.ok, false);
  assert.ok(result.violations.some((v) => /topology/.test(v)));
});
