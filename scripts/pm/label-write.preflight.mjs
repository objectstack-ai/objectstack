// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * label-write.preflight — `--preflight FILE`: a round's planned writes, judged by the acts' own refusals, none
 * sent. A sibling module of `label-write.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over 1,000
 * lines goes to a sibling module), which imports and re-exports every name here and owns the flag; its
 * `PREFLIGHT_BATTERY` pins this file. No entrypoint: nothing runs on import.
 *
 * ⛔ This file never imports `label-write.mjs`, which imports it (and sits in the label-write ↔ dispatch module
 * cycle): the label-write run, its option parser, its proxy re-arm, its usage text, the token and its exits
 * are handed in once (`preflightFor`).
 *
 * A round's refusals used to surface one at a time, as each write was made, and a filtered output could hide them.
 * FILE holds the round's planned label-write, post-stamped and issue-create command lines, one per line (`node` and the script path
 * optional, `#` lines and blanks skipped, words split on whitespace with no quoting). Each label-write row runs
 * label-write's own `runLabelWrite` / `runRelease` under `--dry-run` with a sender that throws, so every step-② refusal — the
 * kind rule, two states, `pm:queue` on an assigned card, a hand-set grade without `Ruling-ref: priority:pN` — and a
 * folded comment's `judgeBody` speak exactly as the act would; each post-stamped row's `--file` body goes through
 * post-stamped's `judgeBody` (the stamp tokens, the signature, the keyed lines, a round record's `Writes:` line); each
 * issue-create row runs issue-create's own `--dry-run` in a child process (its plan refusals, no request; a module
 * import would close a cycle, as that file imports `label-write.mjs`) — so the filing gate's fields, the `If-never-done:` line
 * included once that gate is on `main`, speak without a line here. Every refusal is printed at once. It reads each card (one GET, plus the events read a grade change costs) and ⛔ writes
 * nothing. Exit 0 every row would go out; 2 one or more refused; 3 none refused but a row was not judged (a
 * close-cards row — its own `--dry-run` reads the board — or a card read the platform did not answer).
 * NOT judged here: post-stamped's act-time checks (a body refresh's unread comments, the round record's line against
 * the ledger).
 */

import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveRoute } from './fleet-write/dispatch.mjs';
import { judgeBody, parseOptions as parseStampedOptions } from './post-stamped.mjs';
import { ledgerDelegated } from './round-open.write-ledger.mjs';

// ---------------------------------------------------------------------------
// `--preflight FILE` — a round's planned writes, judged by the acts' own refusals, none sent (header)
// ---------------------------------------------------------------------------

/** The tools whose planned rows a preflight judges; any other row is NOT judged and says which dry run is its own. */
export const PREFLIGHT_TOOLS = Object.freeze(['label-write', 'post-stamped', 'issue-create']);
/** issue-create is judged by its own `--dry-run` in a child process: importing it here would close a module cycle (it imports `label-write.mjs`). */
const ISSUE_CREATE_PATH = fileURLToPath(new URL('./issue-create.mjs', import.meta.url));
export const PREFLIGHT_UNREAD = 'unread';

/** One plan line: `[node] [path/]TOOL[.mjs] ARG…`, split on whitespace (no quoting), or null for a blank or `#` line. Pure. */
export function parsePreflightLine(line) {
  const text = String(line ?? '').trim();
  if (!text || text.startsWith('#')) return null;
  let words = text.split(/\s+/u);
  if (words[0] === 'node') words = words.slice(1);
  return { tool: String(words[0] ?? '').replace(/^.*\//u, '').replace(/\.mjs$/u, ''), argv: words.slice(1), text };
}

const PREFLIGHT_REFUSAL = /REFUSED|PREREQUISITE NOT MET|COULD NOT READ|✗/u;
/** What a row printed from its first refusal line on, the stamp prefix and the closing NOTHING WAS WRITTEN line dropped. */
const preflightLines = (out) => {
  const flat = out.flatMap((l) => String(l).split('\n')).map((l) => l.replace(/^\[[^\]]*\]\s*/u, ''));
  const at = flat.findIndex((l) => PREFLIGHT_REFUSAL.test(l));
  return (at < 0 ? flat.slice(-2) : flat.slice(at)).filter((l) => l.trim() !== '' && !/^⛔ NOTHING WAS WRITTEN\.?$/u.test(l.trim()));
};

/**
 * The preflight's door-bound half, built ONCE by `label-write.mjs` with what it owns: `parseOptions`,
 * `runLabelWrite`, `runRelease`, `rearmThroughProxy`, `USAGE`, `TOKEN` and its exits. Returns
 * `{ preflightRow, runPreflight, preflightMain }`; that file exports the first two and calls the third.
 */
export function preflightFor({ parseOptions, runLabelWrite, runRelease, rearmThroughProxy, USAGE, TOKEN, EXIT_OK, EXIT_USAGE, EXIT_PREREQUISITE, EXIT_HANDOFF_OWED }) {
  /**
   * Judge ONE planned row and send nothing. A label-write row runs `runLabelWrite` / `runRelease` itself under
   * `--dry-run` — every step-② refusal (the kind rule, two states, the parked holder, the hand-set grade) and a folded
   * comment's `judgeBody` — with a `send` that throws; a post-stamped row's body goes through `judgeBody` (stamp tokens,
   * signature, keyed lines, the round record's `Writes:` line). Answers `{ verdict: pass | refused | unread, exit, lines }`.
   */
  async function preflightRow(row, deps = {}) {
    const now = deps.now ?? (() => new Date());
    const readText = deps.readText ?? ((p) => readFileSync(p, 'utf8'));
    const refused = (exit, lines) => ({ verdict: 'refused', exit, lines });
    try {
      if (row.tool === 'label-write') {
        if (row.argv.some((a) => a === '--preflight' || a.startsWith('--preflight='))) return refused(EXIT_USAGE, ['a plan row cannot itself be a --preflight']);
        const parsed = parseOptions(row.argv.includes('--dry-run') ? row.argv : [...row.argv, '--dry-run']);
        if (!parsed.ok) return refused(EXIT_USAGE, [`label-write: ${parsed.error}`]);
        const out = [];
        const send = async () => {
          throw new Error('a preflight sends nothing');
        };
        const run = parsed.options.release ? runRelease : runLabelWrite;
        const res = await run({ ...parsed.options, dryRun: true }, { call: deps.call, route: deps.route, send, log: (l) => out.push(l), readText, now });
        if (res.exit === EXIT_OK || res.exit === EXIT_HANDOFF_OWED) return { verdict: 'pass', exit: res.exit, lines: [] };
        return { verdict: res.exit === EXIT_PREREQUISITE ? PREFLIGHT_UNREAD : 'refused', exit: res.exit, lines: preflightLines(out) };
      }
      if (row.tool === 'post-stamped') {
        const parsed = parseStampedOptions(row.argv);
        if (!parsed.ok) return refused(EXIT_USAGE, [`post-stamped: ${parsed.error}`]);
        if (!parsed.options.file) return refused(EXIT_USAGE, ['post-stamped: a preflight row names its body with --file=PATH (stdin is not read here)']);
        let text;
        try {
          text = readText(parsed.options.file);
        } catch (e) {
          return refused(EXIT_USAGE, [`post-stamped: cannot read --file ${parsed.options.file}: ${e?.message ?? e}`]);
        }
        const judged = judgeBody(text, { mode: parsed.options.mode, tierEvidence: parsed.options.tierEvidence, onNotice: () => {} }, now().getTime(), 'post-stamped');
        return judged.ok ? { verdict: 'pass', exit: EXIT_OK, lines: [] } : refused(EXIT_USAGE, String(judged.text).split('\n'));
      }
      if (row.tool === 'issue-create') {
        if (row.argv.some((a) => a === '--self-test')) return refused(EXIT_USAGE, ['a plan row cannot be a --self-test']);
        // Its own plan refusals on its own dry run (no request leaves); the child books nothing in the round's ledger.
        const argv = row.argv.includes('--dry-run') ? row.argv : [...row.argv, '--dry-run'];
        const child = (deps.spawn ?? spawnSync)(process.execPath, [ISSUE_CREATE_PATH, ...argv], { encoding: 'utf8', env: { ...process.env, PM_WRITE_LEDGER: '' } });
        if (child.status === EXIT_OK) return { verdict: 'pass', exit: EXIT_OK, lines: [] };
        const lines = String(child.stderr ?? '').split('\n').filter((l) => l.trim() !== '' && !/^\s*Nothing was sent\.?$/u.test(l));
        return { verdict: child.status === EXIT_PREREQUISITE ? PREFLIGHT_UNREAD : 'refused', exit: child.status, lines: lines.length ? lines : [`issue-create --dry-run exited ${child.status ?? child.signal}`] };
      }
    } catch (e) {
      return refused(EXIT_USAGE, [`the preflight of this row stopped: ${e?.message ?? e}`]);
    }
    return { verdict: PREFLIGHT_UNREAD, exit: EXIT_PREREQUISITE, lines: [`\`${row.tool}\` rows are not judged here (${PREFLIGHT_TOOLS.join(', ')} only): a close plan has its own \`close-cards.mjs --dry-run\`, which reads the board`] };
  }

  /** Every row of a plan, judged in order, and the report: exit 2 when any row is refused, 3 when none is and some row went unread, else 0. */
  async function runPreflight(text, deps = {}) {
    const rows = String(text ?? '').split(/\r?\n/u).map(parsePreflightLine).filter(Boolean);
    const judged = [];
    for (const row of rows) judged.push({ ...row, ...(await preflightRow(row, deps)) });
    const n = (v) => judged.filter((r) => r.verdict === v).length;
    const exit = n('refused') > 0 ? EXIT_USAGE : n(PREFLIGHT_UNREAD) > 0 ? EXIT_PREREQUISITE : EXIT_OK;
    const mark = { pass: '✓', refused: '✗', [PREFLIGHT_UNREAD]: '?' };
    const lines = [`label-write --preflight: ${rows.length} planned write(s) — judged by each act's own refusals, ⛔ nothing sent.`];
    judged.forEach((r, i) => {
      lines.push(`  ${mark[r.verdict]} ${i + 1}. ${r.text}${r.verdict === 'pass' ? '' : `  — ${r.verdict === 'refused' ? 'REFUSED' : 'NOT JUDGED'} (exit ${r.exit})`}`);
      for (const l of r.lines) if (l.trim() !== '') lines.push(`        ${l}`);
    });
    lines.push(
      rows.length === 0
        ? 'PREFLIGHT: the plan names no write.'
        : `PREFLIGHT: ${n('refused')} refused · ${n(PREFLIGHT_UNREAD)} not judged · ${n('pass')} pass, of ${rows.length}. ${exit === EXIT_OK ? 'Every row would go out as planned.' : 'Every row that would not is listed above, all at once: fix them and run again.'}`,
    );
    return { exit, rows: judged, lines };
  }

  /** The CLI half of `--preflight FILE`: usage, the token and the route, then `runPreflight`. */
  async function preflightMain(argv, at) {
    const flag = argv[at];
    const file = flag.includes('=') ? flag.slice(flag.indexOf('=') + 1) : argv[at + 1];
    const extra = argv.filter((_, i) => i !== at && (flag.includes("=") || i !== at + 1));
    if (!file || extra.length > 0) {
      console.error(`label-write: --preflight takes ONE plan file and nothing beside it${extra.length ? `; got ${extra.map((a) => `\`${a}\``).join(' ')}` : ''}\n`);
      console.error(USAGE);
      return EXIT_USAGE;
    }
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (e) {
      console.error(`label-write: --preflight could not read the plan (${e?.message ?? e}).`);
      return EXIT_USAGE;
    }
    if (!TOKEN) {
      console.error('label-write: PREREQUISITE NOT MET — no GITHUB_TOKEN / GH_TOKEN in the environment; a preflight reads each card.\n  ⛔ NOT MEASURED: nothing was read and nothing was written.');
      return EXIT_PREREQUISITE;
    }
    const relayed = rearmThroughProxy(argv);
    if (relayed !== null) return ledgerDelegated(relayed);
    const report = await runPreflight(text, { route: await resolveRoute(process.env) });
    for (const l of report.lines) console.log(l);
    return report.exit;
  }

  return { preflightRow, runPreflight, preflightMain };
}
