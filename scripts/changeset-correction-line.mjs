// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// changeset-correction-line -- the PR-body declaration that settles a
// DELIBERATE CORRECTION of somebody else's pending changeset, read for
// `check-empty-changeset.mjs` and nothing else.
//
// ## What is ruled (ruling A on #42615, ruling record 7930334339, 2026-12-21)
//
// `check-empty-changeset.mjs` refuses every `M`/`D` row on a `.changeset/*.md`
// that exists on the merge base, and names two classes because the diff shape
// cannot tell them apart (ruling D on #17712, #18160): COLLISION (an accident,
// restore theirs) and DELIBERATE CORRECTION (this PR made a pending note false
// and rewrote it, keep the edit). Before this ruling the second class had no
// way to go green: it was declared in prose, confirmed by the seat's record,
// and the check stayed red anyway.
//
// The ruling makes the declaration the switch, the same shape `skip-changeset`
// already has for its own case. One line per corrected note, in the PR body:
//
//   Changeset-correction: .changeset/FILE.md — REASON
//
// and exactly the files named there are settled. What it does NOT do, each a
// clause of the ruling:
//
//   - an UNNAMED foreign row is never cleared -- a collision author does not
//     name the note they overwrote, so COLLISION keeps its red;
//   - a line naming a file this PR does not modify or delete clears nothing and
//     is reported, so a stale or mistyped line cannot read as a settlement;
//   - a malformed line (no `.changeset/` path, no reason, or a placeholder
//     left as printed: `FILE.md`, `REASON`, or a reason whose first word is
//     the bare `REASON`) is ignored and reported, never
//     guessed at: the refusal prints the line with the file filled in, so a
//     paste of it unedited must not settle the note it names;
//   - no verdict of any other kind moves: `--diff-filter=MD`, `--no-renames`,
//     the merge-base derivation and the two exemptions are untouched, and the
//     empty-frontmatter rule still judges the corrected file.
//
// ## Where the body comes from
//
// The GitHub Actions event payload on disk, `$GITHUB_EVENT_PATH` -- the way
// `check-changeset-no-major.mjs` reads the clause-② line in the same job. The
// body never passes through a shell, so no `${{ }}` interpolation of author
// text exists to be injected through. No payload (a local run, the CLI) means
// no declarations: the check behaves exactly as it did before the ruling.
//
// Every string here that echoes body text quotes it with `JSON.stringify` and
// strips the workflow-command metacharacters, because a body line is author
// input and the runner reads `::` at the start of any stdout line as a command.
//
// Kept apart from `check-empty-changeset.mjs` because that file is past the
// size where a new concern goes into a sibling module; it adds only the calls.

import { readFileSync } from 'node:fs';

/** The machine key, spelled exactly as ruled. */
export const CORRECTION_KEY = 'Changeset-correction';

/** The line an author writes, with placeholders, for prescriptions. */
export const CORRECTION_LINE_SHAPE = `${CORRECTION_KEY}: .changeset/FILE.md — REASON`;

// A line-start key, optionally indented or bulleted. It matches case-blind and
// takes one space, tab or hyphen, or nothing, between the two words, so exactly those
// near spellings (`changeset-correction`, `Changeset correction`,
// `ChangesetCorrection`, ...) are REPORTED as malformed. Any other near spelling
// -- a bolded key, a block quote, an underscore, a plural -- matches nothing and
// is silently no line at all. Only the exact spelling ever settles anything.
const KEY_LINE = /^[ \t]*(?:[-*][ \t]+)?(changeset[ \t-]?correction)[ \t]*:(.*)$/i;
// The path, optionally in backticks, then a dash separator and a reason.
const VALUE = /^`?(\.changeset\/[^\s`]+\.md)`?(.*)$/;
const REASON = /^[ \t]+(?:—|–|--|-)[ \t]*(\S.*)$/;
const FENCE = /^[ \t]*(?:```|~~~)/;
// The placeholders `CORRECTION_LINE_SHAPE` prints, compared case-blind once
// backticks, quotes, brackets and trailing punctuation are stripped. A reason or
// a file equal to one is the printed line pasted back unedited, not a declaration.
const PLACEHOLDER_REASON = /^REASON$/i;
const PLACEHOLDER_FILE = /^\.changeset\/FILE\.md$/i;
const bare = (text) => text.trim().replace(/^[`'"<[(\s]+/, '').replace(/[`'">\]).,;:!\s]+$/, '');
// A reason that merely STARTS with the placeholder is printed text pasted with
// whatever followed it, not a declaration: its first whitespace-delimited token,
// with only wrapping backticks, quotes and brackets peeled, is the bare `REASON`.
// Compared case-sensitively, as printed, so prose such as `Reason: ...` or
// `REASON: ...` still reads as a reason.
const PLACEHOLDER_FIRST_TOKEN = /^[`'"<[(]*REASON[`'">\])]*(?:\s|$)/;

const clip = (text, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Every `Changeset-correction:` line in a PR body.
 *
 * Lines inside a fenced code block are examples, not declarations, and are
 * skipped. A line whose key is spelled otherwise, whose value names no
 * `.changeset/*.md` path, which carries no reason after the dash, or whose
 * path or reason is still the printed placeholder is `malformed`: it settles
 * nothing and the caller reports it.
 *
 * @param {string|null|undefined} body
 * @returns {{ entries: { file: string, reason: string }[], malformed: { line: string, why: string }[] }}
 */
export function readCorrectionLines(body) {
  const entries = [];
  const malformed = [];
  let fenced = false;
  for (const raw of String(body ?? '').split(/\r?\n/)) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const key = KEY_LINE.exec(raw);
    if (!key) continue;
    const line = clip(raw.trim());
    if (key[1] !== CORRECTION_KEY) {
      malformed.push({ line, why: `the key is spelled ${JSON.stringify(key[1])}; only ${JSON.stringify(CORRECTION_KEY)} is read` });
      continue;
    }
    const value = VALUE.exec(key[2].trim());
    if (!value) {
      malformed.push({ line, why: 'it names no .changeset/FILE.md path right after the colon' });
      continue;
    }
    if (PLACEHOLDER_FILE.test(value[1])) {
      malformed.push({ line, why: 'its path is the placeholder .changeset/FILE.md; name the corrected note itself' });
      continue;
    }
    const reason = REASON.exec(value[2]);
    if (!reason) {
      malformed.push({ line, why: 'it carries no REASON after a dash, and the reason is what the reviewer reads' });
      continue;
    }
    if (PLACEHOLDER_REASON.test(bare(reason[1])) || PLACEHOLDER_FIRST_TOKEN.test(reason[1].trim())) {
      malformed.push({ line, why: 'its reason is the placeholder REASON, pasted as printed; say what this PR changed under the note' });
      continue;
    }
    if (!entries.some((e) => e.file === value[1])) entries.push({ file: value[1], reason: clip(reason[1].trim()) });
  }
  return { entries, malformed };
}

/**
 * Splits the foreign rows into the ones a correction line names and the ones it
 * does not, and lists the named files that are not foreign rows of this diff.
 *
 * @param {{ file: string, status: string }[]} foreign rows from `scanForeign()`
 * @param {{ file: string, reason: string }[]} entries from {@link readCorrectionLines}
 */
export function settleForeign(foreign, entries) {
  const byFile = new Map(entries.map((e) => [e.file, e.reason]));
  const settled = foreign.filter((r) => byFile.has(r.file)).map((r) => ({ ...r, reason: byFile.get(r.file) }));
  const unsettled = foreign.filter((r) => !byFile.has(r.file));
  const stray = entries.filter((e) => !foreign.some((r) => r.file === e.file));
  return { settled, unsettled, stray };
}

/**
 * The whole reading for one diff and one body: the settlement, the malformed
 * lines, and whether route 0 of `Require a changeset` is settled -- the diff has
 * foreign rows and the body names every one. A diff with NO foreign rows never
 * settles route 0: such a PR simply forgot its changeset.
 *
 * @param {{ file: string, status: string }[]} foreign rows from `scanForeign()`
 * @param {string|null|undefined} body the PR body, `null` when there is none
 */
export function judgeCorrections(foreign, body) {
  const { entries, malformed } = readCorrectionLines(body);
  const settlement = settleForeign(foreign, entries);
  return { ...settlement, malformed, routeZeroSettles: foreign.length > 0 && settlement.unsettled.length === 0 };
}

/**
 * The PR body out of a GitHub Actions event payload, or `null` when there is
 * none to read. `null` means "no declarations", which is the enforcing reading.
 *
 * @param {string|null|undefined} path
 * @returns {string|null}
 */
export function readEventBody(path) {
  if (!path) return null;
  try {
    const body = JSON.parse(readFileSync(path, 'utf8'))?.pull_request?.body;
    return typeof body === 'string' ? body : null;
  } catch {
    return null;
  }
}

// Workflow-command escaping for annotation data, the actions/toolkit rule.
const escapeData = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/**
 * The lines that report a reading: one notice per settled note, one warning per
 * stray name or malformed line. Returned, not printed, so the self-test can read
 * them and the caller picks the stream.
 *
 * @param {{ settled: { file: string, status: string, reason: string }[], stray: { file: string }[] }} settlement
 * @param {{ line: string, why: string }[]} malformed
 * @param {{ annotate?: boolean }} [opts] `false` prints plain log lines instead of annotations
 * @returns {string[]}
 */
export function renderCorrectionReading({ settled, stray }, malformed, { annotate = true } = {}) {
  const out = [];
  for (const { file, status, reason } of settled) {
    const text = `${file} is a DELIBERATE CORRECTION of somebody else's pending release note (${status === 'D' ? 'deleted' : 'changed'} by this PR), named on this PR by its ${CORRECTION_KEY} line with the reason ${JSON.stringify(reason)}. It is settled here and refused no longer; any foreign changeset row the PR body does not name stays refused.`;
    out.push(annotate ? `::notice file=${file}::${escapeData(text)}` : `Settled: ${text}`);
  }
  for (const { file } of stray) {
    const text = `A ${CORRECTION_KEY} line names ${JSON.stringify(file)}, which this PR neither changes nor deletes against the merge base, so the line clears nothing. Correct the path, or delete the line.`;
    out.push(annotate ? `::warning::${escapeData(text)}` : `Not settled: ${text}`);
  }
  for (const { line, why } of malformed) {
    const text = `A ${CORRECTION_KEY} line was ignored because ${why}: ${JSON.stringify(line)}. The shape is ${JSON.stringify(CORRECTION_LINE_SHAPE)}, one line per corrected note.`;
    out.push(annotate ? `::warning::${escapeData(text)}` : `Ignored: ${text}`);
  }
  return out;
}
