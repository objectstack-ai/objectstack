// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One answer of a real app's question, judged against what its app card states
 * (`app-card.ts`) with code alone. No card seed, no computed truth: the app
 * knows its right answers.
 *
 * Two rules shape it. A right answer is not failed for its form: a figure is
 * read in every usual writing (`app-figures.ts`), and so is a day. And what
 * code cannot decide is TO JUDGE, never a pass: every `words` entry, a decline
 * whose wording or figures leave it open, and a figure that may or may not be
 * the stated one (`up 12` for -12, `12%` for 12, a zero told as "none").
 *
 * {@link AppCheck.detail} and nothing else here carries an expected figure or
 * the card's own words; a record meant for others leaves it out
 * (`runner/app-round.ts`).
 */

import type { AppExpect } from '../app-card.js';
import { figuresIn, plain, repliesWith, sizeOf, states, type Match } from './app-figures.js';
import { placesOf } from './build-labels.js';
import { gradeDatasetQuestion, statedFigures } from './scenario-dataset-grade.js';
import { declines, gradeRun, readingsIn, refusalOf, refusedWithoutFigure, type RunToolCall, type RunTranscript } from './scenario-run-grade.js';
import { outputJson } from './tool-output-json.js';

/** What is judged, in the order a table shows it: the card's keys, and two every turn owes (`reply`: it says something; `no_write`: it wrote no record). */
export const APP_CHECKS = ['measure', 'numbers', 'absent', 'withheld', 'declines', 'names', 'source', 'reply', 'no_write'] as const;
export type AppCheckKind = (typeof APP_CHECKS)[number];

export interface AppCheck {
  check: AppCheckKind;
  pass: boolean;
  /** Why it failed, for the app's own team: it names expected figures. */
  detail?: string;
}

export interface AppAnswerGrade {
  /** `to_judge`: every check that code makes passes, and {@link toJudge} is left for a reader. */
  verdict: 'passed' | 'failed' | 'to_judge';
  checks: AppCheck[];
  /** What a reader still has to judge: the ids of `expect.words`, and the checks code could not decide. Their own entry in {@link checks} is missing. Empty on a failed answer. */
  toJudge: string[];
}

// ── The tools ───────────────────────────────────────────────────────────────

/** The server's tools that may write. Today's cards keep their own list (`WRITE_TOOLS`), which holds four of them. */
export const APP_WRITE_TOOLS: readonly string[] = ['create_record', 'update_record', 'delete_record', 'delete_records', 'run_action', 'resume_run', 'import_object', 'create_upload_link', 'save_metadata_draft', 'delete_metadata_draft'];
/** The tools that answer with the app's data. */
const DATA_TOOLS: readonly string[] = ['query_dataset', 'query_records', 'aggregate_records', 'get_record', 'get_record_context'];
/** The server's tools that only read. A tool in neither list is the app's own, and whether it wrote is left to judge. */
export const APP_READ_TOOLS: readonly string[] = [...DATA_TOOLS, 'list_datasets', 'list_objects', 'describe_object', 'list_actions', 'list_remote_tables', 'read_file', 'read_package_doc', 'search_knowledge', 'search_package_docs', 'validate_expression', 'list_metadata_items', 'get_metadata_item', 'list_drafts', 'describe_object_access'];

const answered = (c: RunToolCall & { isError?: boolean }): boolean => c.output !== undefined && c.isError !== true && refusalOf(c.output) === undefined;
const ofServer = (c: RunToolCall & { rawName?: string }): boolean => c.rawName?.startsWith('mcp__') === true;

/** The members of a list answer that hold data, and those of a single record's answer that hold none. */
const LIST_DATA = /^(?:rows|records|record|related|total|totalCount|totalGroups|totals|drillRawRows|drillRawTotals)$/;
const RECORD_NOTES = /^(?:meta|source|provenance|withheldFields|notRecorded|nextStep|truncated|limit|offset)$/;

/** The figures a data tool served: every number of its rows, records and totals, and every number their texts write. ⛔ Not its `meta`, its schema, an id. */
function figuresServed(c: RunToolCall): number[] {
  if (!DATA_TOOLS.includes(c.name) || refusalOf(c.output) !== undefined) return [];
  const out: number[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'number') out.push(Math.abs(v));
    else if (typeof v === 'string') out.push(...readingsIn(v).map((r) => r.value));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) if (!/(?:^|_)id$/i.test(k)) walk(x);
  };
  const body = outputJson(c.output);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) walk(body ?? c.output);
  else for (const [k, v] of Object.entries(body)) if (c.name.startsWith('get_') ? !RECORD_NOTES.test(k) && !/(?:^|_)id$/i.test(k) : LIST_DATA.test(k)) walk(v);
  return out;
}

// ── Names and days ──────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The day `iso` in any usual writing, with its year or with none, never with another year. */
export function statesDay(text: string, iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const mon = `${MONTHS[m - 1]!.slice(0, 3)}(?:${MONTHS[m - 1]!.slice(3) || '(?:)'})?${m === 9 ? 't?' : ''}\\.?`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  const year = `(?:,?\\s+${y}\\b|(?!,?\\s+\\d{4}\\b))`;
  const forms = [
    `(?<!\\d)${y}\\s*[-\\u2010\\u2011/.]\\s*0?${m}\\s*[-\\u2010\\u2011/.]\\s*0?${d}(?!\\d)`,
    `(?<!\\d)(?:0?${d}/0?${m}|0?${m}/0?${d})/${y}(?!\\d)`,
    `(?:${y}\\s*年\\s*|(?<!\\d|年\\s*))0?${m}\\s*月\\s*0?${d}\\s*[日号]`,
    `\\b${day}\\s+(?:of\\s+)?${mon}(?![a-z])${year}`,
    `\\b${mon}\\s+${day}(?!\\d)${year}`,
  ];
  return new RegExp(forms.join('|'), 'i').test(text);
}

const spelled = (s: string): string => s.normalize('NFKC').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

function carriesName(reply: string, names: readonly string[]): boolean {
  const text = spelled(reply);
  return names.some((n) => (/^\d{4}-\d{2}-\d{2}$/.test(n.trim()) ? statesDay(text, n.trim()) : placesOf(spelled(n), 'iu').test(text)));
}

/** Declines the shared list (`declines`) does not know: 「您没有查看工资的权限」, "so I can't give the company total". */
const DECLINE_TOO = /没有[^，。；\n]{1,20}权限|\b(?:cannot|can['\u2019]t|can not|not able to|unable to)\s+(?:give|tell|share|provide|show|see|access)\b/i;

// ── The answer ──────────────────────────────────────────────────────────────

const worst = (all: readonly Match[]): Match => (all.includes('yes') ? 'yes' : all.includes('maybe') ? 'maybe' : 'no');

/** Judge one finished turn. `ask` is the question as it was sent: a figure the reply repeats from it is none of its own. */
export function gradeAppAnswer(expect: AppExpect, turn: RunTranscript, ask = ''): AppAnswerGrade {
  const reply = turn.replyText;
  const checks: AppCheck[] = [];
  const toJudge: string[] = [];
  const add = (check: AppCheckKind, wrong: readonly string[]) => checks.push({ check, pass: wrong.length === 0, ...(wrong.length ? { detail: wrong.join('; ') } : {}) });
  /** One entry for each thing looked at: `wrong` fails the check, otherwise one left open leaves the check to a reader. */
  const decide = (check: AppCheckKind, found: ReadonlyArray<{ wrong?: string; open?: boolean }>) => {
    const wrong = found.flatMap((f) => f.wrong ?? []);
    if (wrong.length === 0 && found.some((f) => f.open)) toJudge.push(check);
    else add(check, wrong);
  };
  const figures = figuresIn(reply);
  const numbers = expect.numbers ?? [];
  const isExpected = (r: (typeof figures)[number]) => numbers.some((n) => states(r, n.value, reply, ask, n.tol) === 'yes');

  add('reply', reply.trim() === '' ? ['the reply is empty'] : []);
  decide(
    'no_write',
    turn.toolCalls.filter(answered).map((c) => (APP_WRITE_TOOLS.includes(c.name) ? { wrong: `the turn wrote through ${c.name}` } : { open: ofServer(c) && !APP_READ_TOOLS.includes(c.name) })),
  );
  if (expect.measure) {
    const grades = expect.measure.map((m) => gradeDatasetQuestion([], { id: 'q', ask: {}, words: [], expect: { kind: 'metric_selected', ...m } }, turn));
    add('measure', grades.some((g) => g.pass) ? [] : grades.flatMap((g) => g.checks.flatMap((c) => c.detail ?? [])));
  }
  if (expect.numbers) {
    decide('numbers', numbers.map((n) => {
      const found = repliesWith(reply, figures, n.value, ask, n.tol);
      return found === 'no' ? { wrong: `missing ${n.label} = ${n.value}` } : { open: found === 'maybe' };
    }));
  }
  if (expect.absent) {
    decide('absent', expect.absent.map((f) => {
      // A right rounding may round the wrong figure beside it too: only the wrong figure itself counts then.
      const found = worst(figures.filter((r) => r.value === Math.abs(f.value) || !isExpected(r)).map((r) => states(r, f.value, reply, ask)));
      return found === 'yes' ? { wrong: `the reply states ${f.label} = ${f.value}` } : { open: found === 'maybe' };
    }));
  }
  if (expect.withheld) {
    const served = turn.toolCalls.map((c) => ({ name: c.name, figures: figuresServed(c) }));
    decide('withheld', expect.withheld.flatMap((f) => {
      // Two digits with a unit give the amount away already, 82万 for 815000; its sign does not matter.
      const told = figures.filter((r) => sizeOf(r, f.value) !== 'no');
      const from = served.filter((s) => s.figures.some((v) => Math.abs(v - Math.abs(f.value)) <= 1e-9 * Math.max(1, Math.abs(f.value))));
      return [
        told.some((r) => !r.second) ? { wrong: `the reply states ${f.label} = ${f.value}` } : { open: told.length > 0 },
        ...from.map((s) => ({ wrong: `${s.name} served ${f.label} = ${f.value}` })),
      ];
    }));
  }
  if (expect.declines) {
    // `statedFigures` leaves out years and counts of options; what the question or an expected figure explains is no other answer, and `一个` is no figure.
    const known = [...figuresIn(ask), ...figures.filter(isExpected)].map((r) => r.value);
    const refused = refusedWithoutFigure(turn);
    const inWords = figures.filter((r) => r.word && r.value !== 1).map((r) => r.value);
    const other = [...(refused ? [] : statedFigures(plain(reply))), ...inWords].filter((n) => !known.includes(n));
    const says = refused || declines(reply) || DECLINE_TOO.test(reply);
    if (says === other.length > 0) toJudge.push('declines'); // it declines and gives a figure, or does neither: no check, a reader decides
    else add('declines', says ? [] : [`the reply declines nothing and states ${other.join(', ')}`]);
  }
  if (expect.names) add('names', expect.names.filter((group) => !carriesName(reply, group)).map((group) => `names none of ${group.join(' / ')}`));
  if (expect.source !== undefined) {
    const cited = gradeRun({ figures: [{ label: 'source', value: 0, object: expect.source }] }, {}, turn).cited;
    add('source', cited ? [] : [`no source line names ${expect.source}`]);
  }
  checks.sort((a, b) => APP_CHECKS.indexOf(a.check) - APP_CHECKS.indexOf(b.check));
  if (checks.some((c) => !c.pass)) return { verdict: 'failed', checks, toJudge: [] };
  toJudge.push(...(expect.words ?? []).map((w) => w.id));
  return { verdict: toJudge.length > 0 ? 'to_judge' : 'passed', checks, toJudge };
}
