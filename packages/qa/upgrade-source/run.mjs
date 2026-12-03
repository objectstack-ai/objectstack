#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// run.mjs — the v18 → v19 SOURCE-upgrade gate: the path a real 18.x user takes,
// walked end to end against THIS checkout, with no model key anywhere.
//
//   node packages/qa/upgrade-source/run.mjs --tarballs <dir> --work <dir>
//   node packages/qa/upgrade-source/run.mjs --self-test
//
// `<dir>` given to --tarballs is what `node scripts/publish-smoke-pack.mjs <dir>`
// writes: one packed tarball per publishable package and `overrides.json`, the
// name → `file:` map (scaffold-e2e.yml installs a scaffolded project the same
// way). `--work` is a new scratch directory this run fills; nothing in the
// checkout is written.
//
// ## What it walks
//
// The committed fixture (`fixture-18.6.0/`) is a project an 18.6.0 user has:
// the blank template's config with its `exportsOf(…)` wiring unchanged, two
// objects joined by a master-detail and a lookup, list views carrying
// `list.bulkActions`, actions, a permission set with View All / Modify All and
// its own row hiding a field, a validation rule, a record-triggered flow, a
// dataset, a dashboard and a committed `access-matrix.json`. Its database
// (`fixture-db-18.6.0/`) was written by the PUBLISHED 18.6.0 CLI
// (`generate-fixture-db.mjs`, provenance beside it): seeded records, three
// people, and one Studio-style view save stored as an overlay row that still
// carries `bulkActions`.
//
// Provenance (P1): the committed database and manifest hash to what
// provenance.json records.
// Template wiring (T*): bump every `@objectstack/*` pin to this checkout's
// version, install the packed tarballs, `os migrate meta --from 18 --write`,
// re-run, read the protocol range, `os validate`, `os build`.
// Data (D*): load the 18.6.0 database, `os migrate apply --yes`,
// `os migrate protocol --to 19 --apply --yes` (the step the 19 boot names for an
// 18 database), `os migrate meta --stored`.
// Boot (B*): `os start` on that database; the people sign in with their 18
// passwords, every seeded record reads back, the stored view is served valid,
// and the field reads are the RULED 19 ones.
// Helper wiring (H*): the same sources behind a `composeStacks(createCrmStack(…))`
// config (the HotCRM shape), for the edits the tool can prove there.
//
// ## Reds that wait on a card
//
// An assertion whose fix is still open would be declared in ASSERTIONS with
// `waitsOn` (none is today). It would still red the run, and read as "waiting"
// only while all three hold: the red is the failure
// that card describes (a step that broke some other way flags its red
// `unexpected`, e.g. a dry run that exits non-zero), and the card reads `open`
// on the GitHub API in this run. Anything else is UNEXPECTED. A waiting
// assertion that passes is a STALE entry and keeps the verdict red until its
// `waitsOn` is dropped, so the list can never sit there excusing a later
// regression of the same assertion.
//
// The mechanical change sets the chain applies are pinned by conversion id and
// path (EXPECTED_APPLIED: template 12, helper 15), so a conversion that stops
// firing reds the run instead of passing on the tool's own report.
//
// ## The dispatch-gates population
//
// This is an install / build / boot pipeline driven from one workflow
// (`upgrade-source-gate.yml`), not a named local check family; its
// `--self-test` covers the pure judgements (pin rewrite, lockfile resolution,
// drift explanation, helper refusals, the verdict) on fixtures, no network.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, 'fixture-18.6.0');
const FIXTURE_DB = resolve(HERE, 'fixture-db-18.6.0');
const HELPER_WIRING = resolve(HERE, 'helper-wiring');

// The generator's published, non-secret boot values (generate-fixture-db.mjs).
const FIXTURE_ENV = {
  OS_AUTH_SECRET: 'upgrade-source-gate-fixture-auth-secret-not-a-secret',
  OS_SECRET_KEY: createHash('sha256').update('upgrade-source-gate-fixture-secret-key-not-a-secret').digest('hex'),
};

const VIEW_ALL_FIELDS = 'permission-view-all-fields-beside-record-bypass';

/**
 * Every assertion this gate makes, in run order. `waitsOn` names the open card
 * whose fix turns it green; it is the expected-red list, in one place.
 */
export const ASSERTIONS = Object.freeze([
  { id: 'P1', title: 'the committed database.sql and manifest.json hash to the sha256 their provenance.json records' },
  { id: 'T1', title: "every name in this checkout's overrides.json that the install resolved came from its tarball, and every declared @objectstack/* dependency is pinned to one" },
  { id: 'T11', title: 'the dry run, --json and human, both exit 0 and the --json run prints its JSON report' },
  { id: 'T2', title: "the dry run names the auditor's own field row beside Modify All: --json ownFieldRowNarrowing has crm18_auditor / crm18_contact.salary, read-and-edit on 18 → hidden on 19, and the human report names the same row" },
  { id: 'T10', title: 'the dry run applies exactly the pinned 12 mechanical changes (conversion id + path), no more and no fewer' },
  { id: 'T3', title: '`os migrate meta --from 18 --write` exits 0' },
  { id: 'T4', title: '`--write` writes every mechanical change and its re-check agrees' },
  { id: 'T5', title: 'a re-run of `os migrate meta --from 18` reports applied: 0' },
  { id: 'T6', title: "the config's engines.protocol reads '^19'" },
  { id: 'T7', title: '`os validate` exits 0' },
  { id: 'T8', title: '`os migrate meta` tells the user to run `os build --update-access-matrix` when its edits move the committed access matrix' },
  { id: 'T9', title: '`os build` passes, or stops only on access-matrix drift every line of which is a View All Fields edit the migration made; `--update-access-matrix` then builds' },
  { id: 'D1', title: '`os migrate apply --yes` on the 18.6.0 database exits 0' },
  { id: 'D2', title: '`os migrate protocol --to 19 --apply --yes` on that database exits 0' },
  { id: 'D3', title: '`os migrate meta --stored` refuses the stored view 19 serves invalid: exit 1, clean: false, the row servedInvalid at list.bulkActions and pending rewrite' },
  { id: 'D4', title: '`os migrate meta --stored --apply --yes` rewrites that stored view row and exits 0' },
  { id: 'B1', title: 'the app boots on the migrated database and answers /health' },
  { id: 'B2', title: 'every person signs in with their 18 password' },
  { id: 'B3', title: 'every seeded record reads back by id, with every value it was seeded with' },
  { id: 'B4', title: 'the stored view customization is served valid, with its stored columns' },
  { id: 'B5', title: "the auditor reads every contact and no contact's salary, while the owner reads every salary (the ruled 19 field axis: the set's own readable:false row beats View All / Modify All)" },
  { id: 'B6', title: "the auditor's edit of a contact's salary is refused 403 PERMISSION_DENIED (viewAllFields votes read only)" },
  { id: 'B7', title: "the member still reads no account's notes, while the owner reads every account's notes" },
  { id: 'B8', title: 'the validation rule still refuses a negative annual revenue (400 VALIDATION_FAILED), as on 18' },
  { id: 'H1', title: 'helper wiring: `--write` writes or names, with the builder it cannot follow, every mechanical change and the range' },
  { id: 'H2', title: 'helper wiring: `--write` exits non-zero exactly when it left a change by hand' },
  { id: 'H3', title: 'helper wiring: once the named edits are applied, a re-run reports applied: 0' },
  { id: 'H4', title: 'helper wiring: `os validate` exits 0' },
  { id: 'H5', title: 'helper wiring: `os build` passes under the same drift rule as T9' },
  { id: 'H6', title: 'helper wiring: `--write` reports exactly the pinned 15 mechanical changes (conversion id + path)' },
]);

/**
 * The mechanical change sets the chain applies to the fixture, by conversion id
 * and path, as measured on the merge preview of 3e569944c1 (CI run 46912699833).
 * Pinned so a conversion that stops firing reds here instead of passing on the
 * tool's own report of what it applied. The helper wiring's composed stack also
 * carries each object's own copy of its actions (`objects[N].actions[M]`), hence 15.
 */
const VAF = 'permission-view-all-fields-beside-record-bypass';
const LOC = 'action-locations-acted-on';
const SEL = 'view-bulk-actions-to-action-selection';
export const EXPECTED_APPLIED = Object.freeze({
  template: Object.freeze([
    [VAF, 'permissions[0].objects.crm18_account.viewAllFields'],
    [VAF, 'permissions[0].objects.crm18_contact.viewAllFields'],
    [LOC, 'actions[0].locations'], [LOC, 'actions[1].locations'], [LOC, 'actions[2].locations'],
    [SEL, 'views[0].list.bulkActions'], [SEL, 'views[0].list.bulkActions'],
    [SEL, 'views[1].list.bulkActions'], [SEL, 'views[1].list.bulkActions'],
    [SEL, 'actions[0].locations'], [SEL, 'actions[1].locations'], [SEL, 'actions[2].locations'],
  ]),
  helper: Object.freeze([
    [VAF, 'permissions[0].objects.crm18_account.viewAllFields'],
    [VAF, 'permissions[0].objects.crm18_contact.viewAllFields'],
    [LOC, 'actions[0].locations'], [LOC, 'actions[1].locations'], [LOC, 'actions[2].locations'],
    [LOC, 'objects[1].actions[0].locations'], [LOC, 'objects[2].actions[0].locations'], [LOC, 'objects[2].actions[1].locations'],
    [SEL, 'views[0].list.bulkActions'], [SEL, 'views[0].list.bulkActions'],
    [SEL, 'views[1].list.bulkActions'], [SEL, 'views[1].list.bulkActions'],
    [SEL, 'objects[1].actions[0].locations'], [SEL, 'objects[2].actions[0].locations'], [SEL, 'objects[2].actions[1].locations'],
  ]),
});

// ── Pure judgements (each covered by --self-test) ─────────────────────────

/** The version a packed tarball spec carries: `file:…/objectstack-cli-19.0.0-next.3.tgz` → `19.0.0-next.3`. */
export function tarballVersion(spec) {
  const m = /-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\.tgz$/.exec(spec ?? '');
  return m ? m[1] : null;
}

/**
 * The user's pin bump: every `@objectstack/*` dependency set to the version its
 * tarball carries. Returns the new manifest and the names it could not pin.
 */
export function bumpPins(pkg, overrides) {
  const out = JSON.parse(JSON.stringify(pkg));
  const missing = [];
  for (const key of ['dependencies', 'devDependencies']) {
    for (const name of Object.keys(out[key] ?? {})) {
      if (!name.startsWith('@objectstack/')) continue;
      const version = tarballVersion(overrides[name]);
      if (version) out[key][name] = version;
      else missing.push(name);
    }
  }
  return { pkg: out, missing };
}

/** The project's own pnpm-workspace.yaml with every packed tarball pinned through `overrides`. */
export function appendOverrides(workspaceYaml, overrides) {
  return [
    workspaceYaml.replace(/\s*$/, ''),
    '',
    '# appended by the upgrade-source gate: every publishable package of the checkout',
    '# redirected to its packed tarball.',
    'overrides:',
    ...Object.entries(overrides).map(([name, spec]) => `  '${name}': '${spec}'`),
    '',
  ].join('\n');
}

/**
 * scaffold-e2e.yml's reading of the lockfile, over EVERY name in overrides.json:
 * which resolved from a tarball, which leaked to the registry; and which declared
 * `@objectstack/*` names resolved from neither.
 */
export function lockfileResolution(lockText, names, declared) {
  const lines = lockText.split(/\r?\n/);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pinned = new Set();
  const leaked = new Set();
  for (const name of names) {
    const key = new RegExp(`^\\s*'?${esc(name)}@([^']+?)'?:\\s*$`);
    for (const line of lines) {
      const m = key.exec(line);
      if (!m) continue;
      if (m[1].startsWith('file:')) pinned.add(name);
      else if (/^[0-9]/.test(m[1])) leaked.add(`${name}@${m[1]}`);
    }
  }
  return { scanned: names.length, pinned: pinned.size, unpinned: declared.filter((n) => !pinned.has(n)), leaked: [...leaked].sort() };
}

/** An applied list against a pinned one, as multisets of `conversionId path`. */
export function appliedSetDiff(applied, expected) {
  const key = (c, p) => `${c} ${p ?? '(no path)'}`;
  const want = new Map();
  for (const [c, p] of expected) want.set(key(c, p), (want.get(key(c, p)) ?? 0) + 1);
  const extra = [];
  for (const a of applied ?? []) {
    const k = key(a.conversionId, a.path);
    if ((want.get(k) ?? 0) > 0) want.set(k, want.get(k) - 1);
    else extra.push(k);
  }
  const missing = [...want].flatMap(([k, n]) => Array(n).fill(k));
  return { missing, extra };
}

/** The fields of `values` a read row disagrees with (a reference read back as `{ id }` compares by id). */
export function valueMismatches(row, values) {
  const out = [];
  for (const [field, want] of Object.entries(values ?? {})) {
    const raw = row?.[field];
    const got = raw && typeof raw === 'object' && 'id' in raw ? raw.id : raw;
    const same = typeof want === 'number' ? Number(got) === want : String(got) === String(want);
    if (!same) out.push(`${field}: read ${JSON.stringify(raw)}, seeded ${JSON.stringify(want)}`);
  }
  return out;
}

/** Which committed fixture files do not hash to what provenance.json records. `files` maps name → contents. */
export function provenanceMismatches(provenance, files) {
  const out = [];
  for (const [name, text] of Object.entries(files)) {
    const want = provenance?.sha256?.[name];
    const got = createHash('sha256').update(text).digest('hex');
    if (want !== got) out.push(`${name}: sha256 ${got}, provenance records ${want ?? 'nothing'}`);
  }
  return out;
}

/** The `engines.protocol` range a source file declares, or null. */
export function declaredProtocol(sourceText) {
  const m = /engines\s*:\s*\{[^}]*?protocol\s*:\s*(['"`])([^'"`]+)\1/.exec(sourceText);
  return m ? m[2] : null;
}

const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

/**
 * Whether a build's access-matrix drift is explained by the migration: every
 * drift line is a View All Fields gain on an object the chain added
 * `viewAllFields` to. Returns `{ drift, unexplained }`; `drift` false when the
 * output reports none.
 */
export function explainDrift(buildOutput, applied) {
  const text = stripAnsi(buildOutput);
  if (!/Access matrix drift/.test(text)) return { drift: false, unexplained: [] };
  const objects = new Set(
    (applied ?? [])
      .filter((a) => a.conversionId === VIEW_ALL_FIELDS)
      .map((a) => /\.objects\.([^.]+)\.viewAllFields$/.exec(a.path)?.[1])
      .filter(Boolean),
  );
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('•'));
  const unexplained = lines.filter((line) => {
    const m = /^•\s*'([^']+)' gains View All Fields on '([^']+)'$/.exec(line);
    return !m || !objects.has(m[2]);
  });
  if (lines.length === 0) unexplained.push('(the build reported drift but listed no change)');
  return { drift: true, unexplained };
}

/**
 * The helper wiring's `--write` report judged: every applied change is either
 * written or listed by hand naming what built it, and the range likewise.
 * Returns the problems found (empty = honest).
 */
export function judgeHelperWrite(json) {
  const problems = [];
  const write = json?.write;
  if (!write) return ['the run printed no `write` report'];
  const builder = (reason) => /`[A-Za-z_$][\w$]*\(…\)`/.test(reason ?? '');
  const accounted = write.written.length + write.manual.length;
  if (accounted !== json.applied.length) {
    problems.push(`${json.applied.length} change(s) applied, ${write.written.length} written + ${write.manual.length} left by hand = ${accounted}`);
  }
  for (const m of write.manual) {
    if (m.kind !== 'helper' || !builder(m.reason)) {
      problems.push(`${m.path} (${m.conversionId}) left as [${m.kind}] without naming the call that built it: ${m.reason}`);
    }
  }
  if ((write.unexplained ?? []).length > 0) problems.push(`unexplained: ${JSON.stringify(write.unexplained)}`);
  const range = write.range;
  if (range && range.status !== 'written' && !(range.kind === 'helper' && builder(range.reason))) {
    problems.push(`the protocol range was left as [${range.kind}] without naming the call that built it: ${range.reason}`);
  }
  if (write.written.length > 0 && write.verification && write.verification.ok !== true) {
    problems.push(`the re-check over the written sources disagreed: ${JSON.stringify(write.verification)}`);
  }
  return problems;
}

/** Rows out of a data-API list answer, whatever envelope it wears. */
export function rowsOf(body) {
  return Array.isArray(body) ? body : (body?.records ?? body?.data?.records ?? body?.value ?? body?.data ?? []);
}

/**
 * The run's verdict from per-assertion results (`pass` | `fail` | `not-run`).
 * Every declared assertion must have a result; a missing one is `not-run`.
 */
export function verdict(assertions, results, cardStates = {}) {
  const rows = assertions.map((a) => ({ ...a, ...(results[a.id] ?? { status: 'not-run', detail: 'never reached' }) }));
  // A red counts as waiting only while ALL hold: it declares a card, the red is the
  // failure that card describes (not flagged `unexpected` by its own step, e.g. a
  // command that exited non-zero), and the card is read as open. A closed or
  // unreadable card makes it UNEXPECTED, so a waitsOn cannot outlive its card.
  const isWaiting = (r) => r.status !== 'pass' && r.waitsOn && !r.unexpected && cardStates[r.waitsOn] === 'open';
  const waiting = rows.filter(isWaiting);
  const unexpected = rows.filter((r) => r.status !== 'pass' && !isWaiting(r));
  // A declared waitsOn that passes is a STALE entry: the verdict stays red until it
  // is dropped, so the list cannot sit there excusing a later regression.
  const landed = rows.filter((r) => r.status === 'pass' && r.waitsOn);
  return { rows, waiting, unexpected, landed, cardStates, green: waiting.length === 0 && unexpected.length === 0 && landed.length === 0 };
}

export function renderSummary(v) {
  const out = ['## Upgrade-source gate (v18 → v19)', ''];
  out.push('| Id | Result | Assertion | Waits on |', '|---|---|---|---|');
  for (const r of v.rows) {
    const mark = r.status === 'pass' ? 'PASS' : r.status === 'fail' ? 'FAIL' : 'NOT RUN';
    out.push(`| ${r.id} | ${mark} | ${r.title.replace(/\|/g, '\\|')} | ${r.waitsOn ? `#${r.waitsOn}` : ''} |`);
  }
  out.push('');
  if (v.waiting.length > 0) {
    out.push(`Expected red, waiting on an open fix: ${v.waiting.map((r) => `${r.id} (#${r.waitsOn})`).join(', ')}.`);
  }
  if (v.unexpected.length > 0) {
    const why = (r) => (r.waitsOn
      ? (r.unexpected ? `not the failure #${r.waitsOn} describes` : `#${r.waitsOn} reads ${v.cardStates?.[r.waitsOn] ?? 'unknown'}`)
      : 'no card declared');
    out.push(`UNEXPECTED red: ${v.unexpected.map((r) => `${r.id} (${why(r)})`).join(', ')}.`);
  }
  if (v.landed.length > 0) {
    out.push(`STALE expected-red entry: ${v.landed.map((r) => `${r.id} (#${r.waitsOn})`).join(', ')} passes — that fix has landed; drop its \`waitsOn\` in run.mjs (red until then).`);
  }
  out.push('', v.green ? 'Verdict: GREEN.' : 'Verdict: RED.');
  for (const r of v.rows.filter((x) => x.status !== 'pass')) {
    out.push('', `### ${r.id} ${r.status === 'fail' ? 'FAIL' : 'NOT RUN'}${r.waitsOn ? ` (waits on #${r.waitsOn})` : ''}`, '', '```text', String(r.detail ?? '').slice(0, 4000), '```');
  }
  return `${out.join('\n')}\n`;
}

// ── The walk ───────────────────────────────────────────────────────────────

const results = {};
function record(id, ok, detail, { unexpected = false } = {}) {
  if (!ASSERTIONS.some((a) => a.id === id)) throw new Error(`run.mjs records an undeclared assertion ${id}`);
  results[id] = { status: ok ? 'pass' : 'fail', detail: detail ?? '', ...(unexpected ? { unexpected: true } : {}) };
  const a = ASSERTIONS.find((x) => x.id === id);
  const tag = ok ? 'PASS' : `FAIL${a.waitsOn && !unexpected ? ` (declared to wait on #${a.waitsOn})` : ' (UNEXPECTED)'}`;
  const first = String(detail ?? '').split('\n')[0].slice(0, 200);
  console.log(`[${id}] ${tag} ${a.title}${ok ? (first ? `\n      ${first}` : '') : `\n      ${String(detail ?? '').split('\n').slice(0, 12).join('\n      ')}`}`);
  if (!ok && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=upgrade-source ${id}${a.waitsOn ? ` (waits on #${a.waitsOn})` : ''}::${a.title}`);
  }
}

let logDir = '';
let commandCount = 0;
function sh(label, cmd, args, { cwd, env, timeoutMs = 300_000 } = {}) {
  commandCount += 1;
  const r = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: timeoutMs,
  });
  const file = join(logDir, `${String(commandCount).padStart(2, '0')}-${label}.log`);
  writeFileSync(file, `$ ${cmd} ${args.join(' ')}\n(cwd ${cwd})\nexit ${r.status}${r.error ? ` (${r.error.message})` : ''}\n\n--- stdout\n${r.stdout ?? ''}\n--- stderr\n${r.stderr ?? ''}\n`);
  console.log(`  $ ${[cmd, ...args].join(' ')}  → exit ${r.status}  (log: ${file})`);
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', file };
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

const tail = (r, n = 30) => stripAnsi(`${r.stdout}\n${r.stderr}`).trim().split('\n').slice(-n).join('\n');

function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.unref();
    s.on('error', fail);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

/** Copy the fixture (and an overlay wiring over it), bump its pins, pin the tarballs and install. */
function prepareProject(dir, overrides, tarballs, overlay) {
  cpSync(FIXTURE, dir, { recursive: true });
  if (overlay) cpSync(overlay, dir, { recursive: true });
  const { pkg, missing } = bumpPins(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), overrides);
  if (missing.length > 0) throw new Error(`no packed tarball for ${missing.join(', ')} in ${tarballs}/overrides.json`);
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), appendOverrides(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8'), overrides));
  const install = sh('install', 'pnpm', ['install', '--no-frozen-lockfile'], { cwd: dir, timeoutMs: 900_000 });
  const declared = [pkg.dependencies, pkg.devDependencies].flatMap((d) => Object.keys(d ?? {})).filter((n) => n.startsWith('@objectstack/'));
  return { install, declared };
}

/** `os build`, judged under the drift rule; on explained drift, `--update-access-matrix`, then a plain build. */
function buildUnderDriftRule(label, dir, os, applied) {
  const first = sh(`${label}-build`, os, ['build'], { cwd: dir });
  if (first.status === 0) return { ok: true, detail: 'built with no drift' };
  const { drift, unexplained } = explainDrift(`${first.stdout}\n${first.stderr}`, applied);
  if (!drift) return { ok: false, detail: tail(first) };
  if (unexplained.length > 0) return { ok: false, detail: `access-matrix drift the migration does not explain:\n${unexplained.join('\n')}` };
  const update = sh(`${label}-build-update-matrix`, os, ['build', '--update-access-matrix'], { cwd: dir });
  if (update.status !== 0) return { ok: false, detail: tail(update) };
  const again = sh(`${label}-build-again`, os, ['build'], { cwd: dir });
  return again.status === 0
    ? { ok: true, detail: 'drift on the migration\'s own viewAllFields edits only; --update-access-matrix, then a clean build' }
    : { ok: false, detail: tail(again) };
}

async function http(base, token, method, path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (res.status === 429 && attempt < 8) {
      await new Promise((ok) => setTimeout(ok, 5000));
      continue;
    }
    return { status: res.status, json: parseJson(text) ?? text };
  }
}

async function bootAndRead(dir, os, env, manifest) {
  const port = await freePort();
  const base = `http://localhost:${port}/api/v1`;
  const logFile = join(logDir, 'boot-server.log');
  const server = spawn(os, ['start', '--artifact', './dist/objectstack.json', '--port', String(port)], {
    cwd: dir,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((ok) => server.on('exit', ok));
  try {
    let healthy = false;
    for (let i = 0; i < 60 && !healthy && server.exitCode === null; i++) {
      healthy = await fetch(`${base}/health`).then((r) => r.ok, () => false);
      if (!healthy) await new Promise((ok) => setTimeout(ok, 2000));
    }
    record('B1', healthy, healthy ? `healthy on :${port}` : stripAnsi(log).split('\n').filter((l) => /✗|ERROR|refus/i.test(l)).slice(0, 8).join('\n') || stripAnsi(log).slice(-3000));
    if (!healthy) return;

    // B2: the people sign in with their 18 passwords.
    const tokens = {};
    const failed = [];
    for (const [key, p] of Object.entries(manifest.people)) {
      const r = await http(base, null, 'POST', '/auth/sign-in/email', { email: p.email, password: p.password });
      if (r.status === 200 && r.json?.token) tokens[key] = r.json.token;
      else failed.push(`${key}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    }
    record('B2', failed.length === 0, failed.join('\n'));
    if (!tokens.owner) return;

    // B3: every seeded record, by id and name.
    const missing = [];
    const ownerRows = {};
    let compared = 0;
    for (const object of [...new Set(manifest.records.map((r) => r.object))]) {
      const r = await http(base, tokens.owner, 'GET', `/data/${object}?limit=200`);
      const rows = rowsOf(r.json);
      ownerRows[object] = rows;
      for (const rec of manifest.records.filter((x) => x.object === object)) {
        const row = rows.find((x) => x.id === rec.id);
        if (!row) { missing.push(`${object} ${rec.id} '${rec.name}': not read back (status ${r.status})`); continue; }
        const off = valueMismatches(row, rec.values);
        compared += Object.keys(rec.values ?? {}).length;
        if (off.length > 0) missing.push(`${object} ${rec.id} '${rec.name}': ${off.join('; ')}`);
      }
    }
    record('B3', missing.length === 0, missing.length === 0
      ? `${manifest.records.length} records read back, ${compared} seeded values equal`
      : missing.join('\n'));

    // B4: the stored view.
    const sv = manifest.storedView;
    const view = await http(base, tokens.owner, 'GET', `/meta/view/${sv.name}`);
    const item = view.json?.item;
    const columns = item?.list?.columns?.map((c) => c.field) ?? [];
    const valid = item?._diagnostics?.valid === true;
    const sameColumns = JSON.stringify(columns) === JSON.stringify(sv.columns);
    record('B4', view.status === 200 && valid && sameColumns,
      `status ${view.status}; _diagnostics ${JSON.stringify(item?._diagnostics ?? null).slice(0, 600)}; columns ${JSON.stringify(columns)} (stored ${JSON.stringify(sv.columns)})`);

    const contacts = manifest.records.filter((r) => r.object === 'crm18_contact');
    const accounts = manifest.records.filter((r) => r.object === 'crm18_account');

    // B5/B6: the auditor, under the ruled 19 field axis.
    if (tokens.auditor) {
      const r = await http(base, tokens.auditor, 'GET', '/data/crm18_contact?limit=200');
      const rows = rowsOf(r.json);
      const withSalary = rows.filter((x) => x.salary !== undefined && x.salary !== null);
      // Positive control: the owner reads the very field, on every contact, so its absence above is the auditor's grant.
      const ownerSalaries = (ownerRows.crm18_contact ?? []).filter((x) => x.salary !== undefined && x.salary !== null);
      record('B5', r.status === 200 && rows.length === contacts.length && withSalary.length === 0 && ownerSalaries.length === contacts.length,
        `auditor: status ${r.status}, ${rows.length} of ${contacts.length} contacts, salary on ${withSalary.length}; control, owner: salary on ${ownerSalaries.length} of ${contacts.length} (on 18 the auditor read it: ${manifest.observedOn18.auditorReadsSalary})`);
      const target = contacts[0];
      const edit = await http(base, tokens.auditor, 'PATCH', `/data/crm18_contact/${target.id}`, { salary: 1 });
      // A refusal is judged by its envelope (status + code), never by a bare 4xx.
      record('B6', edit.status === 403 && edit.json?.code === 'PERMISSION_DENIED',
        `PATCH salary as the auditor answered ${edit.status}: ${JSON.stringify(edit.json).slice(0, 300)}`);
    } else {
      record('B5', false, 'the auditor could not sign in (B2)');
      record('B6', false, 'the auditor could not sign in (B2)');
    }

    // B7: the member's hidden account notes.
    if (tokens.member) {
      const r = await http(base, tokens.member, 'GET', '/data/crm18_account?limit=200');
      const rows = rowsOf(r.json);
      const withNotes = rows.filter((x) => x.notes !== undefined && x.notes !== null);
      const ownerNotes = (ownerRows.crm18_account ?? []).filter((x) => x.notes !== undefined && x.notes !== null);
      record('B7', r.status === 200 && rows.length === accounts.length && withNotes.length === 0 && ownerNotes.length === accounts.length,
        `member: status ${r.status}, ${rows.length} of ${accounts.length} accounts, notes on ${withNotes.length}; control, owner: notes on ${ownerNotes.length} of ${accounts.length}`);
    } else {
      record('B7', false, 'the member could not sign in (B2)');
    }

    // B8: the validation rule.
    const neg = await http(base, tokens.owner, 'POST', '/data/crm18_account', { name: 'Negative Co', annual_revenue: -1 });
    record('B8', neg.status === manifest.observedOn18.negativeRevenueStatus && neg.json?.code === 'VALIDATION_FAILED',
      `answered ${neg.status} (18 answered ${manifest.observedOn18.negativeRevenueStatus}): ${JSON.stringify(neg.json).slice(0, 300)}`);
  } finally {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await Promise.race([exited, new Promise((ok) => setTimeout(ok, 10_000))]);
      if (server.exitCode === null) server.kill('SIGKILL');
    }
    writeFileSync(logFile, log);
  }
}

async function walk({ tarballs, work }) {
  const overrides = JSON.parse(readFileSync(join(tarballs, 'overrides.json'), 'utf8'));
  if (existsSync(work) && readdirSync(work).length > 0) throw new Error(`--work ${work} is not empty; give the run a new directory`);
  mkdirSync(work, { recursive: true });
  logDir = join(work, 'logs');
  mkdirSync(logDir, { recursive: true });
  const manifestText = readFileSync(join(FIXTURE_DB, 'manifest.json'), 'utf8');
  const sqlText = readFileSync(join(FIXTURE_DB, 'database.sql'), 'utf8');
  const manifest = JSON.parse(manifestText);

  // The committed database is the one the generator wrote: its hashes, as recorded.
  const provenance = JSON.parse(readFileSync(join(FIXTURE_DB, 'provenance.json'), 'utf8'));
  const hashMismatches = provenanceMismatches(provenance, { 'database.sql': sqlText, 'manifest.json': manifestText });
  record('P1', hashMismatches.length === 0,
    hashMismatches.length === 0 ? `database.sql and manifest.json match provenance.json (${provenance.packages})` : hashMismatches.join('\n'));

  // ── Template wiring ──
  console.log('\n== Template wiring (the 18.6.0 blank template\'s exportsOf(…) config) ==');
  const app = join(work, 'template');
  const { install, declared } = prepareProject(app, overrides, tarballs);
  if (install.status !== 0) {
    record('T1', false, `pnpm install exited ${install.status}:\n${tail(install)}`);
    return;
  }
  const res = lockfileResolution(readFileSync(join(app, 'pnpm-lock.yaml'), 'utf8'), Object.keys(overrides), declared);
  const resOk = res.unpinned.length === 0 && res.leaked.length === 0;
  record('T1', resOk, resOk
    ? `${res.pinned} package(s) resolved from packed tarballs, 0 from the registry, over all ${res.scanned} names in overrides.json; all ${declared.length} declared @objectstack/* among them`
    : [...res.leaked.map((l) => `resolved from the registry: ${l}`), ...res.unpinned.map((n) => `declared but not resolved from a tarball: ${n}`)].join('\n'));
  const os = join(app, 'node_modules/.bin/os');

  const dry = sh('meta-dry-run', os, ['migrate', 'meta', '--from', '18', '--json'], { cwd: app });
  const dryJson = parseJson(dry.stdout);
  const dryHuman = sh('meta-dry-run-human', os, ['migrate', 'meta', '--from', '18'], { cwd: app });
  const dryText = `${dry.stdout}\n${dryHuman.stdout}\n${dryHuman.stderr}`;
  const dryClean = dry.status === 0 && dryJson !== null && dryHuman.status === 0;
  record('T11', dryClean, `--json exited ${dry.status} (${dryJson === null ? 'stdout is not JSON' : `JSON: applied ${dryJson.applied?.length}, todos ${dryJson.todos?.length}`}), the human run exited ${dryHuman.status}`
    + (dryClean ? '' : `\n${tail(dry, 12)}\n${tail(dryHuman, 12)}`));
  if (!dryClean) {
    // The dry run itself broke: T11 carries that red, and T2's own red is flagged as not its failure.
    record('T2', false, `the dry run did not run cleanly: --json exited ${dry.status} (${dryJson === null ? 'stdout is not JSON' : 'JSON parsed'}), the human run exited ${dryHuman.status}\n${tail(dry, 12)}\n${tail(dryHuman, 12)}`, { unexpected: true });
  } else {
    // The dry run's --json report names each own field row that protocol 19 narrows
    // beside Modify All (`ownFieldRowNarrowing`): the fixture's auditor row must be
    // there, with its 18 and 19 outcomes.
    const rows = Array.isArray(dryJson.ownFieldRowNarrowing) ? dryJson.ownFieldRowNarrowing : null;
    const entry = rows?.find((r) => r.set === 'crm18_auditor' && r.field === 'crm18_contact.salary');
    const jsonNamed = entry?.protocol18 === 'read-and-edit' && entry?.protocol19 === 'hidden';
    // The human report names the same row: its subject (set and field row), never its prose.
    const humanNamed = stripAnsi(dryHuman.stdout).split('\n')
      .some((l) => l.includes("permission set 'crm18_auditor'") && l.includes("field row 'crm18_contact.salary'"));
    const named = jsonNamed && humanNamed;
    record('T2', named, named
      ? `ownFieldRowNarrowing names crm18_auditor's crm18_contact.salary: protocol18 ${entry.protocol18}, protocol19 ${entry.protocol19} (${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}); the human report names the same row`
      : `both dry runs exited 0 (applied ${dryJson.applied.length}). JSON: ${jsonNamed ? 'names the row' : rows === null ? 'the --json report carries no ownFieldRowNarrowing list' : `ownFieldRowNarrowing holds ${JSON.stringify(rows).slice(0, 600)}, and no entry reads crm18_auditor / crm18_contact.salary going read-and-edit → hidden`}. `
        + `Human: ${humanNamed ? 'names the row' : "no line names permission set 'crm18_auditor' with field row 'crm18_contact.salary'"}.`);
  }
  const dryDiff = appliedSetDiff(dryJson?.applied, EXPECTED_APPLIED.template);
  record('T10', dryJson !== null && dryDiff.missing.length === 0 && dryDiff.extra.length === 0,
    dryJson === null ? 'the --json dry run printed no JSON'
      : dryDiff.missing.length + dryDiff.extra.length === 0 ? `${dryJson.applied.length} applied = the pinned ${EXPECTED_APPLIED.template.length}`
        : `missing: ${dryDiff.missing.join('; ') || 'none'}\nextra: ${dryDiff.extra.join('; ') || 'none'}`);

  const write = sh('meta-write', os, ['migrate', 'meta', '--from', '18', '--write', '--json'], { cwd: app });
  const writeJson = parseJson(write.stdout);
  record('T3', write.status === 0, `exit ${write.status}; ${writeJson ? `applied ${writeJson.applied.length}, written ${writeJson.write?.written?.length ?? '?'}` : 'no JSON'}\n${tail(write)}`);
  const w = writeJson?.write;
  const allWritten = Boolean(w) && w.status === 'written' && w.manual.length === 0 && w.written.length === writeJson.applied.length
    && w.verification?.ok === true && (w.unexplained ?? []).length === 0;
  record('T4', allWritten, w
    ? `status ${w.status}; applied ${writeJson.applied.length}, written ${w.written.length}, by hand ${w.manual.length}; verification ${JSON.stringify(w.verification)}\n${w.manual.map((m) => `${m.path} [${m.kind}] ${m.reason}`).join('\n')}`
    : `no write report:\n${tail(write)}`);

  const rerun = sh('meta-rerun', os, ['migrate', 'meta', '--from', '18', '--json'], { cwd: app });
  const rerunJson = parseJson(rerun.stdout);
  record('T5', rerun.status === 0 && rerunJson?.applied?.length === 0,
    `exit ${rerun.status}; applied ${rerunJson?.applied?.length ?? '(no JSON)'}: ${JSON.stringify(rerunJson?.applied?.map((a) => a.path) ?? []).slice(0, 800)}`);

  const range = declaredProtocol(readFileSync(join(app, 'objectstack.config.ts'), 'utf8'));
  record('T6', range === '^19', `objectstack.config.ts declares engines.protocol ${JSON.stringify(range)}`);

  const validate = sh('validate', os, ['validate'], { cwd: app });
  record('T7', validate.status === 0, tail(validate));

  const applied = writeJson?.applied ?? dryJson?.applied ?? [];
  const movesMatrix = applied.some((a) => a.conversionId === VIEW_ALL_FIELDS) && existsSync(join(FIXTURE, 'access-matrix.json'));
  const toldMatrix = /update-access-matrix/.test(`${dryText}\n${write.stdout}\n${write.stderr}`);
  record('T8', !movesMatrix || toldMatrix,
    'the chain adds viewAllFields to permission entries the committed access-matrix.json records, and neither the dry run nor --write names `os build --update-access-matrix`');

  const built = buildUnderDriftRule('template', app, os, applied);
  record('T9', built.ok, built.detail);

  // ── Data ──
  console.log('\n== Data (the database 18.6.0 wrote) ==');
  const dbFile = join(work, 'fixture.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbFile);
  db.exec(readFileSync(join(FIXTURE_DB, 'database.sql'), 'utf8'));
  db.close();
  const dbEnv = { ...FIXTURE_ENV, OS_DATABASE_URL: `file:${dbFile}` };

  const apply = sh('migrate-apply', os, ['migrate', 'apply', '--yes'], { cwd: app, env: dbEnv });
  record('D1', apply.status === 0, tail(apply));
  const proto = sh('migrate-protocol', os, ['migrate', 'protocol', '--to', '19', '--apply', '--yes'], { cwd: app, env: dbEnv });
  record('D2', proto.status === 0, tail(proto));

  // The operator's loop: the read-only preview first, then --apply for what it lists.
  const stored = sh('meta-stored', os, ['migrate', 'meta', '--stored', '--json'], { cwd: app, env: dbEnv });
  const storedJson = parseJson(stored.stdout);
  const storedRow = storedJson?.rows?.find((r) => r.type === 'view' && r.name === manifest.storedView.name);
  const outcomes = JSON.stringify((storedJson?.rows ?? []).map((r) => ({ type: r.type, name: r.name, outcome: r.outcome })));
  const refused = stored.status === 1 && storedJson?.clean === false && storedJson?.servedInvalid >= 1
    && storedRow?.outcome === 'pending' && storedRow?.servedInvalid?.path === 'list.bulkActions';
  record('D3', refused,
    `--stored exited ${stored.status}; clean ${JSON.stringify(storedJson?.clean)}, servedInvalid ${JSON.stringify(storedJson?.servedInvalid)}, pending ${JSON.stringify(storedJson?.pending)}; rows ${outcomes}; `
    + `the view row: servedInvalid at ${JSON.stringify(storedRow?.servedInvalid?.path ?? null)}${refused ? '' : `; ${String(storedRow?.todos?.[0]?.reason ?? storedRow?.reason ?? '').slice(0, 400)}`}`);
  const applyStored = sh('meta-stored-apply', os, ['migrate', 'meta', '--stored', '--apply', '--yes', '--json'], { cwd: app, env: dbEnv });
  const aj = parseJson(applyStored.stdout);
  const appliedRow = aj?.rows?.find((r) => r.type === 'view' && r.name === manifest.storedView.name);
  record('D4', applyStored.status === 0 && appliedRow?.outcome === 'rewritten',
    `--stored --apply exited ${applyStored.status}; the view row ${appliedRow ? `'${appliedRow.outcome}'` : 'unreported'}: `
    + `${String(appliedRow?.todos?.[0]?.reason ?? appliedRow?.reason ?? aj?.error ?? '').slice(0, 500)}`);

  // ── Boot ──
  console.log('\n== Boot (os start on the migrated database) ==');
  await bootAndRead(app, os, dbEnv, manifest);

  // ── Helper wiring ──
  console.log('\n== Helper wiring (composeStacks(createCrmStack(…)), the HotCRM shape) ==');
  const helper = join(work, 'helper');
  const helperInstall = prepareProject(helper, overrides, tarballs, HELPER_WIRING);
  if (helperInstall.install.status !== 0) {
    record('H1', false, `pnpm install exited ${helperInstall.install.status}:\n${tail(helperInstall.install)}`);
    return;
  }
  const hos = join(helper, 'node_modules/.bin/os');
  const hwrite = sh('helper-meta-write', hos, ['migrate', 'meta', '--from', '18', '--write', '--json'], { cwd: helper });
  const hj = parseJson(hwrite.stdout);
  const problems = judgeHelperWrite(hj);
  record('H1', hj !== null && problems.length === 0, hj ? problems.join('\n') : `no JSON:\n${tail(hwrite)}`);
  const helperDiff = appliedSetDiff(hj?.applied, EXPECTED_APPLIED.helper);
  record('H6', hj !== null && helperDiff.missing.length === 0 && helperDiff.extra.length === 0,
    hj === null ? 'the helper --write printed no JSON'
      : helperDiff.missing.length + helperDiff.extra.length === 0 ? `${hj.applied.length} applied = the pinned ${EXPECTED_APPLIED.helper.length}`
        : `missing: ${helperDiff.missing.join('; ') || 'none'}\nextra: ${helperDiff.extra.join('; ') || 'none'}`);
  const leftByHand = Boolean(hj?.write) && (hj.write.manual.length > 0 || hj.write.range?.status === 'manual');
  record('H2', hj !== null && (hwrite.status !== 0) === leftByHand,
    `exit ${hwrite.status}; ${hj?.write?.manual?.length ?? '?'} change(s) and the range (${hj?.write?.range?.status ?? 'none'}) left by hand`);

  // The author applies what was left, as listed: the template wiring's written
  // sources are exactly those edits, and the helper's own range moves to '^19'.
  cpSync(join(app, 'src'), join(helper, 'src'), { recursive: true });
  const stackFile = join(helper, 'crm-stack.ts');
  writeFileSync(stackFile, readFileSync(stackFile, 'utf8').replace(/protocol:\s*'\^18'/, "protocol: '^19'"));
  const hrerun = sh('helper-meta-rerun', hos, ['migrate', 'meta', '--from', '18', '--json'], { cwd: helper });
  const hrj = parseJson(hrerun.stdout);
  record('H3', hrerun.status === 0 && hrj?.applied?.length === 0,
    `exit ${hrerun.status}; applied ${hrj?.applied?.length ?? '(no JSON)'}: ${JSON.stringify(hrj?.applied?.map((a) => a.path) ?? []).slice(0, 800)}`);
  const hvalidate = sh('helper-validate', hos, ['validate'], { cwd: helper });
  record('H4', hvalidate.status === 0, tail(hvalidate));
  const hbuilt = buildUnderDriftRule('helper', helper, hos, hj?.applied ?? []);
  record('H5', hbuilt.ok, hbuilt.detail);
}

// ── Self-test ──────────────────────────────────────────────────────────────

let selfTestReachedVerdict = false;

/** Battery → minimum case count. Names are pinned, never one total. */
const SELF_TEST_BATTERIES = Object.freeze({
  'tarball-version': 3,
  'pin-bump': 2,
  'workspace-overrides': 1,
  'lockfile-resolution': 4,
  'declared-protocol': 3,
  'drift-explanation': 4,
  'helper-write': 5,
  'rows-envelope': 3,
  'verdict': 8,
  'roster': 2,
  'applied-set': 4,
  'seeded-values': 2,
  'provenance-hash': 2,
});
const SELF_TEST_BATTERY_FLOOR = 13;

function selfTest() {
  let failed = 0;
  const seen = new Map();
  const check = (battery, label, ok) => {
    seen.set(battery, (seen.get(battery) ?? 0) + 1);
    if (ok) console.log(`  ✓ [${battery}] ${label}`);
    else { console.error(`  ✗ [${battery}] ${label}`); failed += 1; }
  };

  check('tarball-version', 'a release tarball', tarballVersion('file:/t/objectstack-cli-19.0.0.tgz') === '19.0.0');
  check('tarball-version', 'a prerelease tarball', tarballVersion('file:/t/objectstack-cli-19.0.0-next.3.tgz') === '19.0.0-next.3');
  check('tarball-version', 'a spec that is no tarball', tarballVersion('^19.0.0') === null);

  const overrides = { '@objectstack/spec': 'file:/t/objectstack-spec-19.0.0-next.3.tgz', '@objectstack/cli': 'file:/t/objectstack-cli-19.0.0-next.3.tgz' };
  const bumped = bumpPins({ dependencies: { '@objectstack/spec': '18.6.0', zod: '^4' }, devDependencies: { '@objectstack/cli': '18.6.0' } }, overrides);
  check('pin-bump', 'every @objectstack/* pin moves to its tarball version, others stay',
    bumped.missing.length === 0 && bumped.pkg.dependencies['@objectstack/spec'] === '19.0.0-next.3'
      && bumped.pkg.devDependencies['@objectstack/cli'] === '19.0.0-next.3' && bumped.pkg.dependencies.zod === '^4');
  const unpacked = bumpPins({ dependencies: { '@objectstack/runtime': '18.6.0' } }, overrides);
  check('pin-bump', 'a pin with no tarball is named, not left on 18', unpacked.missing.join() === '@objectstack/runtime');

  const ws = appendOverrides('packages: []\n\nallowBuilds:\n  esbuild: true\n', overrides);
  check('workspace-overrides', 'the template keys stay and every tarball is pinned',
    ws.includes('allowBuilds:') && ws.includes("  '@objectstack/spec': 'file:/t/objectstack-spec-19.0.0-next.3.tgz'") && ws.includes('overrides:'));

  const lock = [
    "  '@objectstack/spec@file:../t/objectstack-spec-19.0.0-next.3.tgz':",
    '  /@objectstack/cli@18.6.0:',
    "  '@objectstack/cli@18.6.0':",
  ].join('\n');
  const lr = lockfileResolution(lock, ['@objectstack/spec', '@objectstack/cli', '@objectstack/verify'], ['@objectstack/spec', '@objectstack/cli', '@objectstack/verify']);
  check('lockfile-resolution', 'a tarball resolution counts as pinned', !lr.unpinned.includes('@objectstack/spec'));
  check('lockfile-resolution', 'a registry resolution is a leak', lr.leaked.includes('@objectstack/cli@18.6.0'));
  check('lockfile-resolution', 'a name resolved from neither is unpinned', lr.unpinned.includes('@objectstack/verify') && lr.unpinned.includes('@objectstack/cli'));
  const undeclaredLeak = lockfileResolution("  '@objectstack/core@19.0.0':\n", ['@objectstack/core', '@objectstack/spec'], []);
  check('lockfile-resolution', 'an override name the project never declares still reds when it leaked to the registry (the whole overrides.json is scanned)',
    undeclaredLeak.leaked.includes('@objectstack/core@19.0.0') && undeclaredLeak.scanned === 2);

  check('declared-protocol', "reads '^19'", declaredProtocol("manifest: {\n  engines: { protocol: '^19' },\n}") === '^19');
  check('declared-protocol', 'reads a range among other engine keys', declaredProtocol('engines: { node: ">=22", protocol: "^18 || ^19" }') === '^18 || ^19');
  check('declared-protocol', 'no range declared reads null', declaredProtocol('manifest: { id: "x" }') === null);

  const vaf = [{ conversionId: VIEW_ALL_FIELDS, path: 'permissions[0].objects.crm18_contact.viewAllFields' }];
  const driftOut = "\x1b[31m  ✗ Access matrix drift (1 changes)\x1b[0m\n  • 'crm18_auditor' gains View All Fields on 'crm18_contact'\n";
  check('drift-explanation', 'no drift reported', explainDrift('✓ Build complete', vaf).drift === false);
  check('drift-explanation', 'drift on the migration\'s own viewAllFields edit is explained', explainDrift(driftOut, vaf).unexplained.length === 0);
  check('drift-explanation', 'a gain on an object the migration did not touch is unexplained',
    explainDrift("Access matrix drift (1 changes)\n  • 'crm18_auditor' gains View All Fields on 'crm18_account'\n", vaf).unexplained.length === 1);
  check('drift-explanation', 'any other kind of drift line is unexplained',
    explainDrift("Access matrix drift (1 changes)\n  • 'crm18_member' gains Delete on 'crm18_contact'\n", vaf).unexplained.length === 1);

  const helperJson = (manual, range, applied = manual.length) => ({
    applied: Array.from({ length: applied }, (_, i) => ({ path: `p${i}` })),
    write: { status: 'written', written: [], manual, unexplained: [], ...(range ? { range } : {}) },
  });
  const named = { path: 'views[0].list.bulkActions', conversionId: 'c', kind: 'helper', reason: '`views` is composed by `composeStacks(…)` from all of its inputs' };
  check('helper-write', 'every site named with its builder is honest', judgeHelperWrite(helperJson([named], { status: 'manual', kind: 'helper', reason: 'built by `createCrmStack(…)`' })).length === 0);
  check('helper-write', 'a site left without naming a builder is a problem', judgeHelperWrite(helperJson([{ ...named, kind: 'computed', reason: 'computed' }])).length === 1);
  check('helper-write', 'an applied change neither written nor listed is a problem', judgeHelperWrite(helperJson([named], undefined, 2)).length === 1);
  check('helper-write', 'a range left without its builder is a problem', judgeHelperWrite(helperJson([named], { status: 'manual', kind: 'spread', reason: 'a spread' })).length === 1);
  check('helper-write', 'no write report at all is a problem', judgeHelperWrite({ applied: [] }).length === 1);

  check('rows-envelope', 'a bare array', rowsOf([{ id: 1 }]).length === 1);
  check('rows-envelope', 'a records envelope', rowsOf({ records: [{ id: 1 }, { id: 2 }] }).length === 2);
  check('rows-envelope', 'an error body reads as no rows', rowsOf({ error: { code: 'X' } }).length === 0);

  const roster = [{ id: 'A', title: 'a' }, { id: 'B', title: 'b', waitsOn: 1 }];
  const open = { 1: 'open' };
  const allPass = verdict(roster, { A: { status: 'pass' }, B: { status: 'pass' } }, open);
  check('verdict', 'a waiting assertion that passes is a STALE entry: landed, and the verdict is RED until its waitsOn is dropped',
    !allPass.green && allPass.landed.length === 1 && renderSummary(allPass).includes('STALE'));
  const noWaits = verdict([{ id: 'A', title: 'a' }], { A: { status: 'pass' } }, {});
  check('verdict', 'with no waitsOn left and every assertion passing, the verdict is green', noWaits.green);
  const waitingRed = verdict(roster, { A: { status: 'pass' }, B: { status: 'fail' } }, open);
  check('verdict', 'a waiting red on an open card is red, named as waiting, not unexpected', !waitingRed.green && waitingRed.waiting.length === 1 && waitingRed.unexpected.length === 0);
  const closedCard = verdict(roster, { A: { status: 'pass' }, B: { status: 'fail' } }, { 1: 'closed' });
  check('verdict', 'a waiting red whose card reads closed is UNEXPECTED', closedCard.waiting.length === 0 && closedCard.unexpected.map((r) => r.id).join() === 'B');
  const unknownCard = verdict(roster, { A: { status: 'pass' }, B: { status: 'fail' } }, {});
  check('verdict', 'a waiting red whose card state could not be read is UNEXPECTED', unknownCard.waiting.length === 0 && unknownCard.unexpected.length === 1);
  const otherFailure = verdict(roster, { A: { status: 'pass' }, B: { status: 'fail', unexpected: true } }, open);
  check('verdict', 'a red its own step flags as not the card\'s failure is UNEXPECTED even on an open card',
    otherFailure.waiting.length === 0 && otherFailure.unexpected.length === 1 && renderSummary(otherFailure).includes('not the failure #1 describes'));
  const unexpectedRed = verdict(roster, { A: { status: 'fail' }, B: { status: 'fail' } }, open);
  check('verdict', 'a red with no card is unexpected', !unexpectedRed.green && unexpectedRed.unexpected.map((r) => r.id).join() === 'A');
  const unreached = verdict(roster, { B: { status: 'fail' } }, open);
  check('verdict', 'an assertion never reached is not-run, and red', !unreached.green && unreached.rows[0].status === 'not-run'
    && renderSummary(unreached).includes('NOT RUN'));

  const pinned = [['c1', 'p1'], ['c1', 'p1'], ['c2', 'p2']];
  const same = appliedSetDiff([{ conversionId: 'c2', path: 'p2' }, { conversionId: 'c1', path: 'p1' }, { conversionId: 'c1', path: 'p1' }], pinned);
  check('applied-set', 'the pinned multiset, in any order, has nothing missing or extra', same.missing.length === 0 && same.extra.length === 0);
  const dropped = appliedSetDiff([{ conversionId: 'c1', path: 'p1' }, { conversionId: 'c2', path: 'p2' }], pinned);
  check('applied-set', 'a conversion that fires one time fewer is missing', dropped.missing.join() === 'c1 p1' && dropped.extra.length === 0);
  const added = appliedSetDiff([...pinned.map(([c, p]) => ({ conversionId: c, path: p })), { conversionId: 'c3', path: 'p3' }], pinned);
  check('applied-set', 'a change the pin does not name is extra', added.extra.join() === 'c3 p3' && added.missing.length === 0);
  check('applied-set', 'the template and helper pins are 12 and 15 entries',
    EXPECTED_APPLIED.template.length === 12 && EXPECTED_APPLIED.helper.length === 15);

  check('seeded-values', 'equal values, a reference read back as { id }, and a number read back as a string all match',
    valueMismatches({ name: 'Ada', account: { id: 'a1' }, salary: '150000' }, { name: 'Ada', account: 'a1', salary: 150000 }).length === 0);
  check('seeded-values', 'a changed value and a dropped value are both named',
    valueMismatches({ name: 'Ada', salary: 1 }, { name: 'Ada', salary: 150000, email: 'a@x' }).length === 2);

  const prov = { sha256: { 'a.sql': createHash('sha256').update('abc').digest('hex') } };
  check('provenance-hash', 'a file hashing to its recorded sha256 matches', provenanceMismatches(prov, { 'a.sql': 'abc' }).length === 0);
  check('provenance-hash', 'an edited file, and a file provenance records nothing for, are both named',
    provenanceMismatches(prov, { 'a.sql': 'abd', 'b.json': '{}' }).length === 2);

  const ids = ASSERTIONS.map((a) => a.id);
  check('roster', 'assertion ids are unique', new Set(ids).size === ids.length);
  check('roster', 'every waitsOn names a card number', ASSERTIONS.every((a) => a.waitsOn === undefined || Number.isInteger(a.waitsOn)));

  // The floor: the batteries that registered EQUAL the ones declared.
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = (msg) => { console.error(`✗ self-test floor: ${msg}`); failed += 1; };
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const [name, count] of seen) if (!declared.includes(name)) floor(`battery "${name}" registered ${count} case(s) but is not declared`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) floor(`battery "${name}" registered ${count} case(s), below its pinned ${SELF_TEST_BATTERIES[name]}`);
  }

  if (failed > 0) {
    console.error(`\n✗ upgrade-source run.mjs self-test: ${failed} failure(s).`);
    process.exit(1);
  }
  console.log(`\n✓ upgrade-source run.mjs self-test: ${[...seen.values()].reduce((a, b) => a + b, 0)} cases in ${seen.size} batteries pass.`);
  selfTestReachedVerdict = true;
}

// ── Entry ──────────────────────────────────────────────────────────────────

/**
 * Each declared `waitsOn` card's state, read from the GitHub REST API (with
 * GITHUB_TOKEN when the environment has one). Anything but a clean `open` or
 * `closed` reads `unknown`, which the verdict counts as UNEXPECTED: an expected
 * red is excused only by a card read as open in this run.
 */
async function readCardStates(assertions) {
  const cards = [...new Set(assertions.map((a) => a.waitsOn).filter(Boolean))];
  const out = {};
  for (const n of cards) {
    try {
      const res = await fetch(`https://api.github.com/repos/objectstack-ai/objectstack/issues/${n}`, {
        headers: { Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
      });
      const body = res.ok ? await res.json() : null;
      out[n] = body?.state === 'open' || body?.state === 'closed' ? body.state : 'unknown';
    } catch {
      out[n] = 'unknown';
    }
    console.log(`card #${n}: ${out[n]}`);
  }
  return out;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    if (!selfTestReachedVerdict) {
      console.error('\n✗ upgrade-source run.mjs self-test: selfTest() returned without reaching its verdict; refusing to exit 0.');
      process.exit(1);
    }
    return;
  }
  const tarballs = arg('--tarballs');
  const work = arg('--work');
  if (!tarballs || !work) {
    console.error('usage: node packages/qa/upgrade-source/run.mjs --tarballs <dir> --work <dir> | --self-test');
    process.exit(2);
  }
  try {
    await walk({ tarballs: resolve(tarballs), work: resolve(work) });
  } catch (e) {
    console.error(`\nthe walk stopped: ${e?.stack ?? e}`);
  }
  const v = verdict(ASSERTIONS, results, await readCardStates(ASSERTIONS));
  const summary = renderSummary(v);
  console.log(`\n${summary}`);
  writeFileSync(join(resolve(work), 'results.json'), `${JSON.stringify(v.rows, null, 2)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  process.exit(v.green ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
