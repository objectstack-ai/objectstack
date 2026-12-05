// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * seat-record — the ONE reading of the seat's `## 席位核对` record on a pull
 * request: where the record is, and which verdict it carries.
 *
 * ## Why it is its own file
 *
 * Two tools read this one artefact. `check-half-states.mjs` (H69) asks whether
 * a record is on the thread at all; `fleet-roster.mjs` asks whether the record
 * lets the pull land. Each used to carry its own pattern for the heading, and
 * they read the live inline spelling `## 席位核对 — ACCEPT · …` differently: H69
 * saw a record, the roster saw no verdict. Neither tool imports the other, so
 * the heading and the verdict reading live here and both import them. ⛔ Never
 * re-spell either pattern in a reader; a new spelling is added here, with a
 * case in BOTH self-tests.
 *
 * It is a sibling of its two readers, ⛔ not under a `lib/` subdirectory: a
 * multi-segment import specifier counts as a dispatch-gates watch hint, and a
 * module that inherits one from its gate files loses it when they import here.
 *
 * ## The record, as it is written
 *
 * The heading opens a line, optionally inside a blockquote, as `## 席位核对`
 * (pm-dispatch SKILL.md ①, `references/execution-duties.md`). The verdict is
 * read in this order, and the FIRST verdict word met decides:
 *
 *   inline   on the heading line itself, after a separator:
 *            `## 席位核对 — ACCEPT · domain:skills#2 · …`
 *   below    the first line under the heading that opens with a verdict word,
 *            bold or bare: `**ACCEPT** · …`, `REWORK · …`
 *
 * `ACCEPT` is the only verdict that lets a pull land; `REWORK` and `REJECT`
 * never do, and a record whose verdict cannot be read carries `null`.
 *
 * ## The record, as it is WRITTEN: the one template, and its pin
 *
 * Reading is wide on purpose; writing is not. Two more readers find a verdict
 * through a LINE marker and nothing else: H48 through `ACCEPT_VERDICT_MARKER`
 * (`**ACCEPT**` opening a line), and H44 through `H44_VERDICT_MARKER`. Both
 * live in `check-half-states.mjs`, and the repair direction their headers name
 * is the WRITE side. The inline heading above reads as a record here and as
 * no verdict at all to H48, so a record written that way is an ACCEPT the
 * patrol never sees.
 *
 * So the seat writes every verdict comment, ACCEPT, REWORK and REJECT alike,
 * from the ONE template in `references/l1-review-checklist.md`: the heading
 * with no verdict word on it, then the verdict line as the first line under
 * it, `**ACCEPT** · head … · read …`, carrying the tip AND the UTC stamp a
 * seat text owes (`reading-discipline.md`). `--self-test` reads that template
 * out of the checklist, renders it for each verdict word and pins every
 * rendering against this file's reading and against the markers it IMPORTS
 * from `check-half-states.mjs`, and asks H44's own predicate
 * (`h44UntimestampedReading`, imported too) whether the filled line is a
 * reading with no time. ⛔ A marker is never re-spelled here: each verdict
 * is held to the ACCEPT marker with its word swapped, derived from the
 * imported source, and to the marker that file exports under
 * `<WORD>_VERDICT_MARKER` wherever it exports one (REWORK, beside ACCEPT;
 * REJECT has none, and H48 does not read it).
 *
 * ⛔ No network, no I/O, one import (the entry predicate): a body in, a
 * reading out. Only `--self-test` reads a file and loads
 * `check-half-states.mjs`, lazily, from inside the run: that file imports
 * this one, so a static import back would be a cycle, and the dispatch below
 * never awaits at module scope, so the lazy load finds this module settled
 * (a top-level await here would deadlock it; `check-half-states.mjs` measures
 * that shape).
 */

import { isEntrypoint } from '../invoked-as.mjs';

/**
 * The seat's record, as a heading line — line-anchored, an optional leading
 * blockquote, no `g` flag (so two reads of one body agree). A `###`
 * sub-heading or a mention in prose (the landing comment is told ⛔ 不复述
 * `## 席位核对`) is no record.
 */
export const SEAT_RECORD_MARKER = /^\s*>?\s*## 席位核对/m;

/** The verdict words a record can carry; only the first lands a pull. */
export const SEAT_RECORD_VERDICTS = Object.freeze(['ACCEPT', 'REWORK', 'REJECT']);

const VERDICT_WORD = SEAT_RECORD_VERDICTS.join('|');

/** The inline arm: the heading's own tail, after an optional separator. */
const INLINE_VERDICT = new RegExp(`^[ \\t]*(?:[—–:：·|-][ \\t]*)*(?:\\*\\*)?(${VERDICT_WORD})(?:\\*\\*)?\\b`, 'u');

/** The below arm: a line under the heading that opens with a verdict word. */
const LINE_VERDICT = new RegExp(`^[ \\t]*>?[ \\t]*(?:\\*\\*)?(${VERDICT_WORD})(?:\\*\\*)?\\b`, 'u');

/**
 * The record a comment body carries: `null` when there is none, else
 * `{ verdict }` with the verdict word, or `null` when none could be read. Pure.
 */
export function seatRecordOf(body) {
  const text = String(body ?? '');
  const m = SEAT_RECORD_MARKER.exec(text);
  if (!m) return null;
  const [headingTail, ...below] = text.slice(m.index + m[0].length).split(/\r?\n/);
  const inline = INLINE_VERDICT.exec(headingTail);
  if (inline) return { verdict: inline[1] };
  for (const line of below) {
    const v = LINE_VERDICT.exec(line);
    if (v) return { verdict: v[1] };
  }
  return { verdict: null };
}

/** Does this comment body carry a seat record whose verdict is ACCEPT? Pure. */
export function seatRecordAccepts(body) {
  return seatRecordOf(body)?.verdict === 'ACCEPT';
}

// ---------------------------------------------------------------------------
// --self-test: the written template, pinned against every reader
// ---------------------------------------------------------------------------

/** The file the seat writes its verdict comments from, relative to the repo root. */
const TEMPLATE_PATH = '.claude/skills/pm-dispatch/references/l1-review-checklist.md';

/**
 * Every fenced block of a markdown text whose lines carry a record heading:
 * the template candidates. `[]` for none; more than one is the caller's
 * refusal, never a choice made here. Pure.
 */
function templateBlocks(text) {
  const blocks = [];
  let open = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^[ \t]*(?:`{3,}|~{3,})/.test(line)) {
      if (open === null) open = [];
      else {
        if (open.some((l) => SEAT_RECORD_MARKER.test(l))) blocks.push(open.join('\n'));
        open = null;
      }
      continue;
    }
    if (open !== null) open.push(line);
  }
  return blocks;
}

/** The template's verdict slot: the one `ACCEPT` it carries, swapped for `verdict`. */
const renderTemplate = (block, verdict) => block.replace(/\bACCEPT\b/g, verdict);

/**
 * The template's two reading slots, and what a seat fills them with: the head
 * tip (a hex short sha, the `tree` reading H44 looks for) and the UTC stamp
 * (`reading-discipline.md` spells it `YYYY-MM-DDThh:mmZ`).
 */
const SHA_SLOT = 'SHA8';
const STAMP_SLOT = 'YYYY-MM-DDThh:mmZ';
const fillSlots = (text) => text.replace(SHA_SLOT, '0123abcd').replace(STAMP_SLOT, '2026-12-04T10:20Z');

/** The rendering with the ` · ` segment that carries the stamp slot cut: the stampless control. Pure. */
const withoutStamp = (text) => text.split('\n').map((line) => line.split(' · ').filter((seg) => !seg.includes(STAMP_SLOT)).join(' · ')).join('\n');

/**
 * Why `body` is NOT a canonical `verdict` comment: `[]` when it is. `markers`
 * holds the line markers this verdict must meet (`accept`, `perVerdict`,
 * `anyVerdict`). The canonical shape: a record heading carrying no verdict
 * word, its first non-blank line under it met by every line marker, the
 * record reading `verdict`, and, for REWORK and REJECT, no ACCEPT anywhere
 * H48 would see one. Pure.
 */
function canonicalVerdictProblems(body, verdict, markers) {
  const text = String(body ?? '');
  const problems = [];
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => SEAT_RECORD_MARKER.test(line));
  if (at === -1) return ['no `## 席位核对` heading opens a line'];
  // Any verdict word on the heading, not only one the inline arm reads (`— L1 REWORK @` is none).
  if (new RegExp(`\\b(?:${VERDICT_WORD})\\b`).test(lines[at])) problems.push('the heading itself carries a verdict word');
  const first = lines.slice(at + 1).find((line) => line.trim() !== '');
  if (first === undefined) problems.push('no line under the heading');
  else {
    for (const marker of markers.perVerdict) {
      if (!marker.test(first)) problems.push(`the first line under the heading misses ${marker}`);
    }
    if (!markers.anyVerdict.test(first)) problems.push('the first line under the heading misses `H44_VERDICT_MARKER`');
  }
  const read = seatRecordOf(text)?.verdict ?? null;
  if (read !== verdict) problems.push(`the record reads ${read} here, not ${verdict}`);
  if (verdict !== 'ACCEPT' && markers.accept.test(text)) problems.push('H48 would read this as an ACCEPT');
  return problems;
}

/**
 * The battery roster and its floor (AGENTS.md, Writing a `--self-test`): the
 * NAMES are pinned, each with its minimum case count, and the roster's own
 * size beside it, so a battery deleted or emptied reds by name.
 */
const SELF_TEST_BATTERIES = Object.freeze({
  'the imported markers: present, and the ACCEPT word derivable': 3,
  'the template: one block in the checklist, one verdict slot': 3,
  'every verdict rendered from the template reads canonically': 3,
  'a REWORK or REJECT rendering never reads as ACCEPT': 2,
  'the filled verdict line carries a stamp H44 accepts': 8,
  'the live free-form spellings are refused, each for its named problem': 7,
});
const SELF_TEST_BATTERY_FLOOR = 6;

// Set as the self-test's last statement, after its verdict prints; the
// dispatch refuses a run that returned without it (AGENTS.md: the handshake).
let selfTestReachedVerdict = false;

async function selfTest() {
  const seen = new Map();
  let current = null;
  let failed = 0;
  const battery = (name) => { current = name; seen.set(name, seen.get(name) ?? 0); };
  const t = (label, actual, expected) => {
    seen.set(current, (seen.get(current) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) {
      failed += 1;
      console.error(`  ✗ [${current}] ${label}\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`);
    }
  };

  const halfStates = await import('./check-half-states.mjs');
  const { readFileSync } = await import('node:fs');
  const { ACCEPT_VERDICT_MARKER: accept, H44_VERDICT_MARKER: anyVerdict, h44UntimestampedReading: untimestamped } = halfStates;

  battery('the imported markers: present, and the ACCEPT word derivable');
  t('`ACCEPT_VERDICT_MARKER` is a RegExp exported by check-half-states.mjs', accept instanceof RegExp, true);
  t('`H44_VERDICT_MARKER` is a RegExp exported by check-half-states.mjs', anyVerdict instanceof RegExp, true);
  t('the ACCEPT marker spells its word exactly once, so a swap derives the others', (String(accept?.source).match(/ACCEPT/g) ?? []).length, 1);
  if (!(accept instanceof RegExp) || !(anyVerdict instanceof RegExp)) {
    console.error('\n✗ seat-record self-test: the markers did not import; nothing below can be judged.');
    process.exitCode = 1;
    return;
  }
  const markersFor = (verdict) => {
    const derived = verdict === 'ACCEPT' ? accept : new RegExp(accept.source.replace('ACCEPT', verdict), accept.flags);
    const exported = halfStates[`${verdict}_VERDICT_MARKER`];
    return { accept, anyVerdict, perVerdict: exported instanceof RegExp && verdict !== 'ACCEPT' ? [derived, exported] : [derived] };
  };

  battery('the template: one block in the checklist, one verdict slot');
  const checklist = readFileSync(new URL(`../../${TEMPLATE_PATH}`, import.meta.url), 'utf8');
  const blocks = templateBlocks(checklist);
  t(`${TEMPLATE_PATH} carries exactly one fenced block with a record heading`, blocks.length, 1);
  const template = blocks[0] ?? '';
  t('the block carries exactly one verdict slot (`ACCEPT`)', (template.match(/\bACCEPT\b/g) ?? []).length, 1);
  t('the extractor is capable of failing: a text with no template, and one with two', [templateBlocks('# x\n\n```\nplain\n```\n').length, templateBlocks(`\`\`\`\n${template}\n\`\`\`\n\`\`\`\n${template}\n\`\`\``).length], [0, 2]);

  battery('every verdict rendered from the template reads canonically');
  for (const verdict of SEAT_RECORD_VERDICTS) {
    t(`${verdict}: the rendered template is canonical`, canonicalVerdictProblems(renderTemplate(template, verdict), verdict, markersFor(verdict)), []);
  }

  battery('a REWORK or REJECT rendering never reads as ACCEPT');
  for (const verdict of SEAT_RECORD_VERDICTS.filter((v) => v !== 'ACCEPT')) {
    const rendered = renderTemplate(template, verdict);
    t(`${verdict}: H48's ACCEPT marker does not match, and this file's reading does not accept`, [accept.test(rendered), seatRecordAccepts(rendered)], [false, false]);
  }

  battery('the filled verdict line carries a stamp H44 accepts');
  t('`h44UntimestampedReading` is a function exported by check-half-states.mjs', typeof untimestamped, 'function');
  t(`the template carries exactly one \`${SHA_SLOT}\` slot and one \`${STAMP_SLOT}\` slot`, [template.split(SHA_SLOT).length - 1, template.split(STAMP_SLOT).length - 1], [1, 1]);
  for (const verdict of SEAT_RECORD_VERDICTS) {
    const rendered = renderTemplate(template, verdict);
    t(`${verdict}: the filled rendering is no untimestamped reading`, untimestamped(fillSlots(rendered)), null);
    // The control: the same line with its stamp segment cut is the form H44 calls malformed.
    t(`${verdict}: control — the stampless rendering is a hit on its tip`, untimestamped(fillSlots(withoutStamp(rendered)))?.kind ?? null, 'tree');
  }

  battery('the live free-form spellings are refused, each for its named problem');
  const refusedFor = (body, verdict, problem) => canonicalVerdictProblems(body, verdict, markersFor(verdict)).includes(problem);
  const noHeading = 'no `## 席位核对` heading opens a line';
  const onHeading = 'the heading itself carries a verdict word';
  const missLine = (verdict) => `the first line under the heading misses ${markersFor(verdict).perVerdict[0]}`;
  t('`L1-a verdict: **REWORK** at head` — no heading, the word not at line start', refusedFor('L1-a verdict: **REWORK** at head `0123abcd`', 'REWORK', noHeading), true);
  t('`**Verdict: REWORK.**` — the bold opens on another word', refusedFor('## 席位核对\n\n**Verdict: REWORK.**', 'REWORK', missLine('REWORK')), true);
  t('`## 席位核对 — L1 REWORK @` — the verdict on the heading', refusedFor('## 席位核对 — L1 REWORK @ `0123abcd`\n\n1. 范围 ✓', 'REWORK', onHeading), true);
  t('`## 席位核对 — ACCEPT · …` — the inline heading H48 never sees', refusedFor('## 席位核对 — ACCEPT · domain:skills#2\n\n1. 范围 ✓', 'ACCEPT', missLine('ACCEPT')), true);
  t('`**Accept**` — a lowercase verdict is malformed', refusedFor('## 席位核对\n**Accept** · head `0123abcd`', 'ACCEPT', missLine('ACCEPT')), true);
  t('the verdict line below a checklist line — not the first line under the heading', refusedFor('## 席位核对\n1. 范围 ✓\n**ACCEPT** · head `0123abcd`', 'ACCEPT', missLine('ACCEPT')), true);
  t('`**L1-a · ACCEPT · #N @ …**` — the live bold line, no heading over it', refusedFor('**L1-a · ACCEPT · #39606 @ `428eb43d50` · Area: ot-build · read 2026-12-04T10:20Z**', 'ACCEPT', noHeading), true);

  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor.push(`the roster declares ${declared.length} batteries, below its pinned ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of seen.keys()) if (!declared.includes(name)) floor.push(`battery "${name}" ran but is not declared`);
  for (const name of declared) {
    const n = seen.get(name) ?? 0;
    if (n < SELF_TEST_BATTERIES[name]) floor.push(n === 0 ? `battery "${name}" DID NOT RUN` : `battery "${name}" ran ${n} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}`);
  }
  for (const message of floor) console.error(`✗ self-test floor: ${message}`);
  failed += floor.length;

  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  if (failed > 0) {
    console.error(`\n✗ seat-record self-test: ${failed} failure(s) (cases and floor).`);
    process.exitCode = 1;
    return;
  }
  const own = SEAT_RECORD_VERDICTS.filter((v) => halfStates[`${v}_VERDICT_MARKER`] instanceof RegExp);
  console.log(`✓ seat-record self-test: ${total} cases across ${declared.length} batteries pass (verdicts with an exported marker of their own: ${own.join(', ') || 'none'}).`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    // ⛔ Never `await` here: a top-level await keeps this module unsettled, and the
    // self-test's lazy load of check-half-states.mjs (which imports this file) deadlocks.
    selfTest().then(
      () => {
        if (selfTestReachedVerdict || process.exitCode) return;
        console.error('\n✗ seat-record self-test: selfTest() returned without reaching its verdict — a run that never finished is not a pass.');
        process.exitCode = 1;
      },
      (err) => {
        console.error(`\n✗ seat-record self-test threw: ${err?.stack ?? err}`);
        process.exitCode = 1;
      },
    );
  } else {
    console.error('usage: node scripts/pm/seat-record.mjs --self-test   (a library otherwise; import it)');
    process.exitCode = 2;
  }
}
