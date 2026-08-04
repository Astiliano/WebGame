#!/usr/bin/env node
// Region-diff CI check (task-F8-brief.md). `ACTION_OWNER`/`EVENT_OWNER`/
// `modules` in src/core/reducer.ts and the interface blocks in
// src/core/domain-events.ts are append-only, per-domain-region shared files
// (global-constraints.md): a PR may only ADD lines inside the labeled
// region(s) of the domain(s) it touches, and may never delete or edit an
// existing line — except one specific allowance: an edit to the `modules`
// registry line of a domain the PR's own track owns (the CP1 stub→real
// swap, task-F7-brief.md).
//
// `checkDiff()` is the pure core: given a unified diff (--unified=0) of the
// two watched files, the list of the PR's other changed files (used to
// infer which domain(s) — and therefore which track — the PR belongs to),
// and the watched files' current (HEAD) full text (used to locate each
// domain's region boundaries), it returns { ok, violations }. No git or
// filesystem I/O happens inside it — main() does that and is the only
// git-driven part of this file.

// Track → owned-domains map, hardcoded from the plan's ownership table
// (task-F8 dispatch notes). Track 5 owns no domains (engine files only).
export const TRACK_DOMAINS = {
  Track1: ['topology', 'assets', 'verdigris'],
  Track2: ['power', 'thermal', 'network'],
  Track3: ['workforce', 'construction'],
  Track4: ['contracts', 'economy', 'incidents', 'events'],
  Track5: [],
  Track6: ['progression'],
};

const TRACK_FOR_DOMAIN = new Map();
for (const [track, domains] of Object.entries(TRACK_DOMAINS)) {
  for (const domain of domains) TRACK_FOR_DOMAIN.set(domain, track);
}

export const WATCHED_FILES = ['src/core/reducer.ts', 'src/core/domain-events.ts'];

// Matches a region marker comment in either of the two watched files'
// styles: reducer.ts's `// === <domain> region — append-only ===` and
// domain-events.ts's `// === <domain> region — owner: <domain> — append-only ===`.
const REGION_MARKER_RE = /\/\/ === ([a-zA-Z]+) region\b/;

// Matches a `modules` registry entry line, e.g. `  topology: topologyStubModule,`
// or `  topology: topologyRealModule,` — the only line shape the CP1
// stub→real swap exception recognizes.
const REGISTRY_LINE_RE = /^\s*([a-zA-Z]+):\s*[a-zA-Z0-9_]+(?:Stub|Real)?Module\s*,?\s*$/;

// A block-opening line for one of reducer.ts's three region-marked
// registries. Only `modules` grants the swap exception; ACTION_OWNER and
// EVENT_OWNER stay strictly append-only. Each block's protected span ends
// at its own closing `};` line — NOT at end-of-file — so everything Track 5
// appends/edits after EVENT_OWNER (or between blocks, or before the first
// block) is unrestricted, not misattributed to whichever region happened
// to be declared last (T5.1-review bug report).
const BLOCK_START_RE = /^export const (modules|ACTION_OWNER|EVENT_OWNER)\b/;
const REDUCER_BLOCK_CLOSE_RE = /^\s*};\s*$/;

// domain-events.ts has no named registries — its one protected block runs
// from the first region marker through the `DomainEvent` union's closing
// line (the last `| XxxEvent;` member). Imports/doc comments before the
// first marker, and everything after the union (KNOWN_EVENT_KINDS, any
// helper types), are unrestricted.
const UNION_START_RE = /^export type DomainEvent\s*=/;

/**
 * Locates each watched file's protected append-only block(s):
 * { name, startLine, endLine } (1-indexed, inclusive). `name` is the
 * registry name (`modules` / `ACTION_OWNER` / `EVENT_OWNER`) for
 * reducer.ts, or null for domain-events.ts's single block.
 */
export function findProtectedBlocks(filePath, fileText) {
  const lines = fileText.split('\n');

  if (filePath.endsWith('domain-events.ts')) {
    let firstMarkerLine = null;
    for (let i = 0; i < lines.length; i++) {
      if (REGION_MARKER_RE.test(lines[i])) {
        firstMarkerLine = i + 1;
        break;
      }
    }
    if (firstMarkerLine === null) return [];

    const unionStartIdx = lines.findIndex((line) => UNION_START_RE.test(line));
    let endLine = lines.length;
    if (unionStartIdx !== -1) {
      for (let i = unionStartIdx; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed !== '' && trimmed.endsWith(';')) {
          endLine = i + 1;
          break;
        }
      }
    }
    return [{ name: null, startLine: firstMarkerLine, endLine }];
  }

  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const blockMatch = BLOCK_START_RE.exec(lines[i]);
    if (!blockMatch) continue;
    let endLine = lines.length;
    for (let j = i; j < lines.length; j++) {
      if (REDUCER_BLOCK_CLOSE_RE.test(lines[j])) {
        endLine = j + 1;
        break;
      }
    }
    blocks.push({ name: blockMatch[1], startLine: i + 1, endLine });
  }
  return blocks;
}

/**
 * Scans a watched file's full text and returns the ordered list of
 * domain-region spans found INSIDE its protected block(s): { domain,
 * startLine, endLine, block } (1-indexed, inclusive). A region never
 * extends past its own block's closing line — lines outside every block
 * (Track 5 engine code, imports, KNOWN_EVENT_KINDS, helper types) belong to
 * no region at all and are unrestricted.
 */
export function parseFileStructure(filePath, fileText) {
  const lines = fileText.split('\n');
  const blocks = findProtectedBlocks(filePath, fileText);

  const markers = [];
  lines.forEach((line, idx) => {
    const regionMatch = REGION_MARKER_RE.exec(line);
    if (regionMatch) markers.push({ domain: regionMatch[1], line: idx + 1 });
  });

  const regions = [];
  for (const block of blocks) {
    const inBlock = markers.filter((m) => m.line >= block.startLine && m.line <= block.endLine);
    inBlock.forEach((marker, i) => {
      const next = inBlock[i + 1];
      const endLine = next ? next.line - 1 : block.endLine;
      regions.push({ domain: marker.domain, startLine: marker.line, endLine, block: block.name });
    });
  }
  return regions;
}

function regionAt(regions, lineNo) {
  return regions.find((r) => lineNo >= r.startLine && lineNo <= r.endLine) ?? null;
}

/**
 * Infers the set of domains a PR touches from its list of changed files,
 * matching src/core/domains/<name>(.stub|.test).ts, src/core/domains/__fixtures__/*,
 * and src/core/selectors/<name>.ts.
 */
export function inferTouchedDomains(changedFiles) {
  const domains = new Set();
  const re = /(?:^|\/)src\/core\/(?:domains|selectors)\/(?:__fixtures__\/)?([a-zA-Z]+)(?:\.stub|\.test)?\.tsx?$/;
  for (const raw of changedFiles) {
    const f = raw.replace(/\\/g, '/');
    const m = re.exec(f);
    if (m) domains.add(m[1]);
  }
  return domains;
}

/** Union of every domain owned by the track(s) that own the PR's touched domains. */
export function allowedDomainsFor(changedFiles) {
  const touched = inferTouchedDomains(changedFiles);
  const tracks = new Set([...touched].map((d) => TRACK_FOR_DOMAIN.get(d)).filter(Boolean));
  const allowed = new Set();
  for (const track of tracks) {
    for (const domain of TRACK_DOMAINS[track]) allowed.add(domain);
  }
  return allowed;
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const FILE_HEADER_RE = /^\+\+\+ b\/(.+)$/;

/**
 * Parses a unified diff (as produced by `git diff --unified=0`) into
 * { [path]: [{ changes: [{ type: '+'|'-', text, newLine? , oldLine? }] }] }.
 */
export function parseDiff(diffText) {
  const files = new Map();
  let currentFile = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of diffText.split('\n')) {
    const fileMatch = FILE_HEADER_RE.exec(line);
    if (fileMatch) {
      currentFile = fileMatch[1];
      if (!files.has(currentFile)) files.set(currentFile, []);
      currentHunk = null;
      continue;
    }
    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch && currentFile) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[3]);
      currentHunk = { changes: [] };
      files.get(currentFile).push(currentHunk);
      continue;
    }
    if (!currentHunk) continue;
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) {
      currentHunk.changes.push({ type: '+', text: line.slice(1), newLine });
      newLine += 1;
    } else if (line.startsWith('-')) {
      currentHunk.changes.push({ type: '-', text: line.slice(1), oldLine });
      oldLine += 1;
    }
    // Anything else (e.g. "\ No newline at end of file") is ignored.
  }
  return files;
}

/**
 * The pure core check. `diffText` is a `git diff --unified=0` of the
 * watched files; `changedFiles` is the PR's full changed-file list (used to
 * infer domain/track ownership); `fileTexts` maps each watched file path to
 * `{ old, new }` full text — `old` is the file as of the diff's base ref,
 * `new` is the file as of HEAD. Both are needed because correctly bounding
 * a protected block requires knowing where it starts/ends on the relevant
 * side of the diff: additions are checked against the NEW file's regions,
 * deletions against the OLD file's — a line outside every protected block
 * on its respective side is unrestricted (Track 5 engine code, imports,
 * KNOWN_EVENT_KINDS, helper types), not a violation.
 */
export function checkDiff({ diffText, changedFiles = [], fileTexts = {} }) {
  const allowed = allowedDomainsFor(changedFiles);
  const parsedFiles = parseDiff(diffText);
  const violations = [];

  for (const [file, hunks] of parsedFiles) {
    const texts = fileTexts[file] ?? {};
    const oldRegions = parseFileStructure(file, texts.old ?? '');
    const newRegions = parseFileStructure(file, texts.new ?? '');

    for (const hunk of hunks) {
      const deletions = hunk.changes.filter((c) => c.type === '-');
      const additions = hunk.changes.filter((c) => c.type === '+');

      for (const del of deletions) {
        const trimmed = del.text.trim();
        if (trimmed === '') continue;

        const region = regionAt(oldRegions, del.oldLine);
        if (!region) continue; // outside every protected block — unrestricted (e.g. Track 5 engine code)

        const registryMatch = REGISTRY_LINE_RE.exec(del.text);
        const domain = registryMatch ? registryMatch[1] : null;
        const hasMatchingAddition = additions.some((a) => {
          const addMatch = REGISTRY_LINE_RE.exec(a.text);
          return addMatch && addMatch[1] === domain;
        });

        if (domain && allowed.has(domain) && hasMatchingAddition && region.block === 'modules') {
          continue; // legal CP1 stub→real swap of the PR's own domain
        }
        violations.push(`${file}:${del.oldLine}: illegal deletion/edit of existing line: "${trimmed}"`);
      }

      for (const add of additions) {
        const trimmed = add.text.trim();
        if (trimmed === '') continue;

        const region = regionAt(newRegions, add.newLine);
        if (!region) continue; // outside every protected block — unrestricted

        if (!allowed.has(region.domain)) {
          const allowedList = [...allowed].join(', ') || 'none';
          violations.push(
            `${file}:${add.newLine}: added line in region '${region.domain}', which is not owned by the PR's track(s) (allowed: ${allowedList}): "${trimmed}"`,
          );
        }
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

// ---------------------------------------------------------------------------
// Thin git-driven main(). Not exercised by the unit tests above.
// ---------------------------------------------------------------------------

async function main() {
  if (process.env.REGION_CHECK_SKIP === '1') {
    console.log('[check-owner-regions] REGION_CHECK_SKIP=1 — skipping (orchestrator/merge commit escape hatch).');
    return 0;
  }

  const { execSync } = await import('node:child_process');

  // Deviation from the literal brief (documented in task-F8-9-report.md): the
  // brief hardcodes `origin/main...HEAD`, but this check only makes sense
  // against a PR's actual base — on a plain push (e.g. an orchestrator
  // merge commit straight to v2-alpha, or this very Foundation commit) there
  // is no "PR diff" to check, which is exactly the case
  // global-constraints.md/task-F8 notes call out as needing the
  // REGION_CHECK_SKIP escape hatch. GitHub Actions sets GITHUB_BASE_REF only
  // for pull_request events, so we use it to detect "is this a PR" and to
  // resolve the real base. REGION_CHECK_BASE_REF forces a specific base
  // (e.g. for local testing) and origin/main remains the documented
  // fallback name.
  const baseRef =
    process.env.REGION_CHECK_BASE_REF ??
    (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null);

  if (!baseRef) {
    console.log(
      '[check-owner-regions] not a pull_request event and no REGION_CHECK_BASE_REF override — skipping ' +
        '(the region check only runs on PR diffs going forward, per global-constraints.md).',
    );
    return 0;
  }

  try {
    execSync(`git rev-parse --verify ${baseRef}`, { stdio: 'ignore' });
  } catch {
    console.log(`[check-owner-regions] base ref "${baseRef}" not found — skipping (shallow checkout or no origin).`);
    return 0;
  }

  // Triple-dot (`baseRef...HEAD`) diffs against the MERGE-BASE of baseRef and
  // HEAD, not baseRef's tip — if baseRef has moved on since HEAD branched
  // off (e.g. other tracks merged into v2-alpha after this PR's branch
  // point), baseRef's tip is a different, newer file than what the diff
  // actually treats as "old". Resolving the merge-base explicitly keeps the
  // "old" file text consistent with what git diff itself used.
  const mergeBase = execSync(`git merge-base ${baseRef} HEAD`, { encoding: 'utf8' }).trim();

  const diffText = execSync(`git diff --unified=0 ${mergeBase}...HEAD -- ${WATCHED_FILES.join(' ')}`, {
    encoding: 'utf8',
  });
  if (!diffText.trim()) {
    console.log('[check-owner-regions] no changes to watched files — OK.');
    return 0;
  }

  const changedFiles = execSync(`git diff --name-only ${mergeBase}...HEAD`, { encoding: 'utf8' })
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  // Read both sides of the diff straight from git (not the working tree) so
  // the check is exactly about the committed delta, and works the same
  // whether the tree is clean or not.
  const readGitFile = (ref, file) => {
    try {
      return execSync(`git show ${ref}:${file}`, { encoding: 'utf8' });
    } catch {
      return ''; // file doesn't exist on that ref (newly created, or removed)
    }
  };

  const fileTexts = {};
  for (const file of WATCHED_FILES) {
    fileTexts[file] = { old: readGitFile(mergeBase, file), new: readGitFile('HEAD', file) };
  }

  const result = checkDiff({ diffText, changedFiles, fileTexts });
  if (!result.ok) {
    console.error('[check-owner-regions] VIOLATIONS:');
    for (const v of result.violations) console.error(`  - ${v}`);
    process.exitCode = 1;
    return 1;
  }

  console.log('[check-owner-regions] OK.');
  return 0;
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/check-owner-regions.mjs');
if (isMain) {
  await main();
}
