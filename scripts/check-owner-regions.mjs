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
// EVENT_OWNER stay strictly append-only.
const BLOCK_START_RE = /^export const (modules|ACTION_OWNER|EVENT_OWNER)\b/;

/**
 * Scans a watched file's full text and returns the ordered list of
 * domain-region spans it contains: { domain, startLine, endLine, block }
 * (1-indexed, inclusive). `block` is the enclosing registry's name
 * (`modules` / `ACTION_OWNER` / `EVENT_OWNER`) when the file has one, or
 * null for domain-events.ts (which has no such exception-bearing block).
 */
export function parseFileStructure(fileText) {
  const lines = fileText.split('\n');
  const blockStarts = [];
  const markers = [];
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const blockMatch = BLOCK_START_RE.exec(line);
    if (blockMatch) blockStarts.push({ name: blockMatch[1], line: lineNo });
    const regionMatch = REGION_MARKER_RE.exec(line);
    if (regionMatch) markers.push({ domain: regionMatch[1], line: lineNo });
  });

  return markers.map((marker, i) => {
    const endLine = i + 1 < markers.length ? markers[i + 1].line - 1 : lines.length;
    let block = null;
    for (const b of blockStarts) {
      if (b.line <= marker.line) block = b.name;
      else break;
    }
    return { domain: marker.domain, startLine: marker.line, endLine, block };
  });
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
 * its current (HEAD) full text, used to locate region boundaries for
 * placed additions.
 */
export function checkDiff({ diffText, changedFiles = [], fileTexts = {} }) {
  const allowed = allowedDomainsFor(changedFiles);
  const parsedFiles = parseDiff(diffText);
  const violations = [];

  for (const [file, hunks] of parsedFiles) {
    const regions = parseFileStructure(fileTexts[file] ?? '');

    for (const hunk of hunks) {
      const deletions = hunk.changes.filter((c) => c.type === '-');
      const additions = hunk.changes.filter((c) => c.type === '+');

      for (const del of deletions) {
        const trimmed = del.text.trim();
        if (trimmed === '') continue;

        const registryMatch = REGISTRY_LINE_RE.exec(del.text);
        const domain = registryMatch ? registryMatch[1] : null;
        const region = regions.find((r) => del.oldLine >= r.startLine && del.oldLine <= r.endLine);
        const isModulesBlock = region ? region.block === 'modules' : true; // unknown position: don't block the exception on this alone
        const hasMatchingAddition = additions.some((a) => {
          const addMatch = REGISTRY_LINE_RE.exec(a.text);
          return addMatch && addMatch[1] === domain;
        });

        if (domain && allowed.has(domain) && hasMatchingAddition && isModulesBlock) {
          continue; // legal CP1 stub→real swap of the PR's own domain
        }
        violations.push(`${file}:${del.oldLine}: illegal deletion/edit of existing line: "${trimmed}"`);
      }

      for (const add of additions) {
        const trimmed = add.text.trim();
        if (trimmed === '') continue;

        const region = regions.find((r) => add.newLine >= r.startLine && add.newLine <= r.endLine);
        if (!region) {
          violations.push(`${file}:${add.newLine}: added line outside any labeled region: "${trimmed}"`);
          continue;
        }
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
  const { readFileSync } = await import('node:fs');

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

  const diffText = execSync(`git diff --unified=0 ${baseRef}...HEAD -- ${WATCHED_FILES.join(' ')}`, {
    encoding: 'utf8',
  });
  if (!diffText.trim()) {
    console.log('[check-owner-regions] no changes to watched files — OK.');
    return 0;
  }

  const changedFiles = execSync(`git diff --name-only ${baseRef}...HEAD`, { encoding: 'utf8' })
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const fileTexts = {};
  for (const file of WATCHED_FILES) {
    try {
      fileTexts[file] = readFileSync(file, 'utf8');
    } catch {
      // File removed on this branch — nothing to check it against.
    }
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
