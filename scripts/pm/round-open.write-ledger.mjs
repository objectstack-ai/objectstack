// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * round-open.write-ledger — the round's write ledger: one JSON line per write-tool invocation, through ONE
 * writer (`withWriteLedger`), and the round record's `Writes:` line read off it (`--writes`). A sibling module of
 * `round-open.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over 1,000 lines goes to a sibling module),
 * which imports and re-exports every name here and owns the `--writes` flag; its self-test battery pins this file.
 * `label-write`, `close-cards`, `post-stamped` and `issue-create` import the writer through `round-open.mjs`.
 * No entrypoint: nothing runs on import. ⛔ This file never imports `round-open.mjs`, which imports it: the
 * `--writes` reader is handed that file's exits once (`writesReader`).
 *
 * A refused write used to be visible only in the raw output of the tool that refused it, and a round's own output
 * filter could hide that line, so a card the seat believed written was not. `label-write`, `close-cards`,
 * `post-stamped` and `issue-create` each wrap their `main` in `withWriteLedger`: with `PM_WRITE_LEDGER` naming a file,
 * every invocation appends ONE line — `{ at, tool, target, exit, class, dry_run, prescription }`, the prescription
 * being the first refusal line the tool printed. With the variable unset nothing changes and nothing is written.
 * `--self-test` and `--help` never append. A run that re-executes itself through the proxy (`ledgerDelegated`) leaves
 * the line to the child, which holds the real output. The seat names a fresh file per round; `--writes` reads it.
 *
 * The triage round record carries the reader's line (`Writes: N · refused: M (TARGET CLASS: REASON, …)`):
 * `post-stamped` refuses a round record without it (`roundRecordWritesRefusal`), and, with the ledger variable set,
 * one whose line is not the ledger's own reading (`roundRecordLedgerRefusal`) — so the line is pasted, never typed.
 */

import { appendFileSync, readFileSync } from 'node:fs';

import { DEFAULT_SWEEP_REPO, readSignatureLine, stripSignatureLine } from './check-half-states.mjs';

export const WRITE_LEDGER_ENV = 'PM_WRITE_LEDGER';
export const WRITES_KEY = 'Writes:';
/** A refused row's reason is clipped to this many characters in the `Writes:` line. */
export const WRITES_REASON_CHARS = 100;
/** The line the reader prints. The parenthesis is present exactly when M > 0. Stateless (no `g`). */
export const WRITES_LINE = /^(?:[-*] )?Writes: (\d+) · refused: (\d+)(?: \((.+)\))?$/u;
/** A line that WRITES the key, however decorated (bullet, bold, backticks), so an unreadable one is told apart from none. */
const WRITES_KEY_LINE = /^[ \t]*(?:[-*+][ \t]+)?[`*_]*writes[`*_ \t]*:/iu;
/** The first line of a triage round record after its signature, as the triage seat writes it (`## R1685 round record`). */
export const ROUND_RECORD_HEADING = /^ {0,3}#{1,6}[ \t]+R\d+[ \t]+round record\b/iu;
const REFUSAL_LINE = /REFUSED|PREREQUISITE NOT MET|COULD NOT READ|UNCONFIRMED|NOT STORED|TOO LARGE|MISMATCH|FAILED|\bnot an argument\b|\bunrecognised\b/u;

/** The first line of what a tool printed that reads as its refusal or prescription, stamp and step mark stripped; null when none. */
export function prescriptionLine(lines = []) {
  const texts = lines.flatMap((l) => String(typeof l === 'string' ? l : l?.text ?? '').split('\n')).map((s) => s.trim()).filter(Boolean);
  const errs = lines.filter((l) => typeof l === 'object' && l?.stream === 'err').flatMap((l) => String(l.text).split('\n')).map((s) => s.trim()).filter(Boolean);
  const hit = texts.find((s) => REFUSAL_LINE.test(s)) ?? errs[0] ?? texts.at(-1) ?? null;
  return hit === null ? null : hit.replace(/^\[[^\]]*\]\s*/u, '').replace(/^[①②③④⑤]\s*/u, '').replace(/\s+/gu, ' ');
}

/** One ledger line's object. `exits` maps the tool's exit codes to class names; 0 is `ok`, an unnamed one `exit-N`. Pure. */
export function ledgerEntry({ tool, target, exit, exits = {}, dryRun = false, lines = [], at = new Date(), crash = null }) {
  const cls = crash !== null ? 'crashed' : exit === 0 ? 'ok' : exits[exit] ?? `exit-${exit}`;
  return { at: at.toISOString(), tool, target: target ?? null, exit: crash !== null ? null : exit, class: cls, dry_run: Boolean(dryRun), prescription: crash !== null ? String(crash).split('\n')[0] : exit === 0 ? null : prescriptionLine(lines) };
}

let ledgerHandedOff = false;
/** Called where a tool re-executes itself (the proxy re-arm): the child appends the line, this process does not. Returns `code`. */
export function ledgerDelegated(code) {
  ledgerHandedOff = true;
  return code;
}

/**
 * Run a write tool's `main` under the ledger. `target` may be a function (read after the run). Returns `run()`'s exit,
 * unchanged. ⛔ The ledger never changes a tool's answer: a line that cannot be appended is said on stderr, naming the
 * variable (never its value), and the exit stands. A run that throws is appended as `crashed` and the error rethrown.
 */
export async function withWriteLedger({ tool, argv = [], target = null, dryRun = false, exits = {} }, run, deps = {}) {
  const env = deps.env ?? process.env;
  const path = env[WRITE_LEDGER_ENV];
  if (!path || argv.some((a) => a === '--self-test' || a === '--help' || a === '-h')) return run();
  const append = deps.append ?? appendFileSync;
  const lines = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  const tee = (stream, fn) => (...a) => {
    lines.push({ stream, text: a.map(String).join(' ') });
    fn.apply(console, a);
  };
  console.log = tee('out', orig.log);
  console.error = tee('err', orig.error);
  console.warn = tee('err', orig.warn);
  ledgerHandedOff = false;
  let exit = null;
  let crash = null;
  try {
    exit = await run();
  } catch (e) {
    crash = e?.message ?? String(e);
    throw e;
  } finally {
    Object.assign(console, orig);
    if (!ledgerHandedOff) {
      let named = null;
      try {
        named = typeof target === 'function' ? target() : target;
      } catch {
        named = null;
      }
      const entry = ledgerEntry({ tool, target: named, exit, exits, dryRun, lines, at: (deps.now ?? (() => new Date()))(), crash });
      try {
        append(path, `${JSON.stringify(entry)}\n`, 'utf8');
      } catch (e) {
        orig.error(`${tool}: ⚠️ the write ledger was NOT appended (${WRITE_LEDGER_ENV}: ${e?.code ?? e?.message ?? e}) — this invocation is missing from the round's \`${WRITES_KEY}\` line; the exit below stands.`);
      }
    }
  }
  return exit;
}

/** The ledger's rows, from its text. A line that does not parse is kept as a refused row, so it cannot vanish. Pure. */
export function readWriteLedger(text) {
  return String(text ?? '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => {
      try {
        const row = JSON.parse(s);
        if (row && typeof row === 'object' && typeof row.tool === 'string') return row;
      } catch {
        /* fall through */
      }
      return { tool: 'ledger', target: `line ${i + 1}`, exit: null, class: 'unreadable', dry_run: false, prescription: 'a ledger line that is not one JSON row' };
    });
}

const shortTarget = (t) => String(t ?? '(no target)').replace(new RegExp(`^${DEFAULT_SWEEP_REPO.replace(/[./]/gu, '\\$&')}(?=#)`, 'u'), '');
/**
 * Text as it may stand in a seat record a writer posts: no stamp (post-stamped would read it as typed), no brace token,
 * no less-than, one line, clipped to `max`. Shared with close-cards' pending list. Pure.
 */
export const safeRecordText = (s, max = WRITES_REASON_CHARS) => {
  const flat = String(s ?? 'no line printed').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z?/gu, 'TIME').replace(/[{}]/gu, '').replace(/</gu, '‹').replace(/>/gu, '›').replace(/\s+/gu, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const safeReason = (s) => safeRecordText(s);

/** The round record's line: writes (dry runs excluded), then every write that did not exit 0, each with its class and reason. Pure. */
export function writesLine(rows = []) {
  const writes = rows.filter((r) => !r.dry_run);
  const refused = writes.filter((r) => r.exit !== 0);
  const items = refused.map((r) => `${shortTarget(r.target)} ${r.class}: ${safeReason(r.prescription)}`);
  return `${WRITES_KEY} ${writes.length} · refused: ${refused.length}${items.length ? ` (${items.join(', ')})` : ''}`;
}

/** The `Writes:` line a body carries: `absent`, `read` ({ line, writes, refused }), or `unreadable` (the key written, the grammar not). Pure. */
export function parseWritesLine(body) {
  const lines = String(body ?? '').split(/\r?\n/u);
  for (const raw of lines) {
    const line = raw.replace(/\s+$/u, '');
    const m = WRITES_LINE.exec(line);
    if (!m) continue;
    const writes = Number(m[1]);
    const refused = Number(m[2]);
    if (refused > writes || (refused > 0) !== (m[3] !== undefined)) return { state: 'unreadable', line };
    return { state: 'read', line: line.replace(/^[-*] /u, ''), writes, refused };
  }
  const keyed = lines.find((l) => WRITES_KEY_LINE.test(l));
  return keyed === undefined ? { state: 'absent' } : { state: 'unreadable', line: keyed.trim() };
}

/** Is this body a triage round record: a triage seat's signature, then a `## R<n> round record` heading? Pure. */
export function isTriageRoundRecord(body) {
  const sig = readSignatureLine(body);
  if (!sig || String(sig.lane).toLowerCase() !== 'triage') return false;
  const first = stripSignatureLine(body).split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
  return ROUND_RECORD_HEADING.test(first);
}

/** Why a triage round record cannot be written for its `Writes:` line (`missing` / `unreadable`), or null. Every other body: null. Pure. */
export function roundRecordWritesRefusal(body) {
  if (!isTriageRoundRecord(body)) return null;
  const w = parseWritesLine(body);
  return w.state === 'read' ? null : { kind: w.state === 'absent' ? 'missing' : 'unreadable', line: w.line ?? null };
}

/**
 * With `PM_WRITE_LEDGER` set, a triage round record whose `Writes:` line is not the ledger's reading right now is
 * refused (`mismatch`); a ledger file not created yet reads as no write this round. Unset, or not a round record: null.
 */
export function roundRecordLedgerRefusal(body, deps = {}) {
  const env = deps.env ?? process.env;
  const path = env[WRITE_LEDGER_ENV];
  if (!path || !isTriageRoundRecord(body)) return null;
  const w = parseWritesLine(body);
  if (w.state !== 'read') return null;
  let text = '';
  try {
    text = (deps.read ?? ((p) => readFileSync(p, 'utf8')))(path);
  } catch (e) {
    if (e?.code !== 'ENOENT') return { kind: 'ledger-unread', got: w.line, want: null, why: e?.code ?? e?.message ?? String(e) };
  }
  const want = writesLine(readWriteLedger(text));
  return want === w.line ? null : { kind: 'mismatch', got: w.line, want };
}

/** The refusal a writer prints for either round-record reading. */
export function roundRecordWritesText(refusal, { tool = 'post-stamped' } = {}) {
  const how = `run \`node scripts/pm/round-open.mjs --writes\` (it reads \`${WRITE_LEDGER_ENV}\`) and paste the line it prints, alone on a line of the record`;
  const head = `${tool}: REFUSED — a triage round record`;
  if (refusal.kind === 'missing') return `${head} with no \`${WRITES_KEY}\` line. Nothing was written.\n  The record says how many writes this round made and which were refused: ${how}.`;
  if (refusal.kind === 'unreadable') return `${head} whose \`${WRITES_KEY}\` line the reader cannot read: \`${refusal.line}\`. Nothing was written.\n  The line is the reader's output, never typed: ${how}.`;
  if (refusal.kind === 'ledger-unread') return `${head}, and the ledger \`${WRITE_LEDGER_ENV}\` names could not be read (${refusal.why}). Nothing was written.\n  Fix the file, or unset the variable for a round that kept no ledger.`;
  return `${head} whose \`${WRITES_KEY}\` line is not the ledger's reading. Nothing was written.\n  record: ${refusal.got}\n  ledger: ${refusal.want}\n  A write landed or was refused after the line was taken: ${how} again.`;
}

/**
 * `--writes [--ledger FILE]`: print the round's line. Exit 0, or 2 on usage (no ledger named). Built once by
 * `round-open.mjs`, handed its own exits, and exported there as `writesMain`.
 */
export function writesReader({ EXIT_CLEAR, EXIT_USAGE, EXIT_PREREQUISITE }) {
  return function writesMain(argv, deps = {}) {
    const env = deps.env ?? process.env;
    let file = null;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--writes') continue;
      if (a === '--ledger' && i + 1 < argv.length) file = argv[++i];
      else if (a.startsWith('--ledger=')) file = a.slice('--ledger='.length);
      else {
        console.error(`round-open: \`${a}\` is not an argument --writes takes (only --ledger FILE)`);
        return EXIT_USAGE;
      }
    }
    file = file || env[WRITE_LEDGER_ENV] || null;
    if (!file) {
      console.error(`round-open: --writes needs a ledger: set ${WRITE_LEDGER_ENV} for the round, or pass --ledger FILE`);
      return EXIT_USAGE;
    }
    let text = '';
    try {
      text = (deps.read ?? ((p) => readFileSync(p, 'utf8')))(file);
    } catch (e) {
      if (e?.code !== 'ENOENT') {
        console.error(`round-open: the ledger could not be read (${e?.code ?? e?.message ?? e})`);
        return EXIT_PREREQUISITE;
      }
      console.error('round-open: the ledger file does not exist yet — no write this round has appended to it.');
    }
    console.log(writesLine(readWriteLedger(text)));
    return EXIT_CLEAR;
  };
}
