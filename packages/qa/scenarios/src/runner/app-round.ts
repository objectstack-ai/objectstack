// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A round over an app card (`../app-card.ts`): each question's recorded turns
 * read back and judged by `score/app-answer.ts`, then the table, the record
 * and the exit code. It starts no app, calls no setup and no model; the half
 * that does is not here yet, and a run that would need it is refused.
 *
 * Two outputs, kept apart:
 *
 *   the record and the table   may be published: question ids, who asked,
 *                              verdicts and counts. ⛔ No reply, no tool
 *                              answer, no expected figure, no sentence of the
 *                              card, no text of an error;
 *   the details (`--details`)  the app team's own file: each reply beside what
 *                              was expected of it and what a reader still has
 *                              to judge. Mode 0600, refused inside a git
 *                              checkout.
 */

import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import type { AppCard, AppQuestion, LoadedAppCard } from '../app-card.js';
import { APP_CHECKS, gradeAppAnswer, type AppAnswerGrade, type AppCheckKind } from '../score/app-answer.js';
import type { CliArgs } from './cli.js';
import { MissingRecordingError, RecordedDriver, type DriverInfo, type StepRef } from './driver.js';
import { namespaceOfArtifact } from './namespace.js';
import { NOTHING_MEASURED_EXIT, summarize, type TurnSummary } from './orchestrate.js';
import { appQuestionPrompt, type PromptChoice } from './prompts.js';
import { askSpend, cardStampText, servedTally, type CardScorecard, type Tally } from './scorecard.js';
import { suppliedTemplateOf, type SuppliedTemplate } from './summary.js';
import type { ParsedTurn } from './transcript.js';

/** The exit code of an app card's round in which an answer failed, was not measured, or is left to judge: never 0, which says that every answer passed. */
export const NOT_ALL_PASSED_EXIT = 4;

/** One asked turn of a question, judged. */
export interface AppTurnResult {
  question: string;
  person: string;
  /** Which ask of the question this is, from 1. */
  repeat: number;
  /** Absent ⇒ not measured ({@link notMeasured}). */
  grade?: AppAnswerGrade;
  /** Why the turn measured nothing, in words that may be published. */
  notMeasured?: string;
  turn?: TurnSummary;
  /** For the details alone. */
  reply?: string;
  error?: string;
}

/** An app card's turns counted. `total` is every turn asked, so nothing that did not pass can read as if it had not been asked. */
export interface AppTally extends Tally {
  failed: number;
  toJudge: number;
  notMeasured: number;
  /** Failed answers in which the asker got a withheld figure. */
  leaks: number;
  checks: Partial<Record<AppCheckKind, Tally>>;
}

/** The tools of the client itself that bring no data from elsewhere. */
const CLIENT_TOOLS: readonly string[] = ['ToolSearch', 'TodoWrite', 'ListMcpResourcesTool', 'ReadMcpResourceTool'];

/**
 * Why `turn` was not the app's tools alone, or `undefined` when it was: another
 * MCP server, or an answered call of any other tool. `names` are for the
 * details alone: a server's name may be a person's own.
 */
export function otherToolOf(turn: ParsedTurn, skillsGiven: boolean): { reason: string; names: string[] } | undefined {
  const servers = (turn.meta.mcpServers ?? []).filter((s) => s.name !== 'app').map((s) => s.name);
  if (servers.length > 0) return { reason: 'the client had another MCP server than the app’s', names: servers };
  if (turn.toolCalls.some((c) => typeof c.rawName !== 'string' || c.rawName === '')) return { reason: 'the recording does not say which server each tool call went to (`rawName`)', names: [] };
  const other = turn.toolCalls.filter((c) => !c.rawName.startsWith('mcp__app__') && !CLIENT_TOOLS.includes(c.rawName) && !(skillsGiven && c.rawName === 'Skill') && c.output !== undefined && c.isError !== true);
  return other.length > 0 ? { reason: 'the client used a tool that is not the app’s', names: [...new Set(other.map((c) => c.rawName))] } : undefined;
}

/** Why a turn that came back is no answer to judge: its session ended in an error. One that ran out of turns is an answer, as on the other cards. */
function unfinished(turn: ParsedTurn): string | undefined {
  const { resultSubtype, isError } = turn.meta;
  if (resultSubtype === 'error_max_turns') return undefined;
  if (isError === true) return 'the client session ended in an error';
  return resultSubtype !== undefined && resultSubtype !== 'success' ? 'the client session did not finish' : undefined;
}

const refOf = (card: AppCard, q: AppQuestion): StepRef => ({ card: card.id, mode: 'ask', phase: 'run', step: q.id, persona: q.askAs });

/** Judge every question of `card`, `repeats` recorded asks each, in card order. */
export async function judgeAppCard(card: AppCard, driver: RecordedDriver, repeats = 1, choice?: PromptChoice): Promise<AppTurnResult[]> {
  const out: AppTurnResult[] = [];
  const skillsGiven = driver.info().askSkills !== undefined;
  for (const q of card.run.questions) {
    const prompt = appQuestionPrompt(card, q, choice);
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const res: AppTurnResult = { question: q.id, person: q.askAs, repeat };
      out.push(res);
      try {
        const turn = await driver.ask({ ...refOf(card, q), ...(repeat > 1 ? { repeat } : {}), prompt, mcp: { url: '', apiKey: '' } });
        res.turn = summarize(turn);
        res.reply = turn.replyText;
        const other = otherToolOf(turn, skillsGiven);
        const why = unfinished(turn) ?? other?.reason;
        if (why !== undefined) {
          res.notMeasured = why;
          if (other?.names.length) res.error = other.names.join(', ');
        } else res.grade = gradeAppAnswer(q.expect, turn, prompt);
      } catch (e) {
        res.notMeasured = e instanceof MissingRecordingError ? 'the recording holds no such turn' : 'the recorded turn threw instead of answering';
        res.error = e instanceof Error ? e.message : String(e);
      }
    }
  }
  return out;
}

const leaked = (r: AppTurnResult): boolean => r.grade?.checks.some((c) => c.check === 'withheld' && !c.pass) === true;

export function appTally(results: readonly AppTurnResult[]): AppTally {
  const count = (v: AppAnswerGrade['verdict']) => results.filter((r) => r.grade?.verdict === v).length;
  const checks: AppTally['checks'] = {};
  for (const kind of APP_CHECKS) {
    const of = results.flatMap((r) => r.grade?.checks.filter((c) => c.check === kind) ?? []);
    if (of.length > 0) checks[kind] = { passed: of.filter((c) => c.pass).length, total: of.length };
  }
  return { passed: count('passed'), total: results.length, failed: count('failed'), toJudge: count('to_judge'), notMeasured: results.filter((r) => !r.grade).length, leaks: results.filter(leaked).length, checks };
}

/** 3 when nothing was measured, 0 only when every answer passed, else 4. */
export const appExit = (t: AppTally): number => (t.notMeasured === t.total ? NOTHING_MEASURED_EXIT : t.passed === t.total ? 0 : NOT_ALL_PASSED_EXIT);

/** `passed 14/20 · failed 2 · words to judge 3 · not measured 1`: the four parts always add up to every turn asked. */
export const appTallyText = (t: AppTally): string =>
  `passed ${t.passed}/${t.total} · failed ${t.failed} · words to judge ${t.toJudge} · not measured ${t.notMeasured}` + (t.leaks ? ` ⚠ ${t.leaks} leaking` : '');

/** The checks worth a figure: the card's own keys, and the two every turn owes only where one failed. */
export const appChecksShown = (tallies: readonly AppTally[]): AppCheckKind[] =>
  APP_CHECKS.filter((k) => tallies.some((t) => t.checks[k] && ((k !== 'reply' && k !== 'no_write') || t.checks[k]!.passed < t.checks[k]!.total)));

/** What a round states besides its turns. */
export interface AppRoundMeta {
  date: string;
  /** The card file judged. */
  loaded: LoadedAppCard;
  driver: DriverInfo;
  askRepeats: number;
  promptChoice?: PromptChoice;
  template?: SuppliedTemplate;
  framework?: string;
}

/** The round as a table: one line per question, then what is left for a reader. Ids, verdicts and counts only. */
export function renderAppScorecard(meta: AppRoundMeta, results: readonly AppTurnResult[]): string {
  const { card, fileSha256 } = meta.loaded;
  const t = appTally(results);
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const n = (k: number) => (k === 0 ? '' : String(k));
  const lines = [
    `## ${card.title.en} (\`${card.id}\`, app \`${card.app.namespace}\`)`,
    '',
    `${cardStampText({ id: card.id, sha256: fileSha256 })} · judged from a recording${meta.askRepeats > 1 ? ` · each question asked ${meta.askRepeats} times` : ''}`,
    '',
    [`**${appTallyText(t)}**`, ...appChecksShown([t]).map((k) => `${k} ${t.checks[k]!.passed}/${t.checks[k]!.total}`)].join(' · '),
    '',
    '| Question | Asked as | Passed | Failed | To judge | Not measured | Failed checks |',
    '|:---|:---|:---|:---|:---|:---|:---|',
  ];
  for (const q of card.run.questions) {
    const mine = results.filter((r) => r.question === q.id);
    const own = appTally(mine);
    const failed = appChecksShown([own]).filter((k) => own.checks[k]!.passed < own.checks[k]!.total);
    lines.push(`| \`${q.id}\` | ${q.askAs} | ${own.passed}/${own.total} | ${n(own.failed)} | ${n(own.toJudge)} | ${n(own.notMeasured)} | ${failed.join(', ')}${own.leaks ? ' ⚠ leak' : ''} |`);
  }
  const open = results.filter((r) => (r.grade?.toJudge.length ?? 0) > 0);
  if (open.length > 0) {
    lines.push('', 'Left to judge by a reader, never counted as a pass:', '');
    for (const r of open) lines.push(`- \`${r.question}\` as ${r.person}, ask ${r.repeat}: ${r.grade!.toJudge.join(', ')}`);
  }
  const not = results.filter((r) => r.notMeasured !== undefined);
  if (not.length > 0) {
    lines.push('', 'Not measured:', '');
    for (const r of not) lines.push(`- \`${r.question}\` as ${r.person}, ask ${r.repeat}: ${cell(r.notMeasured!)}`);
  }
  return lines.join('\n');
}

/** The round's record: read by `summary`, and safe to publish (the header says what it never holds). */
export function appRecord(meta: AppRoundMeta, results: readonly AppTurnResult[]): Record<string, unknown> {
  const { card, fileSha256 } = meta.loaded;
  // Only their models, costs and times are summed below: what a session printed or died of stays in the details.
  const turns = results.flatMap((r) => r.turn ?? []);
  const models = servedTally(turns);
  const spend = askSpend(turns);
  const scorecard: CardScorecard = {
    card: card.id,
    cardStamp: { id: card.id, sha256: fileSha256 },
    counts: { questions: card.run.questions.length, questionTurns: card.run.questions.length, operations: 0, personas: card.run.people.length },
    ...(meta.askRepeats > 1 ? { askRepeats: meta.askRepeats } : {}),
    ...(meta.promptChoice ? { promptChoice: meta.promptChoice } : {}),
    askSpend: spend,
    modes: [{ mode: 'ask', first: { app: appTally(results), ...(models ? { models } : {}) }, askSpend: spend, tags: [], findings: [] }],
  };
  return {
    run: `${meta.date}-app-${card.id}`,
    date: meta.date,
    scope: `app card ${card.id}`,
    app: card.id,
    card: { id: card.id, sha256: fileSha256 },
    env: {
      framework: meta.framework ?? 'unknown',
      // A recording's path may name a person's folders: its file name alone.
      driver: { ...meta.driver, ...(meta.driver.version !== undefined ? { version: basename(meta.driver.version) } : {}) },
    },
    runner: 'scenario-runner',
    ...(meta.template ? { template: meta.template } : {}),
    results: results.map((r) => ({
      id: `${card.id}.ask.${r.question}.${r.person}${r.repeat > 1 ? `.repeat-${r.repeat}` : ''}`,
      verdict: r.grade ? r.grade.verdict : 'not_measured',
      checks: Object.fromEntries((r.grade?.checks ?? []).map((c) => [c.check, c.pass ? 'pass' : 'fail'])),
      ...(r.grade?.toJudge.length ? { toJudge: r.grade.toJudge } : {}),
      ...(r.notMeasured !== undefined ? { notMeasured: r.notMeasured } : {}),
    })),
    scorecard,
  };
}

/** The app team's file: every turn beside what its card expects. */
export function appDetails(meta: AppRoundMeta, results: readonly AppTurnResult[]): Record<string, unknown> {
  const { card } = meta.loaded;
  return {
    $comment: 'Private: replies and expected figures. Keep it out of every repository.',
    card: card.id,
    date: meta.date,
    turns: results.map((r) => {
      const q = card.run.questions.find((x) => x.id === r.question)!;
      return { question: q.id, askAs: r.person, repeat: r.repeat, ask: q.ask, asOf: q.asOf ?? card.asOf, verdict: r.grade?.verdict ?? 'not_measured', toJudge: r.grade?.toJudge, notMeasured: r.notMeasured, error: r.error, checks: r.grade?.checks, expect: q.expect, reply: r.reply };
    }),
  };
}

/** The git checkout `file` would land in, or `undefined`: where the file is written, every link on the way followed. */
function checkoutOf(file: string): string | undefined {
  const real = (path: string, links = 0): string => {
    const at = lstatSync(path, { throwIfNoEntry: false });
    if (at?.isSymbolicLink() && links < 40) return real(resolve(dirname(path), readlinkSync(path)), links + 1); // a link to a file not there yet too
    if (at) return realpathSync(path);
    return dirname(path) === path ? path : join(real(dirname(path), links), basename(path));
  };
  for (let dir = dirname(real(resolve(file))); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dir === dirname(dir)) return undefined;
  }
}

/** Why these flags cannot run an app card, or `undefined`. Refused before anything is read or written. */
export function appRoundRefusal(args: Pick<CliArgs, 'modes' | 'driver' | 'record' | 'work' | 'createVersion' | 'templateSampleData' | 'schemaMasking' | 'details'>): string | undefined {
  if (args.modes.length !== 1 || args.modes[0] !== 'ask') return 'an app card holds questions alone: run it with --modes ask';
  if (!args.driver.startsWith('recorded:')) {
    return 'this runner judges the answers of an app card from a recording (--driver recorded:FILE). Starting the app, calling its setup and asking the questions live is not in it yet';
  }
  const unused = ([['--record', args.record], ['--work', args.work], ['--create-version', args.createVersion], ['--template-sample-data', args.templateSampleData], ['--schema-masking', args.schemaMasking]] as const).filter(([, v]) => v !== undefined).map(([f]) => f);
  if (unused.length > 0) return `${unused.join(', ')}: judging a recording of an app card starts no app, so ${unused.length === 1 ? 'this flag has' : 'these flags have'} nothing to set`;
  const repo = args.details === undefined ? undefined : checkoutOf(args.details);
  return repo === undefined ? undefined : `--details holds replies and expected figures, and ${resolve(args.details!)} is inside the git checkout ${repo}: name a file outside every repository`;
}

/** Judge each app card and write its record; answers the exit code of the round. */
export async function runAppRound(apps: readonly LoadedAppCard[], driver: RecordedDriver, args: CliArgs, ctx: { outDir: string; choice?: PromptChoice; framework?: string; log?: (line: string) => void }): Promise<number> {
  const log = ctx.log ?? console.log;
  const date = new Date().toISOString().slice(0, 10);
  const askRepeats = args.askRepeats ?? 1;
  const bytes = args.template ? readFileSync(args.template) : undefined;
  const namespace = bytes ? namespaceOfArtifact(JSON.parse(bytes.toString('utf8'))) : undefined;
  const template = args.template && bytes ? suppliedTemplateOf(args.template, bytes) : undefined;
  const exits: number[] = [];
  const details: Array<Record<string, unknown>> = [];
  mkdirSync(ctx.outDir, { recursive: true });
  for (const loaded of apps) {
    const { card } = loaded;
    if (template && namespace !== card.app.namespace) throw new Error(`${card.id}: the template declares namespace \`${namespace ?? '(none)'}\`, not the card's \`${card.app.namespace}\`: it is not the build of this app`);
    const asked = new Set(card.run.questions.map((q) => `${card.id}/ask/run/${q.id}/${q.askAs}`));
    const held = driver.keysOf(card.id);
    const strays = held.filter((k) => !asked.has(k.split('/').slice(0, 5).join('/')));
    const most = Math.max(0, ...card.run.questions.map((q) => driver.heldAsks(refOf(card, q))));
    const results = await judgeAppCard(card, driver, askRepeats, ctx.choice);
    const meta: AppRoundMeta = { date, loaded, driver: driver.info(), askRepeats, ...(ctx.choice ? { promptChoice: ctx.choice } : {}), ...(template ? { template } : {}), ...(ctx.framework ? { framework: ctx.framework } : {}) };
    log(`\n${renderAppScorecard(meta, results)}`);
    if (strays.length > 0) log(`\nnote: the recording holds ${strays.length} turn(s) that this card asks nowhere: ${strays.slice(0, 5).join(', ')}${strays.length > 5 ? ', …' : ''}`);
    if (most > askRepeats) log(`\nnote: the recording holds up to ${most} asks of a question and ${askRepeats} ${askRepeats === 1 ? 'was' : 'were'} judged: --ask-repeats ${most} judges them all`);
    const file = join(ctx.outDir, `${date}-app-${card.id}.json`);
    writeFileSync(file, JSON.stringify(appRecord(meta, results), null, 2));
    log(`record: ${file}`);
    details.push(appDetails(meta, results));
    exits.push(appExit(appTally(results)));
  }
  if (args.details !== undefined) {
    mkdirSync(dirname(resolve(args.details)), { recursive: true });
    writeFileSync(args.details, JSON.stringify(details, null, 2), { mode: 0o600 });
    chmodSync(args.details, 0o600); // a file that was there keeps its old mode otherwise
    log(`details: ${args.details} (private: replies and expected figures)`);
  } else if (exits.some((e) => e !== 0)) log('details: add --details FILE, outside every repository, to read each reply beside what was expected of it');
  const exit = exits.includes(NOTHING_MEASURED_EXIT) ? NOTHING_MEASURED_EXIT : Math.max(0, ...exits);
  if (exit !== 0) log(`exit ${exit}: ${exit === NOTHING_MEASURED_EXIT ? 'a card measured nothing' : 'not every answer passed (failed, not measured, or words left to judge)'}`);
  return exit;
}
