// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reader of a version's release notes (#47808).
 *
 * A version carries ONE Markdown text, `release_notes`. An author may split it
 * into two parts, for administrators and for developers, each in several
 * languages, with marker lines:
 *
 * ```md
 * <!-- notes:administrators en -->
 * Contracts are approved before they are signed.
 *
 * <!-- notes:developers en -->
 * 1. Run `os migrate plan`.
 *
 * <!-- notes:administrators zh-Hans
 * 合同先审批，再签署。
 * -->
 * ```
 *
 * - An **open** block (`… -->` on the marker line) is visible Markdown. A
 *   **hidden** block is a comment that stays open until a later end mark, so a
 *   reader that knows no markers shows the open blocks only.
 * - A block runs to the next marker line. A plain heading is never a part.
 * - A marker inside a fenced code block is code.
 * - Text with no marker comes back untouched as `common`.
 *
 * The reader never throws and never drops a word: a text that breaks the rules
 * still reaches a console from a publisher who sent it another way. Open text
 * it cannot place goes to `common`, hidden text to `unplaced`, and every broken
 * rule is in `problems` for a publisher's own checks. The one reader for the
 * CLI, the Console and a package's release script: ⛔ no second parser beside it.
 */

import { PackageLocaleSchema } from './package.zod';

/** The parts a release note can be split into, in the order they are shown. */
export const RELEASE_NOTES_PARTS = ['administrators', 'developers'] as const;
export type ReleaseNotesPart = (typeof RELEASE_NOTES_PARTS)[number];

/** One part in one language, as Markdown. Never empty. */
export interface ReleaseNotesBlock {
  part: ReleaseNotesPart;
  /** The tag the author wrote, in the form `PackageLocaleSchema` accepts. */
  language: string;
  text: string;
}

/** What is wrong with the text, for a publisher's checks. A page ignores it. */
export interface ReleaseNotesProblem {
  /** A later release may add a code: keep a default branch when you read it. */
  code:
    | 'malformed-marker'
    | 'unknown-part'
    | 'unknown-language'
    | 'duplicate-part'
    | 'empty-part'
    | 'unclosed-block'
    | 'early-end'
    | 'marker-in-code'
    | 'command-for-administrators';
  severity: 'error' | 'warning';
  /** 1-based line in the text given. */
  line: number;
  message: string;
}

export interface ReleaseNotes {
  /** Text that belongs to no part: shown above both. The whole text when it has no marker. */
  common: string;
  /** The parts as written, in the order written. */
  blocks: ReleaseNotesBlock[];
  /**
   * The words inside a marker's comment that this release cannot place: the
   * part or the language is unknown or missing. ⛔ A page never draws them: the
   * author hid them, and a part or a language that a later release adds is such
   * a text here.
   */
  unplaced: string;
  problems: ReleaseNotesProblem[];
}

/** `<!-- notes:` with a word right after it. `<!-- notes: call Ann -->` is an ordinary comment. */
const MARKER = /^ {0,3}<!--[ \t]*notes:(?=[^\s>])/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const END_MARK = '-->';
/** What an administrator has no terminal for. */
const COMMAND = /^`[ \t]*(?:\$[ \t]+)?(?:os|npx|npm|pnpm)[ \t`]/;

type Report = (problem: Omit<ReleaseNotesProblem, 'severity'> & { severity?: ReleaseNotesProblem['severity'] }) => void;

const isPart = (word: string): word is ReleaseNotesPart => (RELEASE_NOTES_PARTS as readonly string[]).includes(word);

/** The lines that open and close each fenced code block, by opening line. A fence nobody closes opens nothing. */
function fencedRegions(lines: readonly string[]): Map<number, number> {
  const regions = new Map<number, number>();
  // The shortest run already known to have no closing line below, so a text of unclosed fences is read once.
  const open: Record<string, number> = { '`': Infinity, '~': Infinity };
  for (let i = 0; i < lines.length; i++) {
    const run = FENCE.exec(lines[i])?.[1];
    if (run === undefined || run.length >= open[run[0]]) continue;
    let end = -1;
    for (let at = i + 1; at < lines.length && end === -1; at++) {
      const close = FENCE.exec(lines[at])?.[1];
      if (close !== undefined && close[0] === run[0] && close.length >= run.length && lines[at].trim() === close) end = at;
    }
    if (end === -1) {
      open[run[0]] = run.length;
    } else {
      regions.set(i, end);
      i = end;
    }
  }
  return regions;
}

/** The first line that ends in an end mark while no comment is open, or -1. An arrow inside an open text is the author's. */
function strayEnd(lines: readonly string[]): number {
  let open = false;
  return lines.findIndex((raw) => {
    const line = raw.trimEnd();
    for (let at = 0; ;) {
      const next = line.indexOf(open ? END_MARK : '<!--', at);
      if (next === -1) break;
      at = next + (open ? END_MARK.length : 4);
      open = !open;
      if (!open && at === line.length) return false;
    }
    return !open && line.endsWith(END_MARK);
  });
}

/**
 * Where a hidden block ends: the first line that is only an end mark, else the
 * last line that ends in one. An end mark before that line closes the comment
 * for every other Markdown reader, so the words stay in the part here and the
 * author is told.
 */
function closeHidden(body: string[], first: number, report: Report): { inside: string[]; after: string[] } {
  const alone = body.findIndex((line) => line.trim() === END_MARK);
  let close = alone !== -1 ? alone : body.length - 1;
  while (close >= 0 && !body[close].trimEnd().endsWith(END_MARK)) close--;
  const last = close === -1 ? '' : body[close].trimEnd().slice(0, -END_MARK.length);
  const inside = close === -1 ? body : [...body.slice(0, close), last];
  const after = close === -1 ? [] : body.slice(close + 1);
  // An end mark below the close that no comment opened is the author's own: the text was closed too early.
  const early = inside.findIndex((line) => line.includes(END_MARK));
  const stray = early !== -1 ? -1 : strayEnd(after);
  if (early !== -1 || stray !== -1) {
    const second = stray === -1 ? '' : ` Line ${first + close + stray + 2} ends in "${END_MARK}" too.`;
    report({ code: 'early-end', line: first + (early !== -1 ? early : close), message: `"${END_MARK}" ends the hidden text here, so a page that hides comments shows the rest of it.${second} For an arrow, write "→". For code that holds "${END_MARK}", leave this part open: close the comment on its marker line.` });
  }
  if (close === -1) {
    report({ code: 'unclosed-block', line: first - 1, message: `This hidden text is never closed. Write "${END_MARK}" on a line of its own after it.` });
  }
  return { inside, after };
}

/** What stands before and after the first end mark. */
function splitAtEnd(text: string): [string, string] {
  const end = text.indexOf(END_MARK);
  return end === -1 ? [text, ''] : [text.slice(0, end), text.slice(end + END_MARK.length)];
}

/** Steps with a command belong to the developers. A warning: the text is the author's. */
function reportCommands(body: string[], first: number, report: Report): void {
  const regions = fencedRegions(body);
  for (let i = 0; i < body.length; i++) {
    const end = regions.get(i);
    if (end !== undefined || (body[i].match(/`[^`]*`/g) ?? []).some((code) => COMMAND.test(code))) {
      report({ code: 'command-for-administrators', line: first + i, message: 'The administrators part holds a command. An administrator works in the Console: move the step to the developers part.', severity: 'warning' });
    }
    i = end ?? i;
  }
}

/** Read a release note. For any string it never throws, and no text is left out of the answer. */
export function readReleaseNotes(text: string): ReleaseNotes {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const problems: ReleaseNotesProblem[] = [];
  const report: Report = (problem) => {
    problems.push({ severity: 'error', ...problem, line: problem.line + 1 });
  };

  const regions = fencedRegions(lines);
  const markers: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const end = regions.get(i);
    if (end !== undefined) {
      for (let at = i; at < end; at++) {
        if (MARKER.test(lines[at])) {
          report({ code: 'marker-in-code', line: at, message: 'This marker stands in a code block, so it is shown as code and starts no part.', severity: 'warning' });
        }
      }
      i = end;
    } else if (MARKER.test(lines[i])) {
      markers.push(i);
    }
  }
  if (markers.length === 0) return { common: text, blocks: [], unplaced: '', problems };

  const common: string[] = [lines.slice(0, markers[0]).join('\n')];
  const unplaced: string[] = [];
  const blocks = new Map<string, ReleaseNotesBlock>();
  markers.forEach((at, n) => {
    const rest = lines[at].replace(MARKER, '');
    const closed = rest.indexOf(END_MARK);
    const hidden = closed === -1;
    const [word = '', language = '', ...more] = (hidden ? rest : rest.slice(0, closed)).trim().split(/\s+/);
    const block = lines.slice(at + 1, markers[n + 1] ?? lines.length);
    const { inside: body, after } = hidden ? closeHidden(block, at + 1, report) : { inside: block, after: [] };

    const knownPart = isPart(word);
    const knownLanguage = PackageLocaleSchema.safeParse(language).success;
    // What stands on the marker line beside the part and the language is text a page would lose.
    const stray = [
      ...(knownPart && !knownLanguage && language ? [language] : []),
      ...more,
      ...(hidden ? [] : [rest.slice(closed + END_MARK.length).trim()]),
    ].filter(Boolean).join(' ');
    const content = [stray, body.join('\n')].join('\n').trim();

    if (!knownPart) {
      report({ code: 'unknown-part', line: at, message: `"${word}" is not a part of a release note. Write one of: ${RELEASE_NOTES_PARTS.join(', ')}.` });
    } else if (!language) {
      report({ code: 'malformed-marker', line: at, message: `The marker names no language. Write "notes:${word} en", for example.` });
    } else if (!knownLanguage) {
      report({ code: 'unknown-language', line: at, message: `"${language}" is not a language tag. ${PackageLocaleSchema.safeParse(language).error!.issues[0].message}.` });
    } else if (stray) {
      report({ code: 'malformed-marker', line: at, message: 'The marker line holds more than the part and the language. Start the text on the next line.' });
    }

    if (content === '') {
      report({ code: 'empty-part', line: at, message: `The part "${[word, language].filter(Boolean).join(' ')}" is empty. Write its text or delete the marker.` });
    } else if (knownPart && knownLanguage) {
      if (word === 'administrators') reportCommands(body, at + 1, report);
      const key = `${word} ${language}`;
      const same = blocks.get(key);
      if (same) {
        report({ code: 'duplicate-part', line: at, message: `The part "${word} ${language}" is written twice. Put the text under one marker.` });
        same.text += `\n\n${content}`;
      } else {
        blocks.set(key, { part: word, language, text: content });
      }
    }
    if (knownPart && knownLanguage) {
      common.push(after.join('\n'));
    } else {
      // It is no part, so its comment ends where every Markdown reader ends it: at the first end mark.
      const words = [knownPart ? language : '', ...more].filter(Boolean).join(' ');
      const [comment, open] = hidden ? splitAtEnd(block.join('\n')) : ['', [rest.slice(closed + END_MARK.length), ...block].join('\n')];
      unplaced.push([words, comment].join('\n').trim());
      common.push(open);
    }
  });
  problems.sort((a, b) => a.line - b.line);
  return {
    common: common.map((piece) => piece.trim()).filter(Boolean).join('\n\n'),
    blocks: [...blocks.values()],
    unplaced: unplaced.filter(Boolean).join('\n\n'),
    problems,
  };
}
