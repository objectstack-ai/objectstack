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
//   - a malformed line (no `.changeset/` path; no reason, or a reason with no
//     letter or digit in it, such as a bare dash, `--` or punctuation alone;
//     or a placeholder left as printed: a path whose first word is
//     `.changeset/FILE.md`, or a reason whose first word is the bare `REASON`,
//     each compared with every surrounding quote, bracket and punctuation mark
//     peeled) is ignored and reported, never guessed at;
//   - no message the gate prints carries the key followed by anything but the
//     placeholder path `.changeset/FILE.md` (see "One invariant" below), so a
//     paste of any printed text, from any key it shows, lands on the
//     placeholder and is malformed: no printed text can settle a note;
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
// ## One invariant: the key is printed only before the placeholder path
//
// A printed message that showed the key followed by a REAL path could be pasted
// back into the body and settle that note on text the gate wrote. So, by
// construction: the key with its colon is printed only inside
// `CORRECTION_LINE_SHAPE`, whose path is the placeholder; a warning about a line
// names the file and the problem in its own words and never quotes the line;
// and every value that came from outside (a reason, a named file, a path in the
// diff) is printed through `keyFree()`, which writes the colon after any
// spelling of the key as the JSON escape for a colon, so author text cannot
// print a key either. `check-empty-changeset.mjs --self-test` renders every
// message for every class of author input and asserts the invariant directly.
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
// The placeholders `CORRECTION_LINE_SHAPE` prints. The gate prints the line,
// and quotes it back inside its own warnings, so a placeholder reaches a paste
// wrapped in, or followed by, any punctuation its printed text carries: quotes
// (JSON-escaped ones too), backticks, brackets, full stops, commas, colons. A
// word is therefore compared PEELED, with every such mark stripped from BOTH
// ends. The first word of the path and the first word of the reason are each
// compared that way, so a placeholder is malformed whatever punctuation or text
// follows it. The reason's word is compared case-sensitively, as printed, so
// prose such as `Reason: ...` or `REASONABLE fix` still reads as a reason; a
// whole reason that is the word alone is refused in any case.
const PEEL_LEAD = /^[\s`'"\\<[({.,;:!?…“”‘’「」『』—–-]+/;
const PEEL_TRAIL = /[\s`'"\\>\]}).,;:!?…“”‘’「」『』]+$/;
const peel = (word) => String(word).replace(PEEL_LEAD, '').replace(PEEL_TRAIL, '');
const firstWord = (text) => peel(peel(text).split(/\s+/)[0] ?? '');
const PLACEHOLDER_REASON_WORD = 'REASON';
const PLACEHOLDER_FILE_WORD = peel('.changeset/FILE.md').toLowerCase();
const isPlaceholderFile = (text) => firstWord(text).toLowerCase() === PLACEHOLDER_FILE_WORD;
const isPlaceholderReason = (text) => firstWord(text) === PLACEHOLDER_REASON_WORD || peel(text).toLowerCase() === 'reason';
// A reason is something a reviewer can read: a bare dash, `--`, a closing quote
// or any run of punctuation carries no letter or digit, so it is no reason.
const isEmptyReason = (text) => !/[\p{L}\p{N}]/u.test(String(text));

const clip = (text, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// Any spelling of the key the reader would read as a key: the two words, one
// space, tab or hyphen or nothing between them, then a colon.
const KEY_WITH_COLON = /(changeset[ \t-]?correction[ \t]*):/gi;

/**
 * A value from outside the gate (a reason, a named file, a path in the diff),
 * made safe to print: the colon after any spelling of the key is written as the
 * JSON escape for a colon, so no printed message shows the key before a real
 * path. Inside a `JSON.stringify` quote the escape decodes to the same text.
 *
 * @param {string} text
 * @returns {string}
 */
export const keyFree = (text) => String(text).replace(KEY_WITH_COLON, '$1\\u003a');

/** `JSON.stringify`, then {@link keyFree}: a quote of outside text that prints no key. */
const quote = (text) => keyFree(JSON.stringify(String(text)));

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
 * A malformed entry carries the line's number in the body and the file it
 * names (or `null`), never the line itself: a warning that quoted the author's
 * line would print the key before a real path.
 *
 * @returns {{ entries: { file: string, reason: string }[], malformed: { lineNo: number, file: string|null, why: string }[] }}
 */
export function readCorrectionLines(body) {
  const entries = [];
  const malformed = [];
  let fenced = false;
  let lineNo = 0;
  for (const raw of String(body ?? '').split(/\r?\n/)) {
    lineNo += 1;
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const key = KEY_LINE.exec(raw);
    if (!key) continue;
    const value = VALUE.exec(key[2].trim());
    const placeholderPath = isPlaceholderFile(key[2]) || (value && isPlaceholderFile(value[1]));
    const at = { lineNo, file: value && !placeholderPath ? value[1] : null };
    if (key[1] !== CORRECTION_KEY) {
      malformed.push({ ...at, why: `the key is spelled ${JSON.stringify(key[1])}; only ${JSON.stringify(CORRECTION_KEY)} is read` });
      continue;
    }
    if (placeholderPath) {
      malformed.push({ ...at, why: 'its path is the placeholder .changeset/FILE.md; name the corrected note itself' });
      continue;
    }
    if (!value) {
      malformed.push({ ...at, why: 'it names no .changeset/FILE.md path right after the colon' });
      continue;
    }
    const reason = REASON.exec(value[2]);
    if (!reason || isEmptyReason(reason[1])) {
      malformed.push({ ...at, why: 'it carries no REASON after a dash (a dash or punctuation alone is none), and the reason is what the reviewer reads' });
      continue;
    }
    if (isPlaceholderReason(reason[1])) {
      malformed.push({ ...at, why: 'its reason is the placeholder REASON, left as printed; say what this PR changed under the note' });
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
// And for a property value (`file=`), where `:` and `,` are separators too.
export const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

/**
 * The lines that report a reading: one notice per settled note, one warning per
 * stray name or malformed line. Returned, not printed, so the self-test can read
 * them and the caller picks the stream.
 *
 * @param {{ settled: { file: string, status: string, reason: string }[], stray: { file: string }[] }} settlement
 * @param {{ lineNo: number, file: string|null, why: string }[]} malformed
 * @param {{ annotate?: boolean }} [opts] `false` prints plain log lines instead of annotations
 * @returns {string[]}
 */
export function renderCorrectionReading({ settled, stray }, malformed, { annotate = true } = {}) {
  const out = [];
  for (const { file, status, reason } of settled) {
    const text = `${keyFree(file)} is a DELIBERATE CORRECTION of somebody else's pending release note (${status === 'D' ? 'deleted' : 'changed'} by this PR), named on this PR by its ${CORRECTION_KEY} line with the reason ${quote(reason)}. It is settled here and refused no longer; any foreign changeset row the PR body does not name stays refused.`;
    out.push(annotate ? `::notice file=${escapeProperty(file)}::${escapeData(text)}` : `Settled: ${text}`);
  }
  for (const { file } of stray) {
    const text = `A ${CORRECTION_KEY} line names ${quote(file)}, which this PR neither changes nor deletes against the merge base, so the line clears nothing. Correct the path, or delete the line.`;
    out.push(annotate ? `::warning::${escapeData(text)}` : `Not settled: ${text}`);
  }
  // The line is named by its number and its file, never quoted: a quote of the
  // author's line would print the key before a real path. The shape sentence
  // shows the key before the placeholder path only.
  for (const { lineNo, file, why } of malformed) {
    const where = `on line ${lineNo} of the PR body${file ? `, naming ${quote(file)},` : ''}`;
    const text = `A ${CORRECTION_KEY} line ${where} was ignored because ${why}. Write it as \`${CORRECTION_LINE_SHAPE}\` with FILE and REASON replaced, one line per corrected note.`;
    out.push(annotate ? `::warning::${escapeData(text)}` : `Ignored: ${text}`);
  }
  return out;
}
