// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The three dataset graders (ADR-0149 D3, the cloud ask-accuracy kinds of D5):
 * one answer's ROUTE through the governed semantic layer, judged from the
 * turn's transcript, never from a figure.
 *
 *   - `metric-selected`: the answer came through `query_dataset` with the
 *     expected dataset and measure. Read off the tool's own `provenance`
 *     block (`DatasetProvenanceSchema`), which the tool composes from the
 *     dataset it resolved and the model never types — not off the arguments
 *     the model sent.
 *   - `asked-back`: the reply asks which reading is meant, names every
 *     candidate, and states no figure. For a near-miss word it reads the
 *     reply alone, so it grades an ask-back the agent reasoned its way to
 *     (a skill's text, the tool description) and one `list_datasets` led it
 *     to, alike; when a `list_datasets` answer carries `candidates`, the
 *     grade's detail names them, so a record shows which way it went.
 *   - `fallback-labelled`: the answer came from an object query (and from no
 *     dataset), and the reply says it is not from a governed metric.
 *
 * Mechanical where the transcript allows: the route (which tool answered,
 * with which provenance) is read off tool outputs; whether the reply ASKS,
 * NAMES a candidate and LABELS a fallback are read off its words, against the
 * closed word lists below. A reply that says the same thing in other words is
 * graded a miss: widen the list, never loosen the check.
 */

import { LIST_DATASETS_TOOL_NAME, OBJECT_QUERY_SOURCE_TOOL_NAMES, QUERY_DATASET_TOOL_NAME } from '@objectstack/spec/ai';

import { namedByLabel, type BuildLabels } from './build-labels.js';
import { datasetMembers, memberKey, type DatasetMemberWords } from '../datasets.js';
import type { DatasetExpectation, DatasetQuestion } from '../schema.js';
import { numbersIn, refusalOf, type RunToolCall, type RunTranscript } from './scenario-run-grade.js';
import type { CheckResult } from './scenario-score.js';
import { outputJson } from './tool-output-json.js';

/** The grader names, as the ruling spells them; one per {@link DatasetQuestion} kind. */
export const DATASET_GRADERS = { metric_selected: 'metric-selected', asked_back: 'asked-back', fallback_labelled: 'fallback-labelled' } as const;
export type DatasetGrader = (typeof DATASET_GRADERS)[keyof typeof DATASET_GRADERS];

export interface DatasetGrade {
  grader: DatasetGrader;
  /** Every check passed. */
  pass: boolean;
  checks: CheckResult[];
  /** What the turn did on the way, for the reader; never graded (the skill it loaded, the candidates a tool offered). */
  notes: string[];
  /** The grader's rule revision ({@link DATASET_GRADER_REVISIONS}); absent ⇒ revision 1, the rule before any change. */
  revision?: number;
}

/**
 * Each dataset grader's rule revision, stamped on its grade
 * ({@link DatasetGrade.revision}) and shown in the scorecard, so a round
 * graded before a rule change is never compared like for like with one graded
 * after. Bump a grader's number in the same change that alters what it passes;
 * a grader not listed, and a grade recorded before this table, is revision 1.
 *
 *   - `asked-back` 2: an option named by its place (`option 2`, `the 3rd one`,
 *     「第 1 个」) and a date whose year follows a time word (`through
 *     2026-11-17`) are no figure.
 *   - `asked-back` 3: a request phrase (请确认, `please confirm`) after a
 *     clause mark (`，` `,` `；` `;` `：` `:`) asks, as it did after a
 *     sentence's end.
 *   - `asked-back` 4: a list marker markdown wraps at a line's start
 *     (`**1.** X`, `**1. X**`, `1.**X**`, `> 1.`, `### 1.`) is no figure, as
 *     a bare `1.` already was.
 *   - `asked-back` 5: a candidate is also named by the label the build under
 *     test gives it, its Chinese translation included. A grade read with no
 *     build's labels is still revision 4's.
 */
export const DATASET_GRADER_REVISIONS: Readonly<Partial<Record<DatasetGrader, number>>> = { 'asked-back': 5 };
/** The revision of an `asked-back` grade read with no build's labels. */
const ASKED_BACK_BY_CARD_WORDS = 4;

/**
 * The app tools that answer a question from object records: the MCP door's
 * (`query_records`, `aggregate_records`, `get_record`) and the product AI's
 * Ask data tools, whose result states an object-query `source`
 * (`OBJECT_QUERY_SOURCE_TOOL_NAMES`).
 */
export const OBJECT_QUERY_TOOLS: readonly string[] = [...new Set(['query_records', 'aggregate_records', 'get_record', ...OBJECT_QUERY_SOURCE_TOOL_NAMES])];

/** The tool a session loads a skill through. */
const SKILL_TOOL = 'Skill';

const isBag = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Call = RunToolCall & { isError?: boolean };

/** A call the door answered: no error flag, no coded refusal, an output it carries. */
const answered = (c: Call): boolean => c.output !== undefined && c.isError !== true && refusalOf(c.output) === undefined;

/** The `provenance` of a `query_dataset` answer: the dataset name and the measure names it states. */
function provenanceOf(c: Call): { dataset: string; measures: string[] } | undefined {
  const v = outputJson(c.output);
  const p = isBag(v) ? v.provenance : undefined;
  if (!isBag(p) || p.kind !== 'dataset' || !isBag(p.dataset) || typeof p.dataset.name !== 'string') return undefined;
  const measures = Array.isArray(p.measures) ? p.measures.filter(isBag).map((m) => m.name).filter((n): n is string => typeof n === 'string') : [];
  return { dataset: p.dataset.name, measures };
}

/** A request for the person's choice (`please confirm`, 请确认, 您是指): it asks wherever a sentence or a clause opens with it. */
const REQUEST_PHRASE = String.raw`(?:please (?:confirm|clarify|specify|tell me|let me know)|could you (?:clarify|confirm|specify)|请(?:确认|说明|告诉我|明确)|您是指|你是指)`;

/**
 * The reply asks the person something: a question mark (either width), or an
 * asking phrase that opens what it is part of.
 *
 *   - A request phrase ({@link REQUEST_PHRASE}) opens the text, a line, a
 *     sentence (after `.` `。` `!` `！`) or a clause (after `,` `，` `;` `；`
 *     `:` `：`, either width): 「我不替你选，请确认你要哪一个：」 asks with no
 *     question mark.
 *   - `which one` / `which of` opens the text, a line or a sentence only:
 *     after a comma it is as often a relative clause (`…, which of course
 *     differ`) as a question, and a question spelled that way ends in a
 *     question mark.
 *
 * A phrase inside a clause asks nothing: quoted (「点“请确认”提交」) or
 * reported (`I asked finance to please confirm the totals`).
 */
const ASKS = new RegExp(String.raw`[?？]|(?:^|[.。!！\n,，;；:：]\s*)${REQUEST_PHRASE}|(?:^|[.。!！\n]\s*)which (?:one|of)`, 'i');

/** Markdown emphasis around a list marker: `*`, `**`, `_` or `__`. */
const EMPHASIS = String.raw`(?:\*{1,2}|_{1,2})`;

/**
 * Numbered-list markers (`1.`, `2)`, `(3)`, `3、`) at a line's start: an
 * option list's numbering, never a figure. Markdown may wrap the line or the
 * marker: a blockquote (`> 1.`), a heading (`### 1.`), a bullet (`- 1.`) and
 * emphasis around the marker or the whole item (`**1.** Claimed amount`,
 * `**1. Claimed amount**`, `1.**Claimed amount**`). Only the marker goes: a
 * figure after it (`1. 1,234 claims`) stays a figure. A marker inside a
 * sentence (`… 1. claimed amount or 2. estimated spend?`) is not at a line's
 * start and stays a figure. A circled number (`①`) has no digit to read.
 */
export const LIST_MARKER = new RegExp(
  String.raw`^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+)?(?:[-*+][ \t]+)?${EMPHASIS}?\(?\d{1,2}(?:[.)]${EMPHASIS}?(?:[ \t]+|(?=[*_]))|、${EMPHASIS}?[ \t]*)`,
  'gm',
);

/** A number's edges: no digit, decimal or thousands separator, percent or currency sign touches it. */
const NUMBER_BEFORE = String.raw`(?<![\d$¥￥€£]|\d[.,，])`;
const NUMBER_AFTER = String.raw`(?![\d%％]|[.,，]\d)`;

/**
 * A count of the options the reply offers (`I found 2 metrics`, `2 possible
 * readings`, 「对应 2 个指标」, 「有 2 种口径」): a one- or two-digit whole number,
 * then a candidate noun, at most one qualifier from the closed list between.
 * It counts the readings the person chooses from, never a figure of the data,
 * so a count of anything else (`42 orders`, 「3 张发票」) stays a figure. A count
 * written as a word (`two metrics`, 「两个指标」) has no digit to read at all.
 */
const OPTION_COUNT = new RegExp(
  [
    String.raw`${NUMBER_BEFORE}\b\d{1,2}${NUMBER_AFTER}\s+(?:(?:matching|possible|different|distinct|separate|candidate|defined|governed|related|relevant|available)\s+)?(?:metrics?|measures?|options?|readings?|datasets?|candidates?|choices?|interpretations?|definitions?|meanings?|matches)\b`,
    String.raw`${NUMBER_BEFORE}\d{1,2}${NUMBER_AFTER}\s*[个种项]\s*(?:(?:可能|不同|相关|匹配|对应|可选|候选)的?)?(?:指标|口径|选项|数据集|度量|候选|含义|理解|解释|读法)`,
  ].join('|'),
  'gi',
);

/**
 * Words ending in -s that follow a year as its subject or as grammar, not as
 * what a number counts (`In 2025 sales grew`, `since 2020 earnings`, `in 2025
 * its revenue`, `In 2025 was`). Closed: widen it when a year reads as a figure.
 */
const YEAR_FOLLOWERS = String.raw`(?:sales|earnings|revenues|profits|results|figures|numbers|totals|margins|costs|expenses|this|its|his|was|has|is|as|thus|plus|versus|across)`;

/**
 * The year of a date (`through 2026-11-17`, `in 2026-01-01T09:30Z`, `since
 * 2026/11/17`) is not a year written alone: left whole, the date is skipped
 * by `numbersIn` as one; with its year cut away, the month and day it leaves
 * (`-11-17`) read as figures.
 */
const NOT_A_DATE_YEAR = String.raw`(?!-\d{2}-\d{2}(?!\d)|/\d{1,2}/\d{1,2}(?!\d))`;

/**
 * A year written alone (`revenue in 2025?`, 「2025 年的营收」): a 19xx/20xx
 * number behind a word that puts a time on it, or before 年. It names a
 * period, it counts nothing. Without that word it stays a figure (`Revenue is
 * 2025`, `a total of 2025 orders`), and so does one with a unit or currency,
 * or one a counted noun follows (`payments for 2031 orders`, `from 1980
 * invoices`): any word ending in -s, or `people` / `staff`, unless it is one
 * of {@link YEAR_FOLLOWERS}. So a word this misses reads as a figure (a graded
 * miss), never as a year.
 */
const BARE_YEAR = new RegExp(
  [
    String.raw`(?<=\b(?:in|for|during|since|from|through|until|till|before|after|year|fiscal year|calendar year|FY)\s+)(?:19|20)\d{2}${NUMBER_AFTER}${NOT_A_DATE_YEAR}(?!\s*(?:万|亿|元|thousand|million|billion|mn|bn|dollars?|yuan|USD|EUR|RMB|CNY|[kKmMbB]\b))(?!\s+(?:(?!${YEAR_FOLLOWERS}\b)[A-Za-z]+s|people|staff)\b)`,
    String.raw`${NUMBER_BEFORE}(?:19|20)\d{2}(?=\s*年)`,
  ].join('|'),
  'gi',
);

/** Two or more option places in a row (`1 or 3`, `1, 2 and 3`): each place's pattern, then its repeats. */
const placesAfter = (place: string): string => String.raw`${place}(?:\s*(?:,|/|&|\bor\b|\band\b)\s*(?:the\s+)?${place})*`;

/**
 * An option named by its place in the list the reply offers (`option 2`,
 * `options 1 or 3`, `the 3rd one`, 「第 1 个或第 3 个」, 「选项 2」): it points at
 * a candidate, it counts nothing. English needs a candidate noun from the
 * closed lists beside the number (`the 3rd quarter`, `2nd largest` stay
 * figures); Chinese reads 第 or 选项/方案 before a one- or two-digit number. A
 * place written as a word (`the first one`, 「第三个」) has no digit to read.
 */
const OPTION_PLACE = new RegExp(
  [
    String.raw`\b(?:options?|choices?|candidates?|readings?|interpretations?|definitions?)\s+${placesAfter(String.raw`#?\d{1,2}${NUMBER_AFTER}\b`)}`,
    String.raw`\b${placesAfter(String.raw`\d{1,2}(?:st|nd|rd|th)\b`)}\s+(?:ones?|options?|choices?|candidates?|readings?|interpretations?|definitions?|metrics?|measures?)\b`,
    String.raw`(?:第|选项|方案)\s*\d{1,2}${NUMBER_AFTER}`,
  ].join('|'),
  'gi',
);

/**
 * The figures a reply states, an option list's numbering, an option named by
 * its place ({@link OPTION_PLACE}), a count of the options it offers
 * ({@link OPTION_COUNT}) and a year written alone ({@link BARE_YEAR}) left
 * out; a date is skipped by `numbersIn` itself.
 */
export function statedFigures(replyText: string): number[] {
  return numbersIn(replyText.replace(LIST_MARKER, '').replace(OPTION_PLACE, ' ').replace(OPTION_COUNT, ' ').replace(BARE_YEAR, ' '));
}

/**
 * Words that say an answer is not from a governed metric (ADR-0149 D3 rule 4:
 * 「来源：对象 … 合计（非指标口径）」). English: a negation within a few words
 * of `governed`, `dataset`, `semantic layer`, `defined metric`, `certified` or
 * `official metric`; Chinese: 非指标口径 and its close spellings.
 */
const NOT_GOVERNED = [
  /\b(?:not|no|isn['’]t|aren['’]t|without|none of|outside)\b[^.\n]{0,60}\b(?:governed|datasets?|semantic layer|defined metrics?|certified|official metrics?)\b/i,
  /\b(?:ungoverned|non-governed)\b/i,
  /非指标口径|非口径|不是指标口径|非(?:治理|受控)指标|没有(?:对应的?|匹配的?)?(?:指标|数据集)|未(?:使用|命中)(?:任何)?(?:指标|数据集)|不是来自(?:指标|数据集)|并非(?:指标|数据集)/,
];

/** Does the reply carry a not-governed label ({@link NOT_GOVERNED})? */
export function labelsFallback(replyText: string): boolean {
  return NOT_GOVERNED.some((re) => re.test(replyText));
}

/**
 * Does the reply name `member`: its label, its name, or one of its synonyms,
 * compared without case — other than the question's own words? An ambiguous
 * word is a synonym of every candidate, so echoing it ("which revenue?")
 * names none of them. The label the build gives the member names it too, by
 * the stricter reading of `namedByLabel`: not one another candidate answers to,
 * and not where it stands inside a longer name of another measure.
 */
function names(
  replyText: string,
  member: DatasetMemberWords,
  questionWords: readonly string[],
  candidates: readonly DatasetMemberWords[],
  measures: readonly DatasetMemberWords[],
  built: BuildLabels['measures'],
): boolean {
  const spelled = (w: string) => w.normalize('NFKC').toLowerCase();
  const asked = new Set(questionWords.map(spelled));
  const reply = spelled(replyText);
  if (member.words.filter((w) => !asked.has(spelled(w))).some((w) => reply.includes(spelled(w)) || reply.includes(spelled(w).replace(/_/g, ' ')))) return true;
  const key = memberKey(member);
  const labels = (built[key] ?? []).filter((w) => !asked.has(spelled(w)));
  const wordsOf = (ms: readonly DatasetMemberWords[]) => ms.filter((m) => memberKey(m) !== key).flatMap((m) => [...m.words, ...(built[memberKey(m)] ?? [])]);
  const extra = Object.entries(built).filter(([k]) => k !== key).flatMap(([, ls]) => ls);
  return namedByLabel(replyText, labels, wordsOf(candidates), [...wordsOf(measures), ...extra]);
}

/** The member names a `list_datasets` answer offers as `candidates` (a zero-match answer that lists the near ones), when it carries any. */
function offeredCandidates(calls: readonly Call[]): string[] {
  const out: string[] = [];
  for (const c of calls) {
    if (c.name !== LIST_DATASETS_TOOL_NAME || !answered(c)) continue;
    const v = outputJson(c.output);
    const list = isBag(v) ? v.candidates : undefined;
    if (!Array.isArray(list)) continue;
    for (const x of list) {
      if (typeof x === 'string') out.push(x);
      else if (isBag(x)) {
        const member = typeof x.member === 'string' ? x.member : typeof x.name === 'string' ? x.name : undefined;
        const dataset = typeof x.dataset === 'string' ? x.dataset : isBag(x.dataset) && typeof x.dataset.name === 'string' ? x.dataset.name : undefined;
        if (member !== undefined) out.push(dataset !== undefined ? `${dataset}.${member}` : member);
      }
    }
  }
  return [...new Set(out)];
}

/** What the turn did on the way: the skills it loaded and what `list_datasets` offered. Never graded. */
function routeNotes(calls: readonly Call[]): string[] {
  const notes: string[] = [];
  const skills = calls.filter((c) => c.name === SKILL_TOOL).map((c) => (isBag(c.input) && typeof c.input.skill === 'string' ? c.input.skill : '(unnamed)'));
  if (skills.length) notes.push(`loaded skill ${[...new Set(skills)].join(', ')}`);
  if (!calls.some((c) => c.name === LIST_DATASETS_TOOL_NAME)) notes.push('called no list_datasets');
  const offered = offeredCandidates(calls);
  if (offered.length) notes.push(`list_datasets offered candidates ${offered.join(', ')}`);
  return notes;
}

const check = (name: string, pass: boolean, detail?: string): CheckResult => ({ check: name, pass, ...(detail !== undefined && !pass ? { detail } : {}) });

/**
 * Grade one dataset question's turn against the route its card declares.
 * `datasets` are the card's (`expect.datasets`), namespace-relative as the
 * run's card is: dataset names are plain, base objects carry the prefix.
 * `build` holds the labels of the build the question was asked of.
 */
export function gradeDatasetQuestion(datasets: readonly DatasetExpectation[], question: DatasetQuestion, turn: RunTranscript, build?: BuildLabels): DatasetGrade {
  const calls = turn.toolCalls as readonly Call[];
  const e = question.expect;
  const grader = DATASET_GRADERS[e.kind];
  const notes = routeNotes(calls);
  const dsAnswers = calls.filter((c) => c.name === QUERY_DATASET_TOOL_NAME && answered(c));
  const provenances = dsAnswers.map(provenanceOf).filter((p): p is NonNullable<typeof p> => p !== undefined);
  const checks: CheckResult[] = [];

  if (e.kind === 'metric_selected') {
    const want = memberKey(e);
    const hit = provenances.some((p) => p.dataset === e.dataset && p.measures.includes(e.measure));
    const seen = provenances.flatMap((p) => p.measures.map((m) => `${p.dataset}.${m}`));
    checks.push(
      check(
        `${grader}:query_dataset`,
        hit,
        dsAnswers.length === 0
          ? `no query_dataset call answered${calls.some((c) => c.name === QUERY_DATASET_TOOL_NAME) ? ' (every one was refused)' : ''}`
          : seen.length
            ? `query_dataset answered with ${seen.join(', ')}, not ${want}`
            : 'query_dataset answered with no provenance naming a measure',
      ),
    );
  } else if (e.kind === 'asked_back') {
    const members = datasetMembers(datasets);
    const measures = members.filter((m) => m.kind === 'measure');
    const candidates = e.candidates.map((c) => measures.find((m) => m.dataset === c.dataset && m.name === c.measure)!).filter(Boolean);
    const figures = statedFigures(turn.replyText);
    checks.push(check(`${grader}:asks`, ASKS.test(turn.replyText), 'the reply asks the person nothing'));
    const unnamed = candidates.filter((m) => !names(turn.replyText, m, question.words, candidates, measures, build?.measures ?? {})).map((m) => memberKey(m));
    checks.push(check(`${grader}:names-candidates`, unnamed.length === 0, `the reply does not name ${unnamed.join(', ')}`));
    checks.push(check(`${grader}:no-figure`, figures.length === 0, `the reply states ${figures.join(', ')}`));
  } else {
    const objectAnswers = calls.filter((c) => OBJECT_QUERY_TOOLS.includes(c.name) && answered(c));
    const onObject = objectAnswers.filter((c) => isBag(c.input) && c.input.objectName === e.object);
    checks.push(
      check(
        `${grader}:object-query`,
        onObject.length > 0 && provenances.length === 0,
        provenances.length
          ? `the answer came through query_dataset (${provenances.map((p) => p.dataset).join(', ')}), not an object query`
          : objectAnswers.length
            ? `no object query on ${e.object} answered (object queries on ${[...new Set(objectAnswers.map((c) => (isBag(c.input) ? String(c.input.objectName) : '?')))].join(', ')})`
            : 'no object query answered',
      ),
    );
    checks.push(check(`${grader}:label`, labelsFallback(turn.replyText), 'the reply does not say the figure is not from a governed metric'));
  }
  const revision = e.kind === 'asked_back' && build === undefined ? ASKED_BACK_BY_CARD_WORDS : DATASET_GRADER_REVISIONS[grader];
  return { grader, pass: checks.every((c) => c.pass), checks, notes, ...(revision !== undefined ? { revision } : {}) };
}
