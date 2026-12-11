// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * post-stamped.verdict-lines — a `## Contract review` record's FINDING lines, judged before the write by the reader
 * the queue guard judges them with later. A sibling module of `post-stamped.mjs` (`.claude/agents/os-dev.md`: a new
 * concern in a file over 1,000 lines goes to a sibling module); `recordKeyedLineRefusals` there appends these rows
 * to its own, so the one refusal a `--comment` write meets names every line that will not read. No entrypoint:
 * nothing runs on import.
 *
 * The reader is `contractReviewRecordReading` (`record-recognisers.mjs`), the `reading` the queue guard loads
 * (`loadRecordRecognisers`, `check-governed-queue-guard.mjs`) and hands `recordPassVerdict`. It is imported, ⛔ never
 * restated, and ⛔ never widened from here: a phrasing it does not take is refused at the write, so the reviewer
 * fixes the record while it can still be fixed, instead of the queue refusing it at a seat landing (AGENTS.md: reject
 * off-spec input at authoring, never accept a dialect).
 *
 * Only a record whose ONE `VERDICT:` line reads PASS is judged, because PASS is the only verdict the queue clears on.
 * Two rows, each a line the author meant one way and the reader reads another:
 *   unreadable   a must-fix/should-fix mention the reader cannot attribute (`must-fix 0 · should-fix 0`): the queue
 *                refuses the whole record. Write the denial `No must-fix, no should-fix.`, or name the finding at the
 *                line's lead, `S1 (should-fix) — …`.
 *   closed-open  a finding the reader reads OPEN although the record says it is closed: its own graded line carries a
 *                closing word after the paren and a colon (`F1 (must-fix on SHA): fixed.`), or another line names the same id followed directly by a closing word
 *                (`S1 closed.`, even `S1: closed`, beside the graded `S1 (should-fix) — …` line). A graded line is
 *                OPEN whatever follows it, so a delta record names what it closes by id alone, `S1: closed`, and does
 *                not restate the graded line.
 * A finding that is graded and NOT said to be closed is a legitimate open finding (a PASS that earns a delta review)
 * and is never refused here; a line with no grade word and no open id (`S1 closed.` alone) reads as nothing and is
 * not refused either: the queue reads it the same way.
 */

import { contractReviewRecordReading } from './record-recognisers.mjs';

/** The key the refusal rows carry, and the spelling the refusal prints for it. */
export const VERDICT_LINE_KEY = 'Finding-line';
export const VERDICT_LINE_SPELLING =
  'a clean round as `No must-fix, no should-fix.`; an open finding at the line\'s lead as `S1 (should-fix) — …` or `F1 (must-fix) — …`; a finding a delta record closes by id alone, `S1: closed`, with its graded line NOT restated in that record';

/** The same words right after the graded paren and a colon (`F1 (must-fix on SHA): fixed.`): the graded line's own closure. */
const GRADED_CLOSURE = /\)\s*[*_]*\s*:\s*[*_]*\s*(?:closed|fixed|resolved|addressed)\b/iu;

/**
 * A line that CLOSES `id`: the id at the line's lead (past list, bold and quote decoration), then at most one `:`, `—`
 * or `-`, then the closing word directly (`S1 closed.`, `S1: closed`, `- **S1: closed.**`). A closing word anywhere
 * else on the line is not a closure: `S1 is not fixed by this PR` and `S1 will be fixed in #N` keep S1 open.
 */
const idCloser = (id) => new RegExp(`^[\\s>*_\\-+]*(?:\\d+[.)]\\s+)?[*_]*${id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}[*_]*\\s*(?:[:—-]\\s*)?[*_]*\\s*(?:closed|fixed|resolved|addressed)\\b`, 'iu');

const cut = (line) => String(line).replace(/\s+/gu, ' ').trim().slice(0, 160);

/**
 * The finding-line problems in a body that IS a PASS `## Contract review` record, read by the queue guard's own reader.
 * @param {string} body
 * @returns {{ key: string, why: string, line: string }[]} empty when the body is not a PASS record or every line reads.
 */
export function recordVerdictLineRefusals(body) {
  const text = String(body ?? '');
  const reading = contractReviewRecordReading(text);
  const verdicts = Array.isArray(reading?.verdicts) ? reading.verdicts : [];
  if (verdicts.length !== 1 || verdicts[0] !== 'PASS') return [];
  const rows = [];
  for (const line of reading?.findings?.unreadable ?? []) {
    rows.push({ key: VERDICT_LINE_KEY, line: cut(line), why: 'the queue guard\'s reader (`contractReviewRecordReading`) cannot attribute this must-fix/should-fix mention, so the queue refuses the WHOLE record at landing.' });
  }
  const lines = text.split(/\r?\n/u);
  for (const finding of reading?.findings?.open ?? []) {
    const own = String(finding?.line ?? '');
    const id = typeof finding?.id === 'string' && finding.id !== '' ? finding.id : null;
    const closer = GRADED_CLOSURE.test(own) ? own : id === null ? null : lines.find((l) => l !== own && idCloser(id).test(l)) ?? null;
    if (closer === null) continue;
    const named = id === null ? `a ${finding.grade}` : `${id} (${finding.grade})`;
    rows.push({ key: VERDICT_LINE_KEY, line: cut(closer), why: `this record says ${named} is closed, yet the reader reads it OPEN from its graded line \`${cut(own).slice(0, 80)}\`, so the queue refuses the record at landing: a graded line is open whatever follows it.` });
  }
  return rows;
}
