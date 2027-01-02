// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import chalk from 'chalk';
import type { ZodError } from 'zod';
import { formatZodIssue, type ConversionNotice } from '@objectstack/spec';
import type { TenancyPosture } from '@objectstack/spec/security';
// #17329 — the published settlement contract's own shape. Read, never restated:
// a second local copy of `{ pending, inFlight, suppressed }` would be free to
// drift the day a suppression reason is added, and the whole point of asking
// through the contract is that the two sides cannot disagree.
import type { SeedSettlementSnapshot } from '@objectstack/spec/contracts';
import type { DevLogin } from '@objectstack/spec/system';
import { explainRule } from '@objectstack/lint/rule-explanations';
// #22255 — the deployment's scheduled-work sentence, read as an IDENTITY: the
// Flows section tells the policy class apart by equality with it, never by its
// words. See `isDeploymentPolicyClass`.
import { SCHEDULED_WORK_DISABLED_REASON } from '@objectstack/types';
import { writeStdoutDirect } from './json-stdout.js';
import { authoringRuleUnionStack } from './stack-collections.js';
import { stripAnsi } from './boot-log-capture.js';

// ─── Constants ──────────────────────────────────────────────────────
export const CLI_NAME = 'objectstack';
export const CLI_ALIAS = 'os';

// ─── Machine-readable output ────────────────────────────────────────

/**
 * The only two exit codes this CLI has: `0` success, `1` failure.
 *
 * Deliberately a narrow union rather than `number`, and that narrowness is the
 * whole point. The value it types sits in the SECOND POSITIONAL slot of
 * {@link emitJson} / {@link emitText} — immediately after a payload — where
 * `number` accepted whatever numeric the caller happened to be holding.
 * `os migrate recorded-by --json` and `os migrate resume --json` were holding
 * `timer.elapsed()`, a DURATION in milliseconds, and passed it there (#4873).
 *
 * The result was invisible in every way an author checks: correct JSON on
 * stdout, `✅ Graceful shutdown complete`, empty stderr — and
 * `process.exitCode = 531`, which the shell reports as `531 & 0xFF` = 19. A
 * different non-zero code on every run, because the code WAS the run's
 * duration, so every caller that judges success by exit status (CI steps,
 * `set -e`, Makefiles, container entrypoints) saw a random failure from a
 * command that had just succeeded — the one audience `--json` exists for.
 *
 * Every other `--json` site in this CLI reports its duration INSIDE the
 * payload (`{ ...report, duration: timer.elapsed() }` — `os lint`,
 * `os migrate meta`, `os migrate summary-nulls`), which is
 * what those two meant to do as well. With this union a duration in the exit
 * slot is a compile error, so the mistake cannot be made silently again.
 *
 * Widening it is a deliberate act: a third code needs a meaning first.
 */
export type CliExitCode = 0 | 1;

export interface EmitJsonOptions {
  /**
   * Emit on a single line instead of 2-space-indented.
   *
   * Exists so the sweep onto `emitJson` could be a pure truncation fix with no
   * observable output change: roughly half the CLI's `--json` sites were
   * already compact and half indented, and this preserves whichever each one
   * emitted.
   *
   * This comment used to cite `os login --json` — a compact payload followed by
   * an indented one in the same run — as proof the split was accidental. That
   * was true, and worse than a formatting inconsistency: two documents on one
   * stdout parse as neither a single document nor as NDJSON. #6531 fixed it,
   * and in doing so gave `compact` its one *designed* use. `os login` is the
   * CLI's sole declared NDJSON command, because its device flow is genuinely
   * two events over time and the first one has to reach an automation consumer
   * before the user authorizes; there, one line per document IS the contract,
   * enforced through a single emitter in `commands/login.ts` and pinned by
   * `test/login-json-ndjson.e2e.test.ts`.
   *
   * Everywhere else `--json` still means exactly one JSON document on stdout
   * (commit 2b641ddd4), so the remaining compact call sites are still only preserving
   * historical formatting and unifying them stays worth doing on its own.
   * New code should use the default.
   */
  compact?: boolean;
}

/**
 * Emit a `--json` payload and record the exit code, without truncating.
 *
 * `console.log(big)` followed by `process.exit(1)` looks correct and is not:
 * when stdout is a **pipe**, Node buffers the write asynchronously and
 * `process.exit` tears the process down with the buffer only partly drained.
 * `os lint packages/platform-objects/scripts/i18n-extract.config.ts --json`
 * came out of a pipe at exactly 65536 bytes — one pipe buffer — so every
 * scripted consumer got invalid JSON while an interactive run (stdout is a TTY,
 * written synchronously) looked perfect. Silent, and invisible to the author.
 *
 * The exit does not have to be an explicit `process.exit` to bite. oclif's
 * `handle()` ends every failing command with `Exit.exit()` → `process.exit()`
 * and performs no flush on that path, so a plain `this.exit(1)` — or any
 * thrown error — truncates exactly the same way. `flush()` runs only on the
 * SUCCESS path of `execute()`. That is why the fix belongs at the write, not
 * at the exit: awaiting the write callback drains the buffer before any of
 * those paths can tear the process down.
 *
 * Deliberately NOT fixed by forcing stdout into blocking mode process-wide
 * (`process.stdout._handle.setBlocking(true)`), which would cover every
 * command in one line: the same binary runs `os serve` / `os dev`, and a
 * blocking write to a pipe whose reader is slow blocks the event loop — it
 * would trade truncated JSON for a server that stalls on its own logs.
 *
 * Setting `process.exitCode` rather than calling `process.exit` lets Node exit
 * on its own once nothing is pending. Callers that must unwind immediately can
 * still `this.exit(n)` after awaiting this — the buffer is already drained by
 * then.
 */
export async function emitJson(
  payload: unknown,
  exitCode: CliExitCode = 0,
  opts: EmitJsonOptions = {},
): Promise<void> {
  const text = opts.compact ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  await emitText(text, exitCode);
}

/**
 * True for the `ExitError` oclif's `this.exit(n)` throws.
 *
 * A command whose whole body sits in one `try` has a problem the truncation
 * masked: `this.exit(1)` does not exit, it THROWS, so an inner "report the
 * failure and stop" unwinds into the outer `catch`, which reports a second
 * time. `os validate --json` on a bad config emitted two JSON documents back
 * to back — unparseable as either one document or as JSONL. Nobody noticed
 * because the payload was being cut off at 64 KiB before the second one could
 * appear; draining the write is what made it visible.
 *
 * A catch that reports failures must re-throw this first — it is a
 * control-flow signal from our own code, not a failure to describe:
 *
 *     } catch (error: any) {
 *       if (isExitSignal(error)) throw error;
 *       …
 *     }
 */
export function isExitSignal(error: unknown): boolean {
  const e = error as { code?: unknown; oclif?: { exit?: unknown } } | null | undefined;
  return e?.code === 'EEXIT' || typeof e?.oclif?.exit === 'number';
}

/**
 * True for an error whose diagnostic was ALREADY written to stderr by the code
 * that threw it — so a command's TEXT face must not render it a second time.
 *
 * `resolveConfigPath()` is the case this exists for (#15547). It refuses with a
 * sentence plus hint lines no catch-all could reconstruct — the hints are the
 * helper's, not the command's — so it writes them itself, on stderr, and
 * throws. Without this predicate the text face would then print the same
 * sentence again through `printError`, on **stdout**, and the operator would
 * read one refusal twice across two streams.
 *
 * ⚠️ It gates the TEXT branch only. The `--json` branch sits above it and is
 * unaffected: the envelope is the machine's copy of that failure and the prose
 * on stderr is the human's, which is the split #15692 established and #15547
 * kept.
 *
 * Structural, like {@link isExitSignal}, and deliberately not `instanceof`:
 * this CLI runs from `dist/` in production and from `src/` under `tsx` in the
 * gates, and a marker that depends on which copy of a class the error came from
 * fails silently in exactly the tree the pins run in.
 */
export function isReportedError(error: unknown): boolean {
  return (error as { reportedToStderr?: unknown } | null | undefined)?.reportedToStderr === true;
}

/**
 * [commit 098a08ffa] The ADR-0112 carriers a `--format json` failure envelope adds
 * beside its `error` sentence — `{ code, httpStatus }`, and only the ones the
 * thrown error actually carries.
 *
 * ## The defect this closes
 *
 * Every machine-readable failure this CLI emits was built the same way:
 *
 *     await emitJson({ success: false, error: error.message });
 *
 * — 48 sites under `commands/`, and the payload carried the human sentence and
 * nothing else. The error reaching those `catch` blocks from
 * `@objectstack/client` is not a bare `Error`: the SDK's `fetch` wrapper
 * attaches `err.code` (the semantic ADR-0112 string, normalized to the SAME
 * spelling across the flat `@objectstack/rest` envelope and the wrapped
 * runtime-dispatcher one — #3842 / #4007) and `err.httpStatus`. Both were
 * dropped at the CLI boundary, so the one outcome a script most needs to
 * branch on — *someone else edited it, re-read and retry* vs *you are not
 * allowed* vs *the server is down* — was separable only by substring-matching
 * an English sentence that no contract pins.
 *
 * ## Why the keys are OMITTED rather than emitted as `undefined`
 *
 * `JSON.stringify` drops an `undefined` value, so `{ code: undefined }` and an
 * absent `code` are byte-identical on `emitJson`'s own output — which is
 * exactly why building the former is unsafe: the difference is invisible where
 * an author would look for it, and NOT invisible everywhere.
 *
 * Measured, rather than assumed. `yaml.stringify` drops it too (checked: both
 * `{ success, error, code: undefined }` and `{ success, error }` serialize to
 * `success: false\nerror: boom\n`). `formatOutput`'s `table` branch does not:
 * `printKeyValue` walks `Object.entries`, which yields the key, and its
 * `value === undefined` arm prints `code: null` outright; `printTable` derives
 * its columns from `Object.keys` and grows an empty `code` column the same way.
 * A payload meaning "this failure carried no code" would there assert a code
 * whose value is null.
 *
 * So this returns a partial object with the keys ABSENT — the spread adds
 * nothing at all when there is nothing to add — and the pin asserts the
 * emitted BYTES rather than the object, because on two of the three emitters
 * the object's own shape is what the bytes cannot show.
 *
 * ## What counts as "carrying" one — per key, not as a pair
 *
 * The two keys are decided INDEPENDENTLY, and that is a measurement rather
 * than a preference: the SDK sets `error.httpStatus = res.status` on every
 * non-2xx, while `error.code` comes from `asSemanticCode(...)` and is
 * `undefined` whenever the server sent no code. Coupling them ("emit both or
 * neither") would therefore discard a status that IS in hand, on exactly the
 * responses whose envelope is thinnest.
 *
 *  - `code` — a non-empty STRING. A numeric `code` is deliberately rejected
 *    rather than coerced: the pre-#3842 wrapped envelope parked the HTTP
 *    STATUS in `error.code`, and re-publishing a number under the name the
 *    semantic vocabulary uses would reintroduce, at this boundary, the exact
 *    confusion that producer-side fix removed.
 *  - `httpStatus` — a finite integer. `NaN` and fractional values are not
 *    statuses.
 *
 * ⛔ No value is INVENTED. A locally-thrown plain `Error` — every one of this
 * CLI's own input refusals — carries neither key and gets neither key. That
 * was option **B** of the card and it was not chosen: ADR-0112's ledger is the
 * authority on who may mint a code, and this card mints nothing. The accepted
 * cost, recorded so it is not re-opened as a defect: the payload is
 * POLYMORPHIC — a consumer cannot distinguish "this failure carried no code"
 * from "an older CLI". That was weighed against breaking every existing
 * consumer and the non-breaking side won.
 *
 * ⛔ Nor is the value FILTERED against a catalog. The codes actually in flight
 * here are broader than `StandardErrorCode`'s enum — `METADATA_CONFLICT`,
 * `FORBIDDEN` and `VALIDATION_FAILED` are all absent from it — so a membership
 * check would drop precisely the code this card exists to surface. Passing a
 * producer's code through is not minting one; narrowing the field to a
 * vocabulary no ledger declares would be.
 *
 * ## The one exclusion, and why it is not a filter
 *
 * oclif's `this.exit(n)` THROWS an `ExitError` whose `code` is the string
 * `'EEXIT'`. It is a control-flow signal from our own code, not a failure with
 * a vocabulary, and several of these `catch` blocks do not re-throw it first
 * (`os migrate meta` carries a comment about the "EEXIT: 1" it would otherwise
 * report). Publishing `code: "EEXIT"` into a machine-readable envelope would
 * hand consumers a branch on our own stack unwinding. {@link isExitSignal} is
 * reused rather than re-spelled so the judgement "this is a signal, not an
 * error" stays single-sourced.
 *
 * @example
 *     } catch (error: any) {
 *       if (flags.format === 'json') {
 *         await emitJson({ success: false, error: error.message, ...errorCodeFields(error) });
 *         this.exit(1);
 *       }
 */
export interface ErrorCodeFields extends Partial<RefusalDocument> {
  /**
   * The machine code the failure carried, when it carried one — passed
   * through, never minted or filtered. For wire failures this is the semantic
   * ADR-0112 string the SDK attached (`METADATA_CONFLICT`, `FORBIDDEN`, …);
   * for local I/O failures it is the Node errno (`ENOENT`, `ENOTDIR`, …),
   * which `os validate` / `os compile` / `os lint` really do throw from
   * inside the same `try`. The two vocabularies are disjoint (errnos are
   * `E`-prefixed OS names), so an ADR-0112 branch cannot false-match an
   * errno — but a consumer must not assume every `code` is ledger-owned.
   * Declared honestly here per the 2026-08-31 contract review: narrowing
   * this field to ADR-0112-only later would be breaking.
   */
  code?: string;
  /** The HTTP status the failure carried, when it carried one. */
  httpStatus?: number;
}

/** What a refused run answers under `--json`: `error` is the machine code, `message` the sentence. */
export interface RefusalDocument {
  error: string;
  message: string;
  /** The build output that was looked for. */
  artifact?: string;
  /** The database the run opened. */
  database?: string;
}

/**
 * [#47322] A refusal raised below a command, by the boot it asked for. In text
 * its message is printed as any error's is. Under `--json`, {@link errorCodeFields}
 * spreads its whole document, `error` included, over the command's own.
 */
export class CommandRefusal extends Error {
  constructor(readonly document: RefusalDocument) {
    super(document.message);
    this.name = 'CommandRefusal';
  }
}

export function errorCodeFields(error: unknown): ErrorCodeFields {
  const fields: ErrorCodeFields = {};
  if (isExitSignal(error)) return fields;
  if (error instanceof CommandRefusal) return { ...error.document };
  const e = error as { code?: unknown; httpStatus?: unknown } | null | undefined;
  if (typeof e?.code === 'string' && e.code !== '') fields.code = e.code;
  if (typeof e?.httpStatus === 'number' && Number.isInteger(e.httpStatus)) {
    fields.httpStatus = e.httpStatus;
  }
  return fields;
}

/**
 * The drain-aware write `emitJson` is built on, for machine payloads that are
 * not JSON — `formatOutput`'s `--format yaml` truncates on a pipe exactly like
 * the JSON one, and for the same reason.
 *
 * Appends the trailing newline. Everything in `emitJson`'s doc comment about
 * why this cannot be fixed at the exit, or globally via blocking stdout,
 * applies here too.
 */
export async function emitText(text: string, exitCode: CliExitCode = 0): Promise<void> {
  // `writeStdoutDirect`, not `process.stdout.write`: a `--json` command that
  // boots a kernel reserves stdout so the kernel's INFO stream goes to stderr
  // (commit 2b641ddd4), and the payload is the one thing that must still reach the real
  // stdout. Outside a reservation this is `process.stdout.write` verbatim.
  await writeStdoutDirect(text + '\n');
  if (exitCode !== 0) process.exitCode = exitCode;
}

// ─── Banner ─────────────────────────────────────────────────────────

export function printBanner(version: string) {
  console.log('');
  console.log(chalk.bold.cyan('  ╔═══════════════════════════════════╗'));
  console.log(chalk.bold.cyan('  ║') + chalk.bold('   ◆ ObjectStack CLI ') + chalk.dim(`v${version}`) + chalk.bold.cyan('        ║'));
  console.log(chalk.bold.cyan('  ╚═══════════════════════════════════╝'));
  console.log('');
}

// ─── Section Header ─────────────────────────────────────────────────

export function printHeader(title: string) {
  console.log(chalk.bold(`\n◆ ${title}`));
  console.log(chalk.dim('─'.repeat(40)));
}

// ─── Key-Value Line ─────────────────────────────────────────────────

export function printKV(key: string, value: string | number, icon?: string) {
  const prefix = icon ? `${icon} ` : '  ';
  console.log(`${prefix}${chalk.dim(key + ':')} ${chalk.white(String(value))}`);
}

// ─── Status Line ────────────────────────────────────────────────────

export function printSuccess(msg: string) {
  console.log(chalk.green(`  ✓ ${msg}`));
}

/** The `  ⚠ <msg>` line both warning printers render — one glyph, one source. */
function warningLine(msg: string): string {
  return chalk.yellow(`  ⚠ ${msg}`);
}

export function printWarning(msg: string) {
  console.log(warningLine(msg));
}

/**
 * {@link printWarning}'s line, on **stderr** — the advisory counterpart of
 * {@link printErrorToStderr}, for the same reason and the same callers.
 *
 * A shared helper that drops authored input has to say so, and it has no flag
 * to branch on: `loadConfig()` is handed no `--json` (its own header says so),
 * so the choice is stdout — which `--json` reserves for the machine — or
 * stderr. A non-fatal finding cannot take {@link printErrorToStderr}'s `✗`
 * without reading as a failed run, so the warning severity gets its own door
 * rather than borrowing the error one.
 *
 * ⚠️ Not a general replacement for {@link printWarning}: a command that has
 * already decided it is rendering the text face keeps writing to stdout.
 */
export function printWarningToStderr(msg: string) {
  console.error(warningLine(msg));
}

/** The `  ✗ <msg>` line both error printers render — one glyph, one source. */
function errorLine(msg: string): string {
  return chalk.red(`  ✗ ${msg}`);
}

export function printError(msg: string) {
  console.log(errorLine(msg));
}

/**
 * `printError`'s line, on **stderr**.
 *
 * For a diagnostic printed by code that CANNOT see whether the run is a
 * `--json` run. `printError` writes to stdout, which is correct for a command
 * rendering its own text face and wrong for a shared helper: stdout is what
 * `--json` reserves for the machine (`utils/json-stdout.ts`), and a helper
 * called by both faces has no flag to branch on.
 *
 * `resolveConfigPath()` is the measured case (#15547). It printed this line
 * plus two hints to stdout and then `process.exit(1)`, so ten `--json` faces
 * answered a missing config file with human text on the machine's channel and
 * an empty stderr — bytes that `JSON.parse` rejects, and no `catch` anywhere
 * downstream could intervene because nothing was thrown.
 *
 * ⚠️ Not a general replacement for `printError`. A command that has already
 * decided it is rendering the text face should keep writing to stdout; this is
 * for the shared paths that cannot make that decision.
 */
export function printErrorToStderr(msg: string) {
  console.error(errorLine(msg));
}

export function printInfo(msg: string) {
  console.log(chalk.blue(`  ℹ ${msg}`));
}

export function printStep(msg: string) {
  console.log(chalk.yellow(`  → ${msg}`));
}

// ─── Timer ──────────────────────────────────────────────────────────

export function createTimer() {
  const start = Date.now();
  return {
    elapsed: () => Date.now() - start,
    display: () => `${Date.now() - start}ms`,
  };
}

// ─── Zod Error Formatting ───────────────────────────────────────────

/**
 * How far the nested lines of an expanded issue are pushed to sit UNDER the
 * `code: message` line this file prints for the issue itself.
 *
 * `formatZodIssue` indents its own depth-0 line by 2 spaces and each nested
 * level by 2 more; this file's per-issue block is at 4/6. Adding 4 puts the
 * first nested level at 8 — one step below the `invalid_union: Invalid input`
 * line it explains — and keeps every deeper level nested relative to it.
 */
const NESTED_ISSUE_REINDENT = '    ';

/**
 * [#5389] The issue codes whose real diagnosis is nested one level down, and
 * which `formatZodIssue` therefore renders as more than one line.
 *
 * `invalid_union` puts each candidate branch on `issue.errors[]`; `invalid_key`
 * / `invalid_element` put the key/element schema's own issues on
 * `issue.issues[]`. Same defect, two property names — and the gate below has to
 * name both, or the terminal keeps printing `invalid_key: Invalid key in
 * record` with the prescription stranded in the payload.
 *
 * Kept in step with `CONTAINER_ISSUE_CODES` in `@objectstack/spec`'s
 * `error-map.zod.ts`, which is where the descent itself lives.
 */
const EXPANDABLE_ISSUE_CODES: ReadonlySet<string> = new Set([
  'invalid_union',
  'invalid_key',
  'invalid_element',
]);

/**
 * The lines that explain an expandable issue, or nothing at all.
 *
 * Zod folds every branch of a failed union into ONE issue whose own `message`
 * is the literal `"Invalid input"`; each branch's real rejection sits in
 * `issue.errors[]`, with paths relative to the union's own. A consumer that
 * walks only the top level therefore prints `invalid_union: Invalid input` and
 * drops the branch that says WHICH key is wrong — which is what `os validate`,
 * `os build` and `os plugin build` did until #5341, so every curated
 * prescription the #4001 campaign wrote for a strict shape behind a union was
 * produced and never delivered to the author's terminal.
 *
 * The branch SELECTION (drop branches that only say "wrong kind of value",
 * prefer the branch complaining least so one stray key is not reported once per
 * branch, break ties on `unrecognized_keys`, absolute paths, bounded depth) is
 * `@objectstack/spec`'s, reused rather than re-derived: this is the third
 * consumer of the same defect after `formatZodError` (#4971, PR #5342) and the
 * REST wire's `zodIssuesToFields` (#5014, PR #5362), and one mistake must not
 * get three different prescriptions depending on which surface the author hit.
 * Unlike the wire — which needs structured `{field, code, message}` entries and
 * so had to re-implement the ranking — the terminal needs exactly the STRING
 * that spec already exports, so here the reuse is a plain import.
 *
 * [#5389] The same import now also covers `invalid_key` / `invalid_element`,
 * whose diagnosis hangs on `issue.issues[]` instead. Widening the gate is the
 * WHOLE of this file's share of that fix — the descent is spec's, so the
 * terminal inherits it the moment it stops refusing to ask.
 *
 * Line 0 of that render is the issue's own verdict, which the caller has
 * already printed in this file's own idiom; only the explanation is returned,
 * so the change is strictly ADDITIVE — nothing that printed before #5341 stops
 * printing. An issue with nothing nested renders as a single line, hence never
 * reaches here and could not add one anyway.
 */
function nestedIssueLines(issue: unknown): string[] {
  const code = (issue as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !EXPANDABLE_ISSUE_CODES.has(code)) return [];
  return formatZodIssue(issue as Parameters<typeof formatZodIssue>[0])
    .split('\n')
    .slice(1)
    .map((line) => `${NESTED_ISSUE_REINDENT}${line}`);
}

export function formatZodErrors(error: ZodError) {
  const issues = error.issues || (error as any).errors || [];
  
  if (issues.length === 0) {
    console.log(chalk.red('  Unknown validation error'));
    return;
  }

  // Group by top-level path
  const grouped = new Map<string, typeof issues>();
  for (const issue of issues) {
    const topPath = (issue as any).path?.[0] || '_root';
    if (!grouped.has(String(topPath))) {
      grouped.set(String(topPath), []);
    }
    grouped.get(String(topPath))!.push(issue);
  }

  for (const [section, sectionIssues] of grouped) {
    console.log(chalk.bold.red(`\n  ${section}:`));
    for (const issue of sectionIssues) {
      const path = (issue as any).path?.join('.') || '';
      const code = (issue as any).code || '';
      const msg = (issue as any).message || '';
      
      console.log(chalk.red(`    ✗ ${path}`));
      console.log(chalk.dim(`      ${code}: ${msg}`));
      
      // Show expected/received for type errors
      if ((issue as any).expected) {
        console.log(chalk.dim(`      expected: ${chalk.green((issue as any).expected)}`));
      }
      if ((issue as any).received) {
        console.log(chalk.dim(`      received: ${chalk.red((issue as any).received)}`));
      }

      // [#5341] …and, for a union — [#5389] or a record key / map element —
      // the nested issues that actually explain it.
      for (const line of nestedIssueLines(issue)) {
        console.log(chalk.dim(line));
      }
    }
  }
  
  console.log('');
  console.log(chalk.dim(`  ${issues.length} validation error(s) total`));
}

// ─── Metadata Statistics ────────────────────────────────────────────

/**
 * Every field here is rendered by {@link printMetadataStats}.
 *
 * Until commit 05181e8cc, `translations: number` sat in this interface, collected by
 * {@link collectMetadataStats} (`count(config.translations)`) on every
 * `os validate` / `os info` / `os compile` run and then read by nothing: the
 * printer had no `translations` fragment at any value, so a stack with 40
 * translation bundles reported them nowhere. The maintainer ruled
 * implementation-first (2026-08-23) — delete the unread field rather than
 * invent a row for it; an `i18n:` summary row was explicitly NOT approved.
 *
 * The invariant that replaces it: this struct carries no metric the summary
 * does not print. It is enforced from both ends — TypeScript requires
 * `collectMetadataStats` to populate every field declared here, and the
 * pin commit 05181e8cc added to `print-metadata-stats-zero-row.test.ts` requires every
 * collected field to reach the rendered output. A metric that is declared but
 * never rendered cannot satisfy both.
 */
export interface MetadataStats {
  objects: number;
  objectExtensions: number;
  fields: number;
  picklists: number;
  views: number;
  pages: number;
  apps: number;
  dashboards: number;
  reports: number;
  actions: number;
  flows: number;
  workflows: number;
  agents: number;
  apis: number;
  positions: number;
  permissions: number;
  datasources: number;
  plugins: number;
  devPlugins: number;
}

/**
 * The metadata summary `os validate`, `os build`/`os compile` and `os info` all
 * print — counted over the stack the author actually declared, in either
 * ADR-0130 D4 shape.
 *
 * ## Why the fold is INSIDE this function and not at the three call sites
 *
 * Until #17527 every member here was `count(config.KEY)` against the TOP LEVEL
 * alone. On an option-B project — every definition inside `packages[]`, none
 * flattened up — all three commands reported `Data: 0 Objects`, and
 * `os validate` raised `No objects defined — this stack has no data model` on a
 * stack that declares a data model. Under `--strict` that warning is not
 * cosmetic: it is the gating error, so a CONFORMING project could not pass its
 * own validator, and the sentence it died on was false on its face.
 *
 * Folding at the call sites would have fixed the three commands and left the
 * reader itself still top-level-only — and the reader is what
 * `test/option-b-reader-acceptance.pin.test.ts` measures. That pin's probe
 * CALLS readers; a row can only attach to a callable, and a row shaped like
 * "assert `config.objects` is non-empty" is explicitly forbidden there because
 * it is a second copy of the read it watches. So the fold lives here, the probe
 * calls this function, and the pin goes red if it ever stops resolving
 * `packages[]`.
 *
 * ## Why {@link authoringRuleUnionStack} and not a second fold
 *
 * `stack-collections.ts` is the ONE place this package resolves a
 * package-owned collection, and its rule is strictly additive: a key the top
 * level already carries WINS, because in today's additive shape that array
 * already IS the union (`composeStacks` flattened it). That property is exactly
 * what this reader needs — an object reachable from both the top level and a
 * `packages[]` entry is counted ONCE, so the corrected number is the union and
 * never the sum. A second fold written here could not have that property
 * without re-deriving it, and two folds that disagree is a worse defect than
 * the one being removed.
 *
 * The seam also derives the folded key set from the two schemas rather than a
 * hand-list, so a metadata family added to the stack schema next month is
 * folded without anyone remembering to come back here.
 *
 * ## What this DOES change beyond the counts
 *
 * `authoringRuleUnionStack` resolves package order through
 * `resolveArtifactPackageOrder`, whose ADR-0112 refusals (a duplicate package
 * id, a malformed entry) are deliberately not swallowed. `os validate` and
 * `os compile` already drive that same seam on the same config well above their
 * `collectMetadataStats` call, so their behaviour on a malformed `packages` is
 * unchanged. `os info` did not, so it now reports such a stack as a named `422`
 * through its own `catch` instead of printing `Data: 0 Objects` for an artifact
 * it could not read — the "absence must be loud" direction, and the reason the
 * duplicate-id case cannot double-count either.
 *
 * A stack whose top level carries its collections — every stack the platform
 * emits today — is folded nowhere by the seam, so this function's answer for
 * it is byte-identical to the pre-#17527 one: the one thing the seam still
 * does there is state a view container's `object`, which moves no count.
 */
export function collectMetadataStats(config: any): MetadataStats {
  // The stack as DECLARED, whichever shape it arrived in. ⛔ Never re-read
  // `config.KEY` below this line — a member that skipped the fold is exactly
  // the defect #17527 removed, and it would be invisible in every other member.
  const stack: any = authoringRuleUnionStack(config);

  const count = (val: any) => {
    if (Array.isArray(val)) return val.length;
    if (val && typeof val === 'object') return Object.keys(val).length;
    return 0;
  };

  // Count total fields across all objects
  let fields = 0;
  const objects = Array.isArray(stack.objects) ? stack.objects :
    (stack.objects && typeof stack.objects === 'object' ? Object.values(stack.objects) : []);
  for (const obj of objects as any[]) {
    if (obj.fields && typeof obj.fields === 'object') {
      fields += Object.keys(obj.fields).length;
    }
  }

  return {
    objects: count(stack.objects),
    objectExtensions: count(stack.objectExtensions),
    fields,
    picklists: count(stack.picklists),
    views: count(stack.views),
    pages: count(stack.pages),
    apps: count(stack.apps),
    dashboards: count(stack.dashboards),
    reports: count(stack.reports),
    actions: count(stack.actions),
    flows: count(stack.flows),
    workflows: count(stack.workflows),
    agents: count(stack.agents),
    apis: count(stack.apis),
    positions: count(stack.positions),
    permissions: count(stack.permissions),
    datasources: count(stack.datasources),
    plugins: count(stack.plugins),
    devPlugins: count(stack.devPlugins),
  };
}

// ─── Server Ready Banner ────────────────────────────────────────────

/**
 * Whether this boot serves HTTP at all — the fact every address row in the
 * ready banner rests on (#23623).
 *
 * - `'composed'`: the kernel holds an `http.server` service. That is serve's
 *   own transport, or one the config mounts itself, which `--no-server` does
 *   not skip.
 * - `'skipped-by-no-server'`: none is registered, and `--no-server` is what
 *   skipped serve's own.
 * - `'not-composed'`: none is registered although the flag asked for one (the
 *   transport plugin did not load).
 *
 * Read off the booted kernel, never off the `--server` flag: the flag says
 * whether SERVE composes one, not whether the boot has one.
 */
export type HttpServerComposition = 'composed' | 'skipped-by-no-server' | 'not-composed';

export interface ServerReadyOptions {
  /**
   * Whether an HTTP server is composed on this boot (#23623) — see
   * {@link HttpServerComposition}.
   *
   * `'composed'` prints the address rows: `API:`, `Console:`, `MCP:` with its
   * connect hint, and the paths-only note. Anything else prints none of them
   * and ONE line saying no HTTP server is served. A `--no-server` boot used to
   * print `API:` and an MCP connect URL for a port nothing listened on, and an
   * operator, or an AI client configured from the banner, was sent to connect
   * to a server the flag had deliberately not started.
   *
   * Required on purpose, like {@link externalBaseOrigin}: an omitted field must
   * not be able to mean "a server is listening" by default, which is the
   * defect itself.
   */
  httpServer: HttpServerComposition;
  /**
   * The origin an operator can actually reach this deployment on — the base
   * every absolute URL in the banner is built from — or `null` when none could
   * be determined.
   *
   * ## Why this is handed in, and why the port is not
   *
   * This field replaced a `port: number` that the banner turned into
   * `http://localhost:${port}` itself. That address is the one the process
   * BINDS, which is not the one a human can open the moment anything sits in
   * front of it. Measured on the EE 4.1.0 compose stack (#10646): the app
   * container `expose`s `:3000` with no `ports:` mapping — unreachable from the
   * host, and more so under `--scale app=N` — while the published entry point
   * is Caddy on `:80` and `OS_AUTH_URL` is already resolved to
   * `http://localhost`. The banner printed `http://localhost:3000/_console/`
   * anyway: a Console link that fails outright, and an `MCP:` line that is the
   * address customers paste into an AI client, where a wrong absolute URL never
   * fails loudly — it just never connects.
   *
   * So the banner no longer knows the port at all. It cannot compose an address
   * from one, which makes the old defect a COMPILE error rather than a
   * plausible-looking line of output. The caller resolves the origin through
   * the runtime's own chain (`resolveAuthBaseUrl` in `serve`: `OS_AUTH_URL` →
   * legacy `BETTER_AUTH_URL` → `OS_BASE_URL` → `http://localhost:<port>`) and
   * hands the answer here. That is the same value the CSRF allow-list and
   * first-party auth redirects key off, so the banner and the runtime cannot
   * disagree about where this deployment lives — a second, banner-local notion
   * of "external base" is exactly the drift this field exists to prevent.
   *
   * ## `null` means "say nothing", never "guess"
   *
   * `null` is what the resolver reports when the chain produced something that
   * will not parse — a set-but-empty `OS_AUTH_URL=` (which does NOT fall
   * through to the rest of the chain), or a value with no scheme. The banner
   * then prints the PATHS with no origin in front of them. A missing address
   * sends the operator to look one up; a confidently wrong one gets copied.
   *
   * Required on purpose: an absent field must not be able to mean
   * `http://localhost:<port>` again by omission.
   */
  externalBaseOrigin: string | null;
  /**
   * The authored config file, relative to cwd — printed in the `Config:`
   * row. Omit it when the boot did not actually read a config (#8978): on
   * every artifact-fallback boot (`OS_ARTIFACT_URL`, `OS_ARTIFACT_PATH`, or
   * the plain `<cwd>/dist/objectstack.json` convention) the caller derives
   * this path before deciding which source to boot from, so passing it
   * unconditionally named a file that was either never read or does not
   * exist on disk — on the SAME screen that just said so. See
   * {@link artifactSource} for the OS_ARTIFACT_URL row this slot takes
   * instead; the other artifact-fallback paths have no safely-redacted
   * display to show here, so the row is omitted rather than fabricated.
   */
  configFile?: string;
  /**
   * Set on an `OS_ARTIFACT_URL` boot (#8368) — the resolver's already
   * redacted `display` string (pre-signed URL query strings stripped),
   * printed in the `Config:` row's place. When present it takes priority
   * over {@link configFile}: this is what actually booted (#8978).
   */
  artifactSource?: string;
  /**
   * #21501 — the compiled artifact a CONFIG boot loaded as its app bundle (a
   * non-host config's standalone stack), relative to cwd or redacted. Printed
   * as a plain `Artifact:` row in the `Config:` row's place: the metadata
   * served came from that file, so naming the config instead would name a
   * file that is not what loaded. A host config never sets it.
   */
  bundleSource?: string;
  isDev: boolean;
  pluginCount: number;
  pluginNames?: string[];
  /**
   * [ADR-0025 §3.5 M1] Installed plugins (`os plugin install`) the boot-time
   * loader refused, each already printed by name as a `✗` line. `0` or absent:
   * no row.
   */
  installedPluginsRefused?: number;
  uiEnabled?: boolean;
  consolePath?: string;
  /** Resolved storage driver display name (e.g. "MongoDBDriver", "SqlDriver(pg)"). */
  driverLabel?: string;
  /** Resolved DB URL with credentials redacted. */
  databaseUrl?: string;
  /**
   * [ADR-0105 D1] The deployment's resolved tenancy posture — printed verbatim.
   *
   * This is the SAME fact serve wires the runtime from: it must be
   * `resolveTenancyPosture()` (`@objectstack/types`), never a re-derivation.
   * The banner used to take a boolean `multiTenant` sourced from
   * `resolveMultiOrgEnabled()`, i.e. from `OS_MULTI_ORG_ENABLED` — the knob
   * `OS_TENANCY_POSTURE` superseded, and which `resolveTenancyPosture()` now
   * consults only as a fallback when the posture is unset. So a deployment
   * booted with `OS_TENANCY_POSTURE=isolated` alone printed
   * `Tenancy: single-tenant` while the organization wall was actually up and
   * `Organizations` was in the plugin table one line below (framework#4801,
   * observed in cloud#1020). Two sources for one fact, drifting.
   *
   * The field is the posture, not a boolean, for the same reason: tenancy is a
   * three-valued spectrum (`single` | `group` | `isolated`), and a boolean
   * cannot say `group` at all — it would have to lie, and the flattening is
   * where the drift hides. Typing it as {@link TenancyPosture} also makes the
   * old wiring a COMPILE error rather than a wrong-but-plausible line of
   * output: `resolveMultiOrgEnabled()` returns `boolean` and no longer fits.
   *
   * Omitted → no `Tenancy:` row (unchanged: a caller with nothing to say says
   * nothing, rather than guessing a posture).
   */
  tenancyPosture?: TenancyPosture;
  /**
   * Credentials of the dev admin seeded on an empty DB this boot (dev only).
   * When present, the banner surfaces them so backend debugging never has to
   * guess the login. Absent when nothing was seeded.
   *
   * [commit f721ef0ff] The banner also says what this account SEES, because it is the
   * only credential a first-run operator is given and it holds no app-declared
   * capability — in an app that gates navigation on `requiredPermissions` it is
   * the account that renders an empty menu. See the render site in
   * {@link printServerReady} for the wording and the restraints on it.
   */
  seededAdmin?: { email: string; password: string };
  /**
   * First-run credentials the BOOTED APPLICATION contributes (#17556) — the
   * parsed `devLogins` of the stack definition `serve`/`dev` loaded.
   *
   * The platform cannot supply these. {@link seededAdmin} is the one credential
   * a first-run operator is handed, and it holds every platform capability and
   * no app-declared one — so in an application that gates navigation on
   * `requiredPermissions` it is by construction the account that renders an
   * empty menu (disclosed since commit f721ef0ff). Which of an application's audiences shows something is
   * a fact only the application has, and this is the channel it hands it over
   * through.
   *
   * ADDITIVE: rendered BENEATH the seeded-admin block, never instead of it. An
   * application-controlled key that could suppress a platform disclosure would
   * be a posture regression, not a feature — the seeded account exists whether
   * or not the application mentions it.
   *
   * Absent or empty → no block, and the banner is byte-identical to one that
   * declares nothing. Printed only when {@link isDev}.
   */
  devLogins?: readonly DevLogin[];
  /**
   * One sentence the booted application contributes (#17556) — the parsed
   * `devHint` of the stack definition.
   *
   * The free-form half of the same channel, for what a credential list cannot
   * say: "run `pnpm seed:demo` first", "sign in through the local IdP". Absent
   * → no row. Printed only when {@link isDev}.
   */
  devHint?: string;
  /**
   * Automation wiring summary (2026-07-17 third-party eval). The engine's own
   * `info` narration while binding flows to triggers sits under the default
   * `warn` level and never prints, and a flow that armed logs nothing either
   * way — so a log line is the wrong instrument here regardless. This reports
   * live binding STATE, read off the engine after runtime.start(), which is
   * what "did my flows actually arm?" actually asks. (Boot-phase warnings the
   * engine does emit now reach the terminal too — see {@link BootDiagnostics},
   * #4012 — but absence of a warning was never evidence of a bound flow.)
   */
  automation?: AutomationReadySummary;
  /**
   * Per-source seed outcomes for this boot (#3415/#3430). SeedLoader's own
   * logs sit under the default warn level (and the boot-quiet window hid them
   * at every level until #4012), so without this line a fixture can silently
   * lose most of its rows (the showcase shipped 1 of 5 projects for weeks) and a marketplace
   * package can rehydrate onto a fresh DB with zero rows. Each config app and
   * each rehydrated/healed marketplace package contributes one entry;
   * rejections and empty installs are loud, a clean seed prints one dim line.
   */
  seeds?: SeedSourceSummary[];
  /**
   * The kernel's live seed-settlement tally as of the instant the banner prints
   * (#17329) — `undefined` when no seed pipeline registered on this kernel.
   *
   * ## The omission this closes
   *
   * {@link seeds} is fed by the `seed-summary` service, and a source only
   * records its outcome when its load FINISHES. Past the inline seed budget the
   * load has not finished when the banner prints, so `seeds` is `undefined` and
   * the `Seeds:` row is ABSENT — making the transcript of a boot that is still
   * writing byte-indistinguishable from one that declared no seeds at all:
   *
   * ```text
   *   ✓ Server is ready
   *   …
   *   Press Ctrl+C to stop          ← and 82 seconds later, 120 ERROR lines
   * ```
   *
   * A reader who sees `Press Ctrl+C to stop` reasonably believes nothing more
   * is coming. They believe it because the banner in front of them says, by
   * omission, that seeding is not part of this boot.
   *
   * ⛔ Human-facing only. It does NOT replace the `objectstack:seed-settled`
   * IPC message a parent process waits on — a shell script still cannot wait on
   * prose, which is why holding the banner was refused as the repair.
   */
  seedSettlement?: SeedSettlementSnapshot;
  /**
   * Boot-phase kernel-logger diagnostics replayed from the boot-quiet stdout
   * window (#4012). `ObjectLogger` writes `warn` to stdout, so that window
   * used to discard every warning a plugin emitted while booting — the
   * ADR-0110 D5 `[action-governance]` inventory, degraded-boot notices, flow
   * binding failures — even though the CLI defaults the kernel to `warn`
   * expressly so they surface (ADR-0032). `serve` now buffers them and hands
   * them here, so they land under the banner instead of nowhere.
   */
  bootDiagnostics?: BootDiagnostics;
  /**
   * The core services the KERNEL concluded were missing on this boot (#16630).
   *
   * This is `ObjectKernel.validateSystemRequirements()`'s OWN list — the very
   * array behind its `System started with degraded capabilities. Missing core
   * services: …` warning — carried here over the kernel's service registry and
   * read by `readMissingCoreServices` in `./degraded-capabilities.ts`.
   *
   * ## Why the banner takes the list instead of working it out
   *
   * Until this field there was no data path at all between the two statements:
   * `✓ Server is ready` is printed here, in `@objectstack/cli`; the degraded
   * conclusion is reached in `@objectstack/core`. So the ready line could not
   * report the failure — it never learned of it — and printed a green tick over
   * a boot the kernel had just called degraded. Measured on objectui CI run
   * `34056438855`, and again on this repo's own published-artifact canary (run
   * `34084559243`), where the tick printed directly ABOVE four boot warnings
   * saying the opposite.
   *
   * ⛔ Never re-derive it here. Which services count as `core` is
   * `ServiceRequirementDef`'s judgement (`@objectstack/spec/system`), and a
   * second implementation of it on this side would be free to disagree with the
   * kernel's — replacing one wrong line with two contradictory ones.
   *
   * ## What it changes, and what it must not
   *
   * Non-empty ⇒ the ready line says what state the server is ready IN, and the
   * unconditional `✓` is not printed. Absent or empty ⇒ the ready block is
   * byte-for-byte what it has always been. That asymmetry is the design, not an
   * optimisation: readiness itself is UNCHANGED (a machine deliberately booted
   * without auth still boots, still prints ready, still exits 0), and an
   * implementation that always appended a status line would have reported the
   * degradation while rewriting every healthy boot's output as well.
   */
  missingCoreServices?: string[];
  /**
   * Whether the MCP server surface (`/api/v1/mcp`) is on (#3167). Default-on
   * core capability, but nothing in the dev loop surfaces it — an AI client
   * (Claude Code, Cursor, …) can operate the running app the instant a
   * developer knows the endpoint is there. The banner is where they look, so
   * print the URL + the SKILL.md pointer when it's live.
   *
   * It says whether the MCP surface is switched on AND the route's owner (the
   * runtime dispatcher) is composed (#23743) — `serve` passes both — not
   * whether a transport serves it: the row also needs {@link httpServer} to
   * be `'composed'` (#23623).
   */
  mcpEnabled?: boolean;
}

export interface SeedSourceSummary {
  /** Display label — the config app id / marketplace manifest id that seeded. */
  source: string;
  /** True when the source is a marketplace package (vs a config-declared app). */
  marketplace?: boolean;
  inserted: number;
  updated: number;
  skipped: number;
  /** Records dropped by validation/reference errors — the silent-loss case. */
  rejected: number;
  /**
   * Reference FIELDS dropped from rows that WERE written (#3932). The row
   * count stays healthy — the association is what went missing — so unless
   * this is said out loud, nothing on this line hints at it.
   */
  droppedRefs?: number;
  /**
   * Rows were (re)seeded onto a fresh/empty database during rehydrate — the
   * "swap the DB out from under an installed package" self-heal (#3430).
   */
  healed?: boolean;
  /**
   * A marketplace package rehydrated with seed datasets declared, yet every
   * seeded object came up empty — the "installed but 0 rows" case (#3430).
   */
  emptyInstall?: boolean;
  /** The server setting that kept this source's seed from loading (`OS_SKIP_SEED_DATA`). */
  notLoadedBy?: string;
  /** With `notLoadedBy`: only the sample data stayed out, the rows the app needs load (#48059). */
  onlySamplesNotLoaded?: boolean;
}

export interface AutomationReadySummary {
  /** Whether the automation service is registered at all. */
  enabled: boolean;
  /** Flows declared in the stack config (used when the engine is absent). */
  declaredFlowCount: number;
  /**
   * [#29059] Declared flows the engine REFUSED at registration, from its own
   * record (`getFlowRegistration(name).state === 'refused'`), counted by
   * distinct declared name. A refused flow is absent from `flowCount` and from
   * every list below, so without this the banner counts only what armed and
   * the refusal shows only as a per-flow line under Boot diagnostics.
   * 0 when the engine is absent or does not answer the read.
   */
  refusedCount: number;
  /** Flows registered in the engine (0 when `enabled` is false). */
  flowCount: number;
  /** Flows bound to a trigger. */
  boundCount: number;
  /** Registered trigger types (record_change, schedule, api, …). */
  triggerTypes: string[];
  /** Enabled flows that declare a trigger but are NOT bound, with the fix. */
  unbound: Array<{ flowName: string; triggerType: string; reason: string }>;
  /** Bound record-change flows whose target object is not registered (dead binding). */
  unknownObject: Array<{ flowName: string; object: string }>;
  /**
   * Bare flow names claimed by more than one definition, as the ADR-0005
   * overlay precedence resolved them (#12028).
   *
   * `armed` is the body that is actually in the engine's flow map and will
   * dispatch; `shadowedCount` is how many same-named definitions it displaced.
   * BOTH are carried on purpose. The engine's flow map is keyed by BARE name,
   * so a displaced definition is invisible by construction: it is not in
   * `flowCount`, not in `unbound`, not in `unknownObject`, and not in
   * `listFlows()`. A count on its own would report that something is wrong and
   * withhold the one fact the operator is standing there to get — *which* body
   * is the one running.
   *
   * Empty on every healthy boot. No contested name, no line: this banner is
   * read on every `os dev` / `os start`, and a warning that fires when nothing
   * is wrong is a warning readers learn to skip.
   */
  shadowed: Array<{
    flowName: string;
    armed: { source: 'package' | 'runtime'; packageId?: string };
    shadowedCount: number;
  }>;
  /** Enabled flows whose persisted status is 'draft' (they still fire). */
  draftCount: number;
}

/**
 * `os serve`'s startup banner — on **stderr** (#7915).
 *
 * Everything below writes with `console.error`, and that is the whole point of
 * this comment: the banner is a DIAGNOSTIC, not program output. `os serve`'s
 * stdout belongs to the MCP stdio transport when one is mounted
 * (`OS_MCP_STDIO_ENABLED=true`), and that protocol is newline-delimited JSON —
 * a conforming client `JSON.parse`s every line it reads, so one banner line
 * reaches it as a transport error. Measured on the #7915 repro: the
 * `initialize` result arrived on line 517, behind 516 lines of banner and
 * kernel log.
 *
 * Unconditional on purpose. "stderr when the stdio transport is mounted" needs
 * a reliable signal at the moment each line prints, and fails silently and in
 * the worse direction when that signal is wrong or late. Diagnostics belong on
 * stderr whether or not anything is listening on stdout, and in a terminal it
 * costs nothing — both streams render.
 *
 * `printBootDiagnostics`, `printAutomationSummary` and `printSeedSummary` are
 * part of this same banner and follow the same rule. The general helpers above
 * (`printSuccess`, `printKV`, `printMetadataStats`, …) deliberately do NOT:
 * they serve every command, some of whose stdout IS the program's output.
 */
/**
 * Every C0 and C1 control byte — what a terminal reads as an INSTRUCTION
 * rather than as text (#17556).
 *
 * Spelled as escapes, never as literal bytes: `pnpm check:nul-bytes` refuses
 * the literal spelling in a source file, and a raw control byte would make this
 * very line unsearchable in the tree that carries it.
 */
const BANNER_CONTROL_BYTES = /[\u0000-\u001F\u007F-\u009F]/g;

/**
 * Make AUTHOR-CONTROLLED text safe to print inside the boot banner (#17556).
 *
 * The banner used to print nothing an application author writes. `devHint` /
 * `devLogins` change that, and a terminal obeys control bytes: an escape
 * sequence in one of those strings can erase the rows above it, move the
 * cursor, or repaint a forged `🔑 Dev admin` line — i.e. make the platform's
 * own banner lie on the application's behalf. Newlines matter for the same
 * reason at a lower volume: an entry that could open its own rows could push
 * the platform's disclosure off the screen.
 *
 * So every control byte becomes U+FFFD: the text still shows, the shape of the
 * banner stays the platform's, and an author who wrote one sees that they did.
 * ⛔ Not a redaction — the visible characters are passed through unchanged.
 */
function bannerSafe(text: string): string {
  return text.replace(BANNER_CONTROL_BYTES, '\uFFFD');
}

export function printServerReady(opts: ServerReadyOptions) {
  // #10646 — the address the OPERATOR can reach, never the one this process
  // binds. See ServerReadyOptions.externalBaseOrigin for the measured case
  // these two came apart in; `null` there means the deployment's external base
  // is UNKNOWN, and the rule for that case is the whole design: print the path
  // and no origin. Every absolute URL below goes through `link()`, so there is
  // exactly one place that decides, and no line can quietly grow its own base.
  const base = opts.externalBaseOrigin;
  const link = (path: string) => (base === null ? path : base + path);
  console.error('');
  // [#16630] The ready line carries the degradation the kernel already
  // concluded. ⛔ Not a readiness gate: nothing about what boots, binds or
  // exits changes here — the line only stops claiming an unqualified `✓` for a
  // state the system has already recorded as degraded. On a healthy boot the
  // `else` arm is the original statement, unchanged, so normal output does not
  // move. See {@link ServerReadyOptions.missingCoreServices}.
  const missingCore = opts.missingCoreServices ?? [];
  if (missingCore.length > 0) {
    console.error(
      chalk.bold.yellow(`  ⚠ Server is ready — DEGRADED: missing core services: ${missingCore.join(', ')}`),
    );
  } else {
    console.error(chalk.bold.green('  ✓ Server is ready'));
  }
  console.error('');
  // [#23623] Every row below names an address, so every one of them rests on
  // an HTTP server being composed. With none, the banner prints none of them
  // and says so once, instead of an `API:` URL and an MCP connect URL for a
  // port nothing listens on. ⛔ The rows that name no address (the ready line
  // above; driver, tenancy, plugins, seeds and the rest below) do not move.
  if (opts.httpServer === 'composed') {
    console.error(chalk.cyan('  ➜') + chalk.bold('  API:       ') + chalk.cyan(link('/')));
    if (opts.uiEnabled && opts.consolePath) {
      console.error(chalk.cyan('  ➜') + chalk.bold('  Console:   ') + chalk.cyan(link(opts.consolePath + '/')));
    }
    if (opts.mcpEnabled) {
      console.error(chalk.cyan('  ➜') + chalk.bold('  MCP:       ') + chalk.cyan(link('/api/v1/mcp')));
      console.error(chalk.dim(`      connect an AI client (Claude Code, Cursor, …) · skill: ${link('/api/v1/mcp/skill')}`));
    }
    if (base === null) {
      // Say why the origin is missing and name the one variable that fixes it,
      // rather than leaving the operator to infer it from truncated links. The
      // boot already complains in more detail (formatUnusableAuthBaseUrlDiagnostic
      // in `serve`), but only on the branch that registers auth — so on every
      // other boot shape this line is the only notice there is.
      console.error(chalk.dim('      paths only — this deployment\'s external base URL could not be resolved;'));
      console.error(chalk.dim('      set OS_BASE_URL to its public origin (e.g. https://app.example.com), and remove OS_AUTH_URL if it is set'));
    }
  } else {
    // `--no-server` is named only when it is what left the boot without one:
    // a config can mount its own transport under that flag, and then the rows
    // above print.
    const why = opts.httpServer === 'skipped-by-no-server'
      ? '--no-server was given and no plugin composed one'
      : 'no plugin composed one';
    console.error(
      chalk.cyan('  ➜') + chalk.bold('  No HTTP server: ') +
      chalk.dim(`${why}, so no API or MCP address is served`),
    );
  }
  if (opts.seededAdmin) {
    console.error('');
    console.error(
      chalk.green('  🔑') + chalk.bold('  Dev admin: ') +
      chalk.bold.green(`${opts.seededAdmin.email} / ${opts.seededAdmin.password}`),
    );
    console.error(chalk.dim('      seeded on empty DB · dev only — do not use in production'));
    // [commit f721ef0ff] Say what this account SEES. It is the only credential a
    // first-run operator is handed, and the banner used to stop at the line
    // above — which asserts a login and says nothing about its audience. The
    // account's standing is `admin_full_access`
    // (`ADMIN_FULL_ACCESS_CAPABILITIES`, `@objectstack/spec/identity`): every
    // PLATFORM capability (`setup.access`, `studio.access`, …) plus the `'*'`
    // view-all/modify-all record bits — and NO app-declared capability, because
    // a capability an app declares is the app's to grant. So in any app that
    // gates its apps/tabs/nav on `requiredPermissions` (the `/me/apps` and
    // `/meta/app` filters), this is by construction the account that resolves
    // to an empty menu. Measured downstream on `objectstack-ai/ats`: of five
    // personas, the four the app seeds each render their group and the one the
    // banner prints renders none — and the operator read the empty shell as a
    // broken product rather than as a scoped account.
    //
    // ⚠️ Three deliberate restraints, each ADR-0115's `:93` amendment applied
    // here rather than routed around:
    //   • DIM, not a warning. That paragraph excluded the dev-admin seed from
    //     the `OS_ALLOW_DEV_PLUGIN` hazard set because "a warning about a
    //     non-event spends the attention the real ones need". The exclusion is
    //     KEPT, not overturned: these lines print only inside
    //     `if (opts.seededAdmin)` — i.e. only when the seed actually fired and
    //     the operator is holding the credential, so the subject is an event,
    //     not a non-event — and they add no new line where there was none,
    //     they finish a line already printed. A yellow `⚠` here would spend
    //     precisely the attention that paragraph is protecting.
    //   • It names a REACHABLE route. The same paragraph's rule is that a
    //     degraded state must be branded "where an operator looks"; a route
    //     that 404s would be that defect wearing the fix's clothes.
    //     `Setup → Users` is `SETUP_APP` (`requiredPermissions:
    //     ['setup.access']`, which this account holds) → the `nav_users`
    //     contribution (`sys_user`, ungated), whose detail page carries the
    //     "Permission Sets" related list (its New grants a set). Pinned against those
    //     declarations in `format.server-ready-dev-admin-audience.test.ts`, so
    //     a rename there cannot leave this sentence pointing at nothing.
    //   • It changes no seed. What the first run CREATES is a product-shape
    //     decision and stays exactly as it was; only the banner's words move.
    console.error(chalk.dim('      platform admin — Setup, Studio and every record, but NO app-declared capability, so'));
    console.error(chalk.dim('      an app that gates navigation on requiredPermissions may show it an empty menu; grant'));
    console.error(chalk.dim('      it a permission set under Setup → Users, or sign in as an account your app seeds'));
  }
  // [#17556 — commit 24d622b94] What the APPLICATION says about signing in — suggestion 1 of
  // its parent card, the half `packages/cli` structurally could not write for itself.
  //
  // The block above describes the account the PLATFORM seeded; it is complete
  // about that account and silent about every other, because the platform does
  // not know an application's audiences. `devLogins` / `devHint` are the
  // application's own answer, and they are rendered here — AFTER the seeded
  // credential, never in place of it. An application-controlled key that could
  // suppress the platform's own disclosure would let an app hide a live
  // credential the operator was just handed.
  //
  // ⚠️ Three restraints, each one a decision rather than a default:
  //   • DEV ONLY. Gated on `opts.isDev` — `--dev` or
  //     `NODE_ENV=development`, the same condition family that lets
  //     `maybeSeedDevAdmin` fire at all. A production boot renders
  //     byte-identically to one declaring nothing, so ADR-0115's
  //     attention-budget rule is untouched on the path it was written about.
  //   • SCRUBBED. These strings are author-controlled and land on a TTY. A
  //     terminal reads control bytes as instructions, so a hint carrying an
  //     escape sequence could erase the lines above it or repaint a forged
  //     `🔑 Dev admin` row — the banner would then be lying on the
  //     application's behalf. `bannerSafe` replaces every C0/C1 byte,
  //     newlines included, so an entry can occupy exactly the rows it is
  //     given.
  //   • DECLARING IS NOT SEEDING. The wording says the application declared
  //     these, because that is all a declaration does: nothing here creates an
  //     account, and an entry naming an account no fixture seeds prints a
  //     credential that will not work. Saying "declared by this app" keeps the
  //     failure legible instead of making the platform look broken.
  const appLogins = (opts.devLogins ?? []).filter((entry) => typeof entry?.email === 'string' && entry.email.length > 0);
  if (opts.isDev && appLogins.length > 0) {
    console.error('');
    console.error(
      chalk.green('  👥') + chalk.bold('  App logins: ') +
      chalk.dim(`${appLogins.length} declared by this app`),
    );
    for (const entry of appLogins) {
      const credential = entry.password
        ? `${bannerSafe(entry.email)} / ${bannerSafe(entry.password)}`
        : bannerSafe(entry.email);
      const label = entry.label ? `${bannerSafe(entry.label)} — ` : '';
      console.error(chalk.dim('      ' + label) + chalk.bold.green(credential));
    }
    console.error(chalk.dim('      declared in this app\'s `devLogins` · dev only — the platform seeded none of them'));
  }
  if (opts.isDev && typeof opts.devHint === 'string' && opts.devHint.trim().length > 0) {
    console.error('');
    console.error(
      chalk.green('  💡') + chalk.bold('  App hint:   ') +
      chalk.dim(bannerSafe(opts.devHint.trim())),
    );
  }
  console.error('');
  // #8978 — name what actually booted, never a file that was not read.
  // `artifactSource` (OS_ARTIFACT_URL) wins when present, then `bundleSource`
  // (a config boot whose app came from a compiled artifact, #21501); a caller
  // with none of them (the other artifact-fallback paths) gets no row at all
  // rather than a fabricated or nonexistent one.
  if (opts.artifactSource) {
    console.error(chalk.dim(`  Artifact: ${opts.artifactSource} (OS_ARTIFACT_URL)`));
  } else if (opts.bundleSource) {
    console.error(chalk.dim(`  Artifact: ${opts.bundleSource}`));
  } else if (opts.configFile) {
    console.error(chalk.dim(`  Config:  ${opts.configFile}`));
  }
  console.error(chalk.dim(`  Mode:    ${opts.isDev ? 'development' : 'production'}`));
  if (opts.driverLabel) {
    const dbInfo = opts.databaseUrl ? `${opts.driverLabel}  ${chalk.dim('→')} ${opts.databaseUrl}` : opts.driverLabel;
    console.error(chalk.dim(`  Driver:  ${dbInfo}`));
  }
  // [ADR-0105 D1] Print the posture verbatim — see `tenancyPosture` above for
  // why this is not a boolean and why it must be the resolver's answer.
  if (opts.tenancyPosture !== undefined) {
    console.error(chalk.dim(`  Tenancy: ${opts.tenancyPosture}`));
  }
  console.error(chalk.dim(`  Plugins: ${opts.pluginCount} loaded`));
  if (opts.pluginNames && opts.pluginNames.length > 0) {
    console.error(chalk.dim(`           ${opts.pluginNames.join(', ')}`));
  }
  if (opts.installedPluginsRefused && opts.installedPluginsRefused > 0) {
    const n = opts.installedPluginsRefused;
    console.error(chalk.yellow(`  ⚠ ${n} installed plugin${n === 1 ? ' was' : 's were'} refused and not loaded (the ✗ lines above say why)`));
  }
  // [#22073] Print-once: every banner section that RESTATES a boot-phase logger
  // record hands back the record it restated, at the moment it prints its own
  // line, and `printBootDiagnostics` withholds exactly those. See
  // {@link BootDiagnosticsReplayOptions.restatedAbove} for the rule.
  const restatedAbove: string[] = [];
  if (opts.automation) restatedAbove.push(...printAutomationSummary(opts.automation));
  if (opts.seeds) printSeedSummary(opts.seeds);
  // #17329 — AFTER the settled summary, never instead of it: a bundle with two
  // config apps can have one finished (a real `Seeds:` row) and one still
  // writing, and reporting only the first is the omission this closes.
  if (opts.seedSettlement) printSeedsStillWriting(opts.seedSettlement);
  if (opts.bootDiagnostics) printBootDiagnostics(opts.bootDiagnostics, { restatedAbove });
  console.error('');
  console.error(chalk.dim('  Press Ctrl+C to stop'));
  console.error('');
}

/** Boot-phase logger records held back by the boot-quiet window (#4012). */
export interface BootDiagnostics {
  /** Retained records, in emission order, exactly as the logger rendered them. */
  lines: string[];
  /** Records dropped because the capture buffer filled. */
  dropped?: number;
}

/**
 * How {@link printBootDiagnostics} replays when the banner has already spoken
 * (#22073).
 */
export interface BootDiagnosticsReplayOptions {
  /**
   * The print-once rule: a boot warning prints in the banner list OR in *Boot
   * diagnostics*, never both.
   *
   * Each entry is the identifying text of ONE logger record a banner section
   * restated — handed back by that section at the moment it printed its own
   * line (today only `printAutomationSummary`, for the
   * `@objectstack/service-automation` bootstrap audit it summarises). A
   * replayed record containing one is withheld here; every other record
   * prints, exactly once, as before.
   *
   * So a NEW boot warning stays single without anyone touching this code: a
   * `logger.warn` that no banner section restates is never matched and replays
   * once, and a banner line that is not also a logger record has nothing to
   * withhold. A banner section that starts restating a logger record must hand
   * that record back here — otherwise it prints twice, which is exactly what
   * this field ends.
   *
   * The match fails in ONE direction only: a record the claim does not
   * recognise (a reworded producer, an escaped character in a JSON-format
   * record) is printed, never dropped. A doubled line is noise; a dropped one
   * would be a silent diagnostic. Empty or absent ⇒ every line replays — the
   * failed-boot and migrate-and-exit paths in `serve`, which print no banner,
   * pass nothing.
   */
  restatedAbove?: readonly string[];
}

/**
 * One class of boot diagnostic that needs the AUTHOR's hand (#22160) — a
 * record whose producer names a fix the author applies in their own project.
 */
interface ActionableBootClass {
  /**
   * The identifying text of the producer's record, matched the way
   * {@link BootDiagnosticsReplayOptions.restatedAbove} matches: a substring of
   * the record, ANSI stripped.
   */
  record: string;
  /** The key the producer lists the record's subjects under, in its structured tail. */
  subjectsKey: string;
}

/**
 * The CLOSED set of boot diagnostics *Boot diagnostics* highlights as needing
 * the author's attention (#22160), each printed once with its one-line fix.
 * Every other record is informational: printed once, dim, as before.
 *
 * Closed on purpose, the same way {@link printAutomationSummary}'s class
 * table is: a free-text guess at which warning "sounds actionable" would
 * promote whatever a producer happened to phrase as advice, and a new logger
 * metadata key every producer adopts is a cross-package contract this printer
 * does not own. A class joins by a row here, with a pin that boots its REAL
 * producer (`format.boot-warning-classes.test.ts`).
 *
 * The fix is DERIVED, never hand-copied, as `leadSentence` derives a flow
 * reason's short form: each producer listed here writes its record as
 * `STATEMENT; FIX`, so the banner prints the statement with its subjects on
 * one highlighted line and the producer's own fix under it. A producer that
 * stops writing a `;` still prints highlighted, whole, with no separate fix
 * line — never dropped, never demoted to informational by a rewording that
 * keeps the identifying text.
 */
const ACTIONABLE_BOOT_CLASSES: readonly ActionableBootClass[] = [
  {
    // `@objectstack/objectql` `runActionGovernanceInventory` (ADR-0110 D5): a
    // declared `script` action that no handler serves — a dead button.
    record: '[action-governance] declared script actions with NO handler',
    subjectsKey: 'actions',
  },
];

/**
 * The structured tail `ObjectLogger` appends to a record — `JSON.stringify` of
 * its context — located and parsed, or `undefined` when the record carries
 * none.
 *
 * Every rendering ends with it: pretty `… message {"ctx":1}`, text
 * `… | message | {"ctx":1}`, and a JSON-format record IS one object, so its
 * tail starts at 0 and spans the whole record. Located as the LEFTMOST `{` at
 * the start of the line or after a space from which the rest of the line
 * parses as ONE JSON object. A brace inside the message cannot win that race
 * while a tail follows it (`{…} more {…}` is not one object); a message that
 * itself ends in a JSON object and carries no tail is read as that object,
 * which is the record's structured content either way.
 */
function structuredTail(text: string): { start: number; value: Record<string, unknown> } | undefined {
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    if (i > 0 && text[i - 1] !== ' ') continue;
    try {
      const value: unknown = JSON.parse(text.slice(i));
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        return { start: i, value: value as Record<string, unknown> };
      }
    } catch {
      // Not the tail — a brace inside the message. Keep looking.
    }
  }
  return undefined;
}

/** A V8 stack trace: a first line, then `at` frames on lines of their own. */
const STACK_TRACE = /\n\s*at\s/;

/**
 * `value` with every `stack` property that holds a stack trace removed, at any
 * depth, and how many were removed (#22160).
 *
 * `ObjectLogger` serializes a logged error as `error: { message, stack }`, and
 * the engine's write doors rebuild the same pair for `warn`
 * (`writeFailureLogMeta`), so a failed insert reaches the banner carrying ten
 * knex frames. Only a `stack` whose value IS a trace goes: a `stack` key that
 * names something (a stack id, a config name) stays, and `message` always
 * stays.
 */
function withoutStackTraces(value: unknown): { value: unknown; removed: number } {
  if (Array.isArray(value)) {
    let removed = 0;
    const items = value.map((item) => {
      const r = withoutStackTraces(item);
      removed += r.removed;
      return r.value;
    });
    return { value: items, removed };
  }
  if (value !== null && typeof value === 'object') {
    let removed = 0;
    // Null prototype: a parsed `__proto__` key stays an own property.
    const kept: Record<string, unknown> = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      if (key === 'stack' && typeof item === 'string' && STACK_TRACE.test(item)) {
        removed += 1;
        continue;
      }
      const r = withoutStackTraces(item);
      removed += r.removed;
      kept[key] = r.value;
    }
    return { value: kept, removed };
  }
  return { value, removed: 0 };
}

/**
 * One captured record as the default banner prints it: its structured tail
 * re-serialized without its stack traces (#22160). A record that carries none
 * comes back byte-identical.
 */
function recordWithoutStacks(line: string): { line: string; removed: number } {
  const tail = structuredTail(line);
  if (!tail) return { line, removed: 0 };
  const stripped = withoutStackTraces(tail.value);
  if (stripped.removed === 0) return { line, removed: 0 };
  return { line: line.slice(0, tail.start) + JSON.stringify(stripped.value), removed: stripped.removed };
}

/**
 * The highlighted form of a record in {@link ACTIONABLE_BOOT_CLASSES}, or
 * `undefined` when the record is in no class (#22160).
 */
function actionableRecord(line: string): { statement: string; fix?: string } | undefined {
  const text = stripAnsi(line);
  const cls = ACTIONABLE_BOOT_CLASSES.find((c) => text.includes(c.record));
  if (!cls) return undefined;
  const tail = structuredTail(text);
  const message =
    tail && tail.start === 0 && typeof tail.value.msg === 'string'
      ? tail.value.msg // a JSON-format record: the message is a field
      : text.slice(text.indexOf(cls.record), tail ? tail.start : text.length).replace(/\s*\|?\s*$/, '');
  const raw = tail?.value[cls.subjectsKey];
  const subjects = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
  const at = message.indexOf('; ');
  const head = at === -1 ? message : message.slice(0, at);
  // Parsed out of JSON, these are unescaped again — and the subjects are names
  // an author wrote — so they pass through the banner's control-byte scrub.
  return {
    statement: bannerSafe(subjects.length > 0 ? `${head}: ${subjects.join(', ')}` : head),
    ...(at === -1 ? {} : { fix: bannerSafe(message.slice(at + 2).trim()) }),
  };
}

/**
 * Replay what the boot-quiet stdout window held back (#4012).
 *
 * `serve` blanks stdout while the kernel boots so the banner is readable, and
 * `ObjectLogger` sends `warn` to stdout — so for as long as that window simply
 * discarded its bytes, no plugin's boot-phase warning could reach a terminal on
 * either `os dev` or `os serve`, at any `--log-level`. Data-phase logging was
 * unaffected, which is why the hole stayed invisible: the stream looked alive.
 *
 * Quiet when a boot had nothing to say. Printed from the banner on a healthy
 * boot and directly from serve's error path on a failed one — a boot that dies
 * is exactly when its warnings matter most.
 *
 * [#22073] Print-once: from the banner it withholds the records a banner
 * section already restated (`options.restatedAbove`), and its header counts
 * them separately, so no warning appears in both places.
 *
 * [#22160] The dev-mode noise budget, the printer's half of it:
 *   - a record in {@link ACTIONABLE_BOOT_CLASSES} prints FIRST, once,
 *     highlighted, with its one-line fix under it — the line the author must
 *     act on no longer looks like the ones they may ignore;
 *   - the header counts the two apart: `1 needs your attention · 3
 *     informational`. With nothing actionable it says only how many are
 *     informational, under an `ℹ`, not an alarm — unless the capture buffer
 *     dropped records, which this printer has not read and so cannot call
 *     informational;
 *   - a record's stack trace is withheld and counted. It is not lost: at
 *     `--log-level debug` (and `info`) `serve` never opens the quiet window
 *     (`isVerboseBootLevel`), so the same record streams live as the logger
 *     rendered it, stack included — which is where the hint line sends the
 *     reader.
 * The LEVEL each producer logs at is the producer's own; this printer
 * relabels nothing it captured, and an informational record still prints with
 * the level its producer gave it.
 *
 * Replayed to **stderr** (#7915) — these are the kernel's own diagnostics, held
 * back and re-emitted, so they land where every other `serve` diagnostic does.
 */
export function printBootDiagnostics(diagnostics: BootDiagnostics, options: BootDiagnosticsReplayOptions = {}) {
  const { lines, dropped = 0 } = diagnostics;
  const restated = options.restatedAbove ?? [];
  const isRestated = (line: string): boolean => {
    if (restated.length === 0) return false;
    const text = stripAnsi(line);
    return restated.some((record) => text.includes(record));
  };
  const shown = lines.filter((line) => !isRestated(line));
  const listedAbove = lines.length - shown.length;
  if (shown.length === 0 && dropped === 0) return;

  const actionable: Array<{ statement: string; fix?: string }> = [];
  const informational: string[] = [];
  let stacksWithheld = 0;
  for (const line of shown) {
    const highlighted = actionableRecord(line);
    if (highlighted) {
      actionable.push(highlighted);
      continue;
    }
    const printed = recordWithoutStacks(line);
    stacksWithheld += printed.removed;
    informational.push(printed.line);
  }

  const needs = actionable.length;
  const counts = [
    ...(needs > 0 ? [`${needs} need${needs === 1 ? 's' : ''} your attention`] : []),
    ...(informational.length > 0 || needs === 0 ? [`${informational.length} informational`] : []),
  ].join(' · ');
  const header =
    `Boot diagnostics — ${counts}` + `${listedAbove > 0 ? ` (${listedAbove} more already listed above)` : ''}:`;
  console.error('');
  console.error(needs > 0 || dropped > 0 ? chalk.yellow(`  ⚠ ${header}`) : chalk.blue(`  ℹ ${header}`));
  for (const record of actionable) {
    console.error(chalk.bold.yellow(`    ⚠ ${record.statement}`));
    if (record.fix) console.error(chalk.cyan(`      fix: ${record.fix}`));
  }
  for (const line of informational) console.error(chalk.dim(`    ${line}`));
  if (dropped > 0) {
    console.error(chalk.dim(`    …and ${dropped} more (capture buffer full)`));
  }
  console.error(
    chalk.dim(
      stacksWithheld > 0
        ? `    ${stacksWithheld} stack trace${stacksWithheld === 1 ? '' : 's'} withheld — ` +
            'run with --log-level debug to watch the boot stream live, stacks included'
        : '    run with --log-level debug to watch the boot stream live',
    ),
  );
}

/**
 * Name one flow body the way an operator can act on it (#12028).
 *
 * Deliberately worded to match `@objectstack/service-automation`'s own
 * bootstrap warning for the same event, so an operator who sees both at
 * `--log-level info` reads one story rather than two. `packageId` is optional
 * on the engine's contender shape, so both halves have a defined answer here
 * instead of interpolating an absent id into the sentence.
 */
function describeFlowBody(c: { source: 'package' | 'runtime'; packageId?: string }): string {
  if (c.source !== 'package') return 'a runtime-authored row (sys_metadata)';
  return c.packageId ? `package '${c.packageId}'` : 'a code-shipped package (id unknown)';
}

/**
 * The banner's short form of one unbound-flow reason (#22073): its FIRST
 * SENTENCE, trailing period dropped.
 *
 * Derived, never hand-copied: the engine owns every reason sentence
 * (`describeUnboundReason` in `@objectstack/service-automation`, and for the
 * deployment policy `scheduledWorkDisabledReason` in `@objectstack/types`), and
 * a second, banner-side wording of any of them would be free to drift from it.
 * The reasons are written cause-first, so the first sentence carries the cause
 * and the switch it names — for the deployment policy, `disabled by deployment
 * policy — … (OS_AUTOMATION_SCHEDULED_WORK_ENABLED is set to an off value), so
 * no time trigger arms …`. What follows it (that this is not a binding failure,
 * how to switch it on) is the long explanation, and it prints at
 * `--log-level debug`: the boot stream is live there, and it carries
 * `@objectstack/service-automation`'s per-flow bootstrap warning, which keeps
 * the whole reason. A reason that is one sentence already (a missing trigger,
 * a binding failure, a declined subflow) comes back whole.
 *
 * A sentence ends at a period followed by whitespace and a capital — so
 * `e.g. foo`, `@objectstack/trigger-*` and `17.7.0` do not cut one short.
 */
function leadSentence(reason: string): string {
  const text = reason.trim();
  const end = /\.\s+(?=[A-Z])/.exec(text);
  return (end ? text.slice(0, end.index) : text).replace(/\.$/, '');
}

/**
 * Group the binding audit into one warning class per (trigger type, reason)
 * (#22073), each with its flows in audit order, classes in first-seen order.
 *
 * Keyed on the WHOLE reason, not its short form: two reasons that share a
 * first sentence are still two facts, and a real binding failure keeps its own
 * line beside the deployment-policy one.
 */
function unboundFlowClasses(
  unbound: AutomationReadySummary['unbound'],
): Array<{ triggerType: string; reason: string; flowNames: string[] }> {
  const classes = new Map<string, { triggerType: string; reason: string; flowNames: string[] }>();
  for (const u of unbound) {
    const key = JSON.stringify([u.triggerType, u.reason]);
    let entry = classes.get(key);
    if (!entry) {
      entry = { triggerType: u.triggerType, reason: u.reason, flowNames: [] };
      classes.set(key, entry);
    }
    entry.flowNames.push(u.flowName);
  }
  return [...classes.values()];
}

/**
 * Whether one unbound-flow class is the deployment's scheduled-work switch
 * (#22255) — flows refused because the deployment turned package-authored
 * scheduled work OFF. That is an expected degradation, so its class line
 * prints dim under `ℹ`, the way the maintainer's noise budget asks for one
 * (「预期中的降级记 info」); every other class is the author's to fix and keeps
 * its yellow `⚠`.
 *
 * Judged by IDENTITY with the producer's sentence, ⛔ never by its words. The
 * engine records `scheduledWorkDisabledReason(policy)` of the reading that
 * refused, and for a switch set to an off value that is
 * `SCHEDULED_WORK_DISABLED_REASON` byte for byte. So equality is exact in both
 * directions:
 *
 *  - a binding failure, a missing trigger, or any reason that merely QUOTES the
 *    policy's words is not equal, and keeps `⚠`;
 *  - a reworded producer is not equal either, and drifts back to `⚠` — the
 *    loud direction. A substring or pattern match would drift the other way,
 *    dimming a real failure that happened to share a phrase.
 *
 * A host-injected per-kernel policy carrying its OWN `hostDisabledReason` is
 * not this class: its sentence is the host's, and the printer cannot know it —
 * it keeps `⚠`, as before. Neither is a switch holding a value nobody
 * recognizes: it is off without anybody having said so, and it has a sentence of
 * its own.
 *
 * Not `scheduledWorkDisabledReason(resolveScheduledWorkPolicy())`: the resolver
 * throws on an unrecognised `OS_TENANCY_POSTURE` — a printer must not.
 */
function isDeploymentPolicyClass(reason: string): boolean {
  return reason === SCHEDULED_WORK_DISABLED_REASON;
}

/**
 * One-glance answer to "did my flows actually arm?" — the question the
 * boot-quiet stdout window otherwise makes unanswerable (the engine's own
 * bind/registration logs are swallowed during startup).
 *
 * Returns the boot-phase logger records it RESTATED (#22073), for
 * {@link BootDiagnosticsReplayOptions.restatedAbove}: the identifying text of
 * `@objectstack/service-automation`'s `kernel:bootstrapped` audit warning for
 * each flow this banner names as NOT bound or as shadowed. Each is handed back
 * where its banner line prints, so a line that does not print claims nothing.
 */
function printAutomationSummary(a: AutomationReadySummary): string[] {
  const restated: string[] = [];
  if (!a.enabled) {
    if (a.declaredFlowCount > 0) {
      console.error(
        chalk.yellow(
          `  ⚠ Flows:   ${a.declaredFlowCount} flow(s) declared but the automation engine is not enabled — ` +
          `they will never run. Add requires: ['automation', 'triggers'] to objectstack.config.ts`,
        ),
      );
    }
    return restated;
  }
  // [#29059] Declared flows the engine refused at registration, beside the
  // declared count. Boot continued either way; this only says so. The
  // engine's per-flow reason stays where it is, under Boot diagnostics.
  const printRefused = (): void => {
    if (a.refusedCount === 0) return;
    console.error(
      chalk.yellow(
        `  ⚠ Flows:   ${a.declaredFlowCount} flow(s) declared, ${a.refusedCount} refused at registration — ` +
        `refused flows never run; each one's reason is under Boot diagnostics ('failed to register flow')`,
      ),
    );
  };
  // A boot whose every declared flow was refused registers none: it prints
  // the refused line alone rather than no Flows line at all.
  if (a.flowCount === 0) {
    printRefused();
    return restated;
  }

  const parts = [`${a.flowCount} flow(s)`, `${a.boundCount} bound to triggers`];
  if (a.triggerTypes.length > 0) parts.push(`(${a.triggerTypes.join(', ')})`);
  if (a.draftCount > 0) parts.push(`· ${a.draftCount} draft`);
  console.error(chalk.dim(`  Flows:   ${parts.join(' ')}`));
  printRefused();

  // #12028 — printed FIRST among the warnings because it re-reads every line
  // above it: the counts describe the ARMED bodies only, so when a name is
  // contested "3 flow(s), 3 bound" is true of a set that does not include the
  // definition the operator just edited.
  for (const s of a.shadowed) {
    console.error(
      chalk.yellow(
        `  ⚠ flow '${s.flowName}' is claimed by ${s.shadowedCount + 1} definitions — ` +
        `${describeFlowBody(s.armed)} is ARMED, ${s.shadowedCount} shadowed ` +
        `(ADR-0005 overlay precedence; only the armed definition dispatches)`,
      ),
    );
    // The engine's bootstrap restatement of the same receipt. Its pull-time
    // `Flow name collision: …` warning is a different record — it says WHICH
    // rule armed the body — and keeps its place in Boot diagnostics.
    restated.push(`[Automation] flow '${s.flowName}' is claimed by ${s.shadowedCount + 1} definitions`);
  }
  // [#22073] One line per warning class — (trigger type, reason) — with its
  // flows listed, instead of one ~600-character line per flow. An app with
  // eight package-authored scheduled flows on a deployment with scheduled work
  // off used to print the same paragraph eight times here and eight more in
  // Boot diagnostics; it now prints one line.
  //
  // [#22255] Only the glyph and color depend on the class: the deployment's
  // scheduled-work switch is information (dim `ℹ`), every other reason a
  // warning (yellow `⚠`). Text, order and the records handed back are the same
  // for both.
  let shortened = false;
  for (const c of unboundFlowClasses(a.unbound)) {
    const n = c.flowNames.length;
    const short = leadSentence(c.reason);
    if (short !== c.reason.trim().replace(/\.$/, '')) shortened = true;
    const expected = isDeploymentPolicyClass(c.reason);
    const line =
      `  ${expected ? 'ℹ' : '⚠'} ${n} flow${n === 1 ? ' declares' : 's declare'} a '${c.triggerType}' trigger but ` +
      `${n === 1 ? 'is' : 'are'} NOT bound — ${short}: ${c.flowNames.join(', ')}`;
    console.error(expected ? chalk.dim(line) : chalk.yellow(line));
    for (const flowName of c.flowNames) {
      restated.push(`[Automation] flow '${flowName}' declares a '${c.triggerType}' trigger but is NOT bound`);
    }
  }
  if (shortened) {
    console.error(chalk.dim("      reasons cut to their first sentence — --log-level debug prints each flow's full reason"));
  }
  for (const u of a.unknownObject) {
    console.error(
      chalk.yellow(
        `  ⚠ flow '${u.flowName}' targets unknown object '${u.object}' — bound, but it will never fire ` +
        `(object names match exactly; check the start node's config.objectName)`,
      ),
    );
  }
  return restated;
}

/**
 * One-glance answer to "did my seed rows actually land — from every source?"
 * (#3415/#3430). Follows printAutomationSummary's contract: quiet when
 * everything is fine, yellow with the reason when rows were dropped or a
 * marketplace package came up empty. Both config apps (AppPlugin) and
 * rehydrated/healed marketplace packages contribute, e.g.
 *
 *   Seeds:   showcase 162 rows · hotcrm(marketplace) 157 ok / 5 errors ⚠
 *
 * A fixture contradiction (seed status vs a state_machine's initialStates), a
 * row-level lookup failure, or a marketplace package that healed onto a fresh
 * DB with zero rows must never pass silently again.
 */
function printSeedSummary(sources: SeedSourceSummary[]) {
  // A seed the host switched off is an answer, not a problem: dim, and without
  // this row the banner would read like an app that declares no seed.
  for (const samplesOnly of [false, true]) {
    const notLoaded = sources.filter((s) => s.notLoadedBy && Boolean(s.onlySamplesNotLoaded) === samplesOnly);
    if (notLoaded.length === 0) continue;
    const settings = [...new Set(notLoaded.map((s) => s.notLoadedBy))].join(', ');
    console.error(chalk.dim(`  Seeds:   ${samplesOnly ? 'sample data ' : ''}not loaded, ${settings} is set (${notLoaded.map((s) => s.source).join(', ')})`));
  }
  const summary = seedSummaryLine(sources);
  if (!summary) return;
  if (summary.anyProblem) {
    console.error(chalk.yellow(`  ⚠ Seeds:   ${summary.line}`));
    console.error(chalk.dim('      run with OS_LOG_LEVEL=info to see each dropped record'));
    return;
  }
  console.error(chalk.dim(`  Seeds:   ${summary.line}`));
}

/**
 * The text of a `Seeds:` row — one fragment per source that touched rows or
 * had a problem — and whether any source had one. `undefined` when no source
 * is worth a fragment.
 */
function seedSummaryLine(sources: readonly SeedSourceSummary[]): { line: string; anyProblem: boolean } | undefined {
  const shown = sources.filter((s) => {
    // Empty installs and rejections are ALWAYS shown (they're the whole point);
    // a source that touched no rows and had no problem is noise — drop it.
    if (s.emptyInstall || s.rejected > 0 || (s.droppedRefs ?? 0) > 0) return true;
    return s.inserted + s.updated + s.skipped > 0;
  });
  if (shown.length === 0) return;

  const anyProblem = shown.some((s) => s.rejected > 0 || (s.droppedRefs ?? 0) > 0 || s.emptyInstall);

  const fragment = (s: SeedSourceSummary): string => {
    const label = s.marketplace ? `${s.source}(marketplace)` : s.source;
    if (s.emptyInstall) return `${label} installed but 0 rows ⚠`;
    const ok = s.inserted + s.updated + s.skipped;
    // A dropped reference leaves the row in place, so it never shows up in the
    // row counts — name it separately or the line reads clean over a severed
    // association (#3932).
    const dropped = s.droppedRefs ?? 0;
    const lostLinks = dropped > 0 ? ` / ${dropped} lost link${dropped === 1 ? '' : 's'}` : '';
    if (s.rejected > 0) {
      return `${label} ${ok} ok / ${s.rejected} error${s.rejected === 1 ? '' : 's'}${lostLinks} ⚠`;
    }
    if (dropped > 0) return `${label} ${ok} ok${lostLinks} ⚠`;
    return `${label} ${ok} rows${s.healed ? ' (healed on fresh db)' : ''}`;
  };

  return { line: shown.map(fragment).join(' · '), anyProblem };
}

/**
 * The seed result the banner promised, printed once when the seed settles
 * after it (#33233).
 *
 * When the banner printed `⚠ Seeds:   pending`, it also said "seeding continues
 * in the background; its result prints after this banner". Before this line
 * existed, nothing printed on a clean seed: the seeder's own completion lines
 * are `info`, under the default `warn` level, so the promise was kept only when
 * the seed failed loudly. Printed with `console.error` like the banner rows, so
 * no log level can hide it, and as ONE line: the problems the seed hit were
 * already logged at `warn` as they happened.
 *
 * `sources` is the same per-source summary the banner's `Seeds:` row renders.
 * Empty means every source settled without recording an outcome (the seeder's
 * basic-insert fallback records none).
 */
export function printSeedResultAfterBanner(sources: readonly SeedSourceSummary[]): void {
  const summary = seedSummaryLine(sources);
  if (!summary) {
    console.error(chalk.dim('  Seeds:   settled — no rows reported'));
    return;
  }
  if (summary.anyProblem) {
    console.error(chalk.yellow(`  ⚠ Seeds:   settled — ${summary.line}`));
    return;
  }
  console.error(chalk.dim(`  Seeds:   settled — ${summary.line}`));
}

/**
 * Say that seeding is still running, when it is (#17329).
 *
 * ## The transcript this repairs
 *
 * `printSeedSummary` above can only render sources that FINISHED — the
 * `seed-summary` service is written by `recordSeedOutcome`, which the seeder
 * calls at the end of a load. Past the inline seed budget (`AppPlugin` races it
 * against `OS_INLINE_SEED_BUDGET_MS`, default 8s, then detaches the rest) the
 * load has not finished when the banner prints, so there is nothing to read and
 * the row simply does not appear. Measured on one showcase boot at
 * `OS_INLINE_SEED_BUDGET_MS=1`: a probe read `{"pending":1,"inFlight":1}` at
 * banner time, and the transcript carried **zero** `Seeds:` rows — identical,
 * byte for byte, to an app that declares no seeds. Eighty-two seconds later
 * that same boot emitted 120 `ERROR` lines.
 *
 * So the row's absence was carrying a claim ("seeding is not part of this
 * boot") that the boot went on to contradict. This says *pending* instead.
 *
 * ## Why suppressed sources are named rather than counted as pending
 *
 * A multi-tenant or `skipSeedData` boot keeps `pending > 0` for the life of the
 * process ON PURPOSE — those rows are written per organization later, or not at
 * all. Rendering that as "still writing" would promise a completion that is
 * never coming, which is the same defect pointed the other way. `inFlight` is
 * the only half that means work is outstanding; `suppressed` gets its own
 * sentence saying nothing further is due.
 */
function printSeedsStillWriting(settlement: SeedSettlementSnapshot) {
  const { inFlight, suppressed } = settlement;

  if (inFlight > 0) {
    const n = `${inFlight} source${inFlight === 1 ? '' : 's'}`;
    console.error(chalk.yellow(`  ⚠ Seeds:   pending — ${n} still writing`));
    // The line the ruling asks for in as many words: the banner is not the end
    // of this boot's output, and a reader at `Press Ctrl+C to stop` needs to
    // know that before the wall arrives rather than after.
    console.error(chalk.dim('      seeding continues in the background; its result prints after this banner'));
  }

  if (suppressed.length > 0) {
    // Deduplicated: two config apps suppressed for the same cause is one fact
    // about this deployment, not two.
    const reasons = [...new Set(suppressed)].join(', ');
    console.error(chalk.dim(`  Seeds:   not run this boot (${reasons})`));
  }
}

export function printMetadataStats(stats: MetadataStats) {
  const sections: Array<{
    label: string;
    items: Array<[string, number]>;
    /**
     * The item(s) to force-print when EVERY item in the section is `0`.
     *
     * Before commit ff5733e03, a section whose every item is `0` vanished from the
     * summary entirely, and that reads as "this summary does not report on
     * this section" rather than "this project has none of it" — exactly the
     * same output for a newcomer's freshly scaffolded project (intentionally
     * zero apps) and for a summary that simply never covers UI. That commit
     * measured the drop only through `UI:` and triage ruled narrowly on that
     * row, so the mechanism landed opt-in and `Data:`/`Logic:`/`Security:`
     * kept dropping.
     *
     * Commit 0d4bd93e7 measured the same drop on the other three rows, against the real
     * CLI (`bin/run-dev.js validate`, `NO_COLOR=1`): on a stack with one
     * object, two fields and nothing else the entire summary was
     *
     *     Data: 1 Objects  2 Fields
     *     UI: 0 Apps
     *
     * with no `Logic:` and no `Security:` line present at all; on a stack that
     * also declares no objects it was the single line `UI: 0 Apps`. Both
     * exited `0`. Triage generalised commit ff5733e03's principle — a summary section is
     * NEVER silently dropped; every section prints its zero state — so this is
     * no longer opt-in. The field is REQUIRED and typed non-empty, and that
     * typing is the enforcement: a section added to this array later cannot
     * compile without naming what it prints at zero, so the dropped-row defect
     * cannot be reintroduced one section at a time.
     *
     * Most sections name the single item carrying that section's signal
     * (`Apps` for `UI:` — the shipped shape). `Security:` names both of its
     * items; the rationale sits at its entry below.
     */
    zeroFallback: [string, ...string[]];
    /**
     * How this section's surviving items become the printed line.
     *
     * Omitted by every section that renders the shape commit ff5733e03 shipped —
     * `<count> <Item>` with the count in white and the item name dim, joined
     * by two spaces (`Data: 1 Objects  2 Fields`). `Runtime:` is the one row
     * that has never rendered that way and still does not: it prints
     * `2 plugins, 1 devPlugins`, comma-joined and fully dim, with lowercase
     * item names. That difference is pre-existing shipped output and commit 05181e8cc
     * deliberately did NOT change it — the ruling was about the row's
     * PRESENCE at zero, not its typography, and rewriting a user-visible row's
     * look while fixing its zero state would be an unruled widening.
     *
     * This hook is what let `Runtime:` join the array (see its entry) instead
     * of getting a second, parallel no-silent-drop mechanism bolted on beside
     * the loop. One row's formatting is data on the row; the "never dropped"
     * guarantee stays single-sourced in the loop below.
     */
    render?: (shown: Array<[string, number]>) => string;
  }> = [
    {
      label: 'Data',
      items: [
        ['Objects', stats.objects],
        ['Fields', stats.fields],
        ['Picklists', stats.picklists],
        ['Extensions', stats.objectExtensions],
        ['Datasources', stats.datasources],
      ],
      // `Objects` is the section's signal: a stack with no objects has no data
      // model at all, which `validate` already warns about separately.
      zeroFallback: ['Objects'],
    },
    {
      label: 'UI',
      items: [
        ['Apps', stats.apps],
        ['Views', stats.views],
        ['Pages', stats.pages],
        ['Dashboards', stats.dashboards],
        ['Reports', stats.reports],
        ['Actions', stats.actions],
      ],
      // The shape commit ff5733e03 shipped: `UI: 0 Apps`. Unchanged.
      zeroFallback: ['Apps'],
    },
    {
      label: 'Logic',
      items: [
        ['Flows', stats.flows],
        ['Workflows', stats.workflows],
        ['Agents', stats.agents],
        ['APIs', stats.apis],
      ],
      // `Flows` is this section's signal the way `Apps` is `UI:`'s — the
      // primary automation primitive, and the one the boot banner's own
      // automation summary counts.
      zeroFallback: ['Flows'],
    },
    {
      label: 'Security',
      items: [
        ['Positions', stats.positions],
        ['Permissions', stats.permissions],
      ],
      // BOTH peers, deliberately. `Security:` has no single canonical signal
      // the way `UI:` has `Apps`: `Positions` and `Permissions` are
      // independently authorable, so naming one would print a zero state that
      // silently omits the other — the very "reads as never asked" defect this
      // mechanism exists to remove. Printing both keeps the zero row's item set
      // identical to its non-zero rendering, built from the same
      // `<count> <Item>` fragments and the same two-space join as `UI: 0 Apps`,
      // so it is the shipped shape rather than a second formatting concept.
      zeroFallback: ['Positions', 'Permissions'],
    },
    {
      // Until commit 05181e8cc, `Runtime:` was rendered OUTSIDE this loop, as a
      // standalone `if (stats.plugins > 0 || stats.devPlugins > 0)` after the
      // loop closed, so a stack with no plugins and no devPlugins printed no
      // `Runtime:` line at all. Same "reads as never asked, not as zero" defect
      // commits ff5733e03 and 0d4bd93e7 removed from the sections, and measured the same way
      // (`bin/run-dev.js validate`, `NO_COLOR=1`, a stack declaring nothing).
      // The maintainer ruled it in (2026-08-23): `Runtime:` renders
      // unconditionally, joining the no-silent-drop invariant.
      //
      // Folded into the array rather than fixed in place. Being outside the
      // loop was not incidental to the defect — it is why commit 0d4bd93e7's mechanism
      // could not reach this row, and a hand-rolled zero case beside the loop
      // would have been a SECOND copy of the invariant, un-enforced by the
      // `zeroFallback` typing that stops the next row from being added without
      // one. The per-item `> 0` filter this row already applied is the same
      // filter the loop applies, so the only thing that had to be carried over
      // was its fragment style — see `render` on the type above.
      label: 'Runtime',
      items: [
        ['plugins', stats.plugins],
        ['devPlugins', stats.devPlugins],
      ],
      // `plugins` is this row's signal: `devPlugins` is a dev-only overlay on
      // it, so `Runtime: 0 devPlugins` would report the narrower fact and stay
      // silent about the broader one.
      zeroFallback: ['plugins'],
      render: (shown) => chalk.dim(shown.map(([k, v]) => `${v} ${k}`).join(', ')),
    },
  ];

  /** The section shape commit ff5733e03 shipped — see `render` on the type above. */
  const countFragments = (shown: Array<[string, number]>) =>
    shown.map(([k, v]) => `${chalk.white(v)} ${chalk.dim(k)}`).join('  ');

  for (const section of sections) {
    let shown = section.items.filter(([, v]) => v > 0);
    if (shown.length === 0) {
      // Never drop the row (commits ff5733e03, 0d4bd93e7, 05181e8cc) — the row is what says
      // "this project has none of this"; its absence says nothing at all.
      shown = section.zeroFallback
        .map((key) => section.items.find(([itemKey]) => itemKey === key))
        .filter((item): item is [string, number] => item !== undefined);
      // Defensive only — zeroFallback must name real items. A bare `Security:`
      // with no counts would read worse than the drop, so this one path still
      // omits the row.
      if (shown.length === 0) continue;
    }

    const line = (section.render ?? countFragments)(shown);
    console.log(`  ${chalk.bold(section.label + ':')} ${line}`);
  }
}

// ─── Author-time advisories ─────────────────────────────────────────

/**
 * One author-time advisory, in the shape the authoring-rule registry reports
 * (`@objectstack/lint`'s `splitBySeverity(...).advisories`) and the shape
 * `os build --json` / `os validate --json` publish under `warnings`.
 *
 * Declared structurally rather than re-exported from `@objectstack/lint` so
 * this rendering helper stays a pure formatter with no rule-engine import.
 */
export interface AuthoringAdvisory {
  where: string;
  message: string;
  rule: string;
  path: string;
  hint?: string;
  /** `info` asks nothing of the author and prints under `ℹ`; anything else is a warning. */
  severity?: 'error' | 'warning' | 'info';
}

/**
 * [#22161] The pointer the `rule:` line carries for a rule with a long-form
 * explanation — an em dash, then `os explain <rule-id>` in backticks, then
 * "for <what it covers>" — or `''` for a rule without one, so the line never
 * names a command that has nothing to show.
 *
 * ⛔ The ONE place the pointer is spelled. A finding carries one verdict and
 * one fix; what the rule counts and why it exists is its explanation, which
 * `@objectstack/lint` keys by rule id and `os explain <rule-id>` prints. The
 * table is read from the `rule-explanations` entry, which imports nothing, so
 * this formatter stays free of the rule engine (see {@link AuthoringAdvisory}).
 */
export function explainPointer(rule: string): string {
  const explanation = explainRule(rule);
  return explanation ? ` — \`os explain ${rule}\` for ${explanation.covers}` : '';
}

/**
 * [#22161] The lines printed under an author-time finding's verdict line, in
 * order: `fix: <hint>` (when the finding has one) and
 * `rule: <id>  at <path>` with the {@link explainPointer}. Every text face that
 * prints a registry finding renders these through this function — the build
 * and validate advisory lists and every gating-error list — so the three
 * commands cannot print one finding three ways.
 */
export function authoringFindingDetailLines(
  f: Pick<AuthoringAdvisory, 'rule' | 'path' | 'hint'>,
): string[] {
  const lines: string[] = [];
  if (f.hint) lines.push(`fix: ${f.hint}`);
  lines.push(`rule: ${f.rule}  at ${f.path}${explainPointer(f.rule)}`);
  return lines;
}

/**
 * The pointer a truncation notice offers when — and ONLY when — the command's
 * own `--json` payload really does carry the list that was cut.
 *
 * Spelled once because the honesty of the sentence is per-SITE, not per-word.
 * `--json` publishes a different payload at every exit in every command, and
 * a notice pointing at one that omits its list is worse than a silent cut: it
 * sends the author down a path that returns the same truncated view. So each
 * call site below passes this only after its payload has been read, and the
 * sites whose list `--json` cannot carry — `os init` declares no `--json`
 * flag at all — pass `null` and state the remainder with no pointer.
 */
export const JSON_FULL_LIST_REMEDY = 're-run with --json for the full list';

/**
 * How many entries a diagnostic list renders in full before it switches to
 * the withheld-count line — the value every 50-capped render in the CLI's
 * `build` / `validate` / `init` diagnostics has always used.
 */
export const DIAGNOSTIC_PRINT_LIMIT = 50;

/**
 * Say that a rendered list was cut, and by exactly how much.
 *
 * ONE implementation of that sentence, deliberately. #11529 closed the
 * silence at the author-time advisory list; #11642 re-derived the population
 * from the DEFECT — a truncating render with no remainder line — and found
 * nine more across `compile` / `validate` / `init`. Nine copies of the
 * wording would be nine chances for them to drift apart, and the one thing a
 * reader must be able to trust is that a report which says nothing about a
 * remainder has none.
 *
 * The defect is the SILENCE, not the cap. Truncated output carrying no notice
 * is indistinguishable from complete output, so an author who reads it and
 * sees no further problems has read a list that stopped early. Hence the pair
 * this function encodes: over the cap the exact remainder is named, at or
 * under it NOTHING is printed — the absence is what makes the presence
 * informative, so both halves are pinned.
 *
 * `remedy` is a path to the complete output. It is optional, and it is the
 * caller's job to have verified it: see {@link JSON_FULL_LIST_REMEDY}.
 */
export function printTruncationNotice(options: {
  /** How many entries the list had. */
  total: number;
  /** How many of them the caller actually rendered. */
  shown: number;
  /** What the entries are, already plural — e.g. `author-time warning(s)`. */
  noun: string;
  /** A complete-output path that WORKS for this list, or `null` for none. */
  remedy?: string | null;
}): void {
  const withheld = options.total - options.shown;
  if (withheld <= 0) return;
  printWarning(
    `… and ${withheld} more ${options.noun} not shown (${options.shown} of ${options.total})` +
      (options.remedy ? ` — ${options.remedy}` : ''),
  );
}

/**
 * How many advisories `printAuthoringAdvisories` renders in full before it
 * switches to the withheld-count line. The cap itself is not the defect it
 * guards against — see below — so it keeps the value it has always had.
 */
export const AUTHORING_ADVISORY_PRINT_LIMIT = 50;

/**
 * Print author-time advisories, and — this is the point — say so when the
 * list was cut.
 *
 * #11529: `os build` printed a fixed 50 detailed entries and then stopped,
 * with nothing in the output saying the list had been truncated. Measured on
 * `objectstack-ai/hotcrm` with the published 17.1.0 CLI: two runs, 80 and then
 * 75 advisories, both printing exactly 50 entries and exactly 184 lines. The
 * summary line counted all of them (`⚠ 80 author-time warning(s) — see
 * above`) while only 50 were above, and removing five warnings made five
 * previously-unprinted ones appear — which reads as a regression caused by the
 * fix. Because the advisories are ordered by surface (pages, then views, then
 * flows), a repo whose page warnings alone exceed the cap keeps every `view`
 * and `flow` advisory permanently invisible.
 *
 * The defect is the SILENCE, not the cap. Truncated output that carries no
 * notice is not merely incomplete — it is indistinguishable from complete, so
 * an author who reads it and sees their file is clean has read a list that
 * stopped early. That is the same shape as the dropped summary rows above
 * (until commits ff5733e03, 0d4bd93e7): output that cannot distinguish "none" from "not shown".
 *
 * So the cap stays and the honesty line is added: over the limit, the exact
 * remainder is named; at or under it, no such line appears. The pointer is
 * `--json`, which already carries the whole set (`warnings: ruleAdvisories`)
 * — a complete-output path that exists today, rather than a new flag.
 *
 * Rendering for a set at or under the limit is byte-for-byte what it was.
 *
 * An `info` finding prints under `ℹ`, the sign `os validate` gives it: it asks
 * nothing of the author, so it is not a warning. The withheld rows of a list
 * that holds one are counted as findings for the same reason.
 */
export function printAuthoringAdvisories(
  advisories: readonly AuthoringAdvisory[],
  limit: number = AUTHORING_ADVISORY_PRINT_LIMIT,
  remedy: string | null = JSON_FULL_LIST_REMEDY,
): void {
  if (advisories.length === 0) return;

  for (const f of advisories.slice(0, limit)) {
    const verdict = `${f.where}: ${f.message}`;
    if (f.severity === 'info') printInfo(verdict);
    else printWarning(verdict);
    for (const line of authoringFindingDetailLines(f)) console.log(chalk.dim(`    ${line}`));
  }

  // [#11642] The notice sentence now lives in ONE place. Rendering here is
  // byte-for-byte what #11529 shipped — `printTruncationNotice` reproduces
  // the same wording from the same three numbers — and the third parameter
  // exists because `os init` renders this same advisory list with no `--json`
  // face to point at.
  printTruncationNotice({
    total: advisories.length,
    shown: Math.min(advisories.length, limit),
    noun: advisories.some((f) => f.severity === 'info')
      ? 'author-time finding(s)'
      : 'author-time warning(s)',
    remedy,
  });
}

/**
 * Errors and advisories are the SAME registry shape — `AuthoringFinding` in
 * `@objectstack/lint`, split only by `severity` — so both printers take one
 * type. The `AuthoringAdvisory` name predates the error printer below; new
 * call sites should read this alias.
 */
export type AuthoringRuleFinding = AuthoringAdvisory;

/**
 * Print the GATING author-time rule failures, and name the remainder when the
 * list was cut.
 *
 * Three commands rendered this identical three-line block inline, each behind
 * its own `.slice(0, 50)` and none of them saying so (#11642): `os build`,
 * `os validate` and `os init`'s scaffold self-test. The comment
 * `validate.ts` carries over its own block is the reason the silence matters
 * here and not only on the advisory path — "the command used to exit at the
 * first failing gate, so an author with three unrelated problems fixed them
 * in three round trips and could not see how deep the hole went". A capped
 * list with no notice restores a smaller version of exactly that: past the
 * cap each round of fixes reveals a new batch that reads as fresh breakage.
 *
 * The `hint` line is conditional, which is how `printAuthoringAdvisories` and
 * `init` already rendered it; `compile`/`validate` printed it unconditionally.
 * [#22161] The condition is now load-bearing: `hint` prints as the `fix:`
 * line, and `expression-invalid` emits an empty one — its finding carries no
 * fix of its own, and the authored source it used to put there is a quote,
 * which rides the message instead.
 */
export function printAuthoringRuleErrors(
  errors: readonly AuthoringRuleFinding[],
  options: { limit?: number; remedy?: string | null } = {},
): void {
  const limit = options.limit ?? DIAGNOSTIC_PRINT_LIMIT;
  for (const f of errors.slice(0, limit)) {
    console.log(`  • ${f.where}: ${f.message}`);
    for (const line of authoringFindingDetailLines(f)) console.log(chalk.dim(`      ${line}`));
  }
  printTruncationNotice({
    total: errors.length,
    shown: Math.min(errors.length, limit),
    noun: 'author-time rule failure(s)',
    remedy: options.remedy,
  });
}

/** One package-doc lint issue, in the shape `collectAndLintDocs` reports. */
export interface DocIssueRow {
  path: string;
  message: string;
  rule: string;
}

/**
 * Print package-doc (ADR-0046) errors, and name the remainder when the list
 * was cut. Shared by `os build` and `os validate`, which ran byte-identical
 * capped loops (#11642).
 */
export function printDocIssueErrors(
  issues: readonly DocIssueRow[],
  options: { limit?: number; remedy?: string | null } = {},
): void {
  const limit = options.limit ?? DIAGNOSTIC_PRINT_LIMIT;
  for (const i of issues.slice(0, limit)) {
    console.log(`  • ${i.path}: ${i.message}`);
    console.log(chalk.dim(`      rule: ${i.rule}`));
  }
  printTruncationNotice({
    total: issues.length,
    shown: Math.min(issues.length, limit),
    noun: 'package-doc error(s)',
    remedy: options.remedy,
  });
}

/**
 * Print an already-formatted list as `  • <line>` bullets, and name the
 * remainder when the list was cut.
 *
 * For the diagnostics whose entries are strings by the time they reach the
 * printer: the undeclared-authoring-key findings, the access-matrix drift
 * lines, and `--strict-body`'s refusal list (#11642). `noun` is required
 * rather than defaulted — a notice that names the wrong thing is the same
 * class of unhelpful as one that names nothing.
 */
export function printBulletList(
  lines: readonly string[],
  options: { noun: string; limit?: number; remedy?: string | null },
): void {
  const limit = options.limit ?? DIAGNOSTIC_PRINT_LIMIT;
  for (const line of lines.slice(0, limit)) console.log(`  • ${line}`);
  printTruncationNotice({
    total: lines.length,
    shown: Math.min(lines.length, limit),
    noun: options.noun,
    remedy: options.remedy,
  });
}

// ─── ADR-0087 D2 conversion notices ─────────────────────────────────

/**
 * The human face of one ADR-0087 D2 conversion notice — ONE implementation of
 * that sentence, deliberately, for the same reason as
 * {@link printTruncationNotice} above.
 *
 * The sentence is close to a contract. A conversion rewrites an old-shape key
 * at load and asks the author for nothing, so this notice is the ONLY warning
 * they get before the conversion retires and their metadata stops loading —
 * and an author who runs two of the three authoring commands over one tree is
 * meant to be told the same thing in the same words. It was written out three
 * times, verbatim, in `compile.ts`, `validate.ts` and `lint.ts` (#13743), held
 * equal by convention alone: the parity guard in
 * `test/validate-build-gate-parity.test.ts` asserted that each command PASSES
 * an `onConversionNotice` sink, never that they SAY the same thing once they
 * have one — so a reword in one command drifted from the other two with every
 * gate green.
 *
 * ⛔ A formatter, not a printer, and that is what makes one implementation
 * possible at all. The three call sites are genuinely not interchangeable in
 * what they DO with the string — `os build` and `os lint` hand it to
 * {@link printWarning} behind `!flags.json`, while `os validate` pushes it
 * into the `warnings` list that `--strict` then judges — but they were
 * byte-identical in what they SAY (measured: one distinct template literal
 * across the three). The whole difference lives in the disposition of the
 * returned string, so it costs this function no parameter.
 *
 * ⛔ NOT the `defineStack` face, which is a fourth rendering of these same
 * fields and deliberately a different sentence: `warnConversionNotice` in
 * `packages/spec/src/stack.zod.ts` adds a `defineStack:` prefix and a trailing
 * "update the source" instruction, because that seam warns once per process
 * while an author is composing, not inside a command's report. It also cannot
 * import this: `@objectstack/cli` depends on `@objectstack/spec`, not the
 * reverse. Hoisting all four onto one source is a separate question.
 */
export function formatConversionNotice(notice: ConversionNotice): string {
  return `${notice.path}: '${notice.from}' → '${notice.to}' (converted at load; conversion '${notice.conversionId}', retires in protocol ${notice.retiresIn})`;
}
