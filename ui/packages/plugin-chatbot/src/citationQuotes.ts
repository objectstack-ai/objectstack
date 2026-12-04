/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
import type { RecordCitationParsed } from '@objectstack/spec/ai';

/** The quotes of `citations` that cite the same record as `citation`, other than its own. */
export function siblingQuotesOf(citations: readonly RecordCitationParsed[], citation: RecordCitationParsed): string[] {
  return citations
    .filter((c) => c !== citation && c.object === citation.object && c.id === citation.id && c.quote !== citation.quote)
    .map((c) => c.quote);
}

/** A text's letters and digits of every script, lowercased: how a quote is matched. */
export function readingOf(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A quote as it reads once drawn: HTML tags (a table cell's `<br>`) are not text. */
export function quoteReading(quote: string): string {
  return readingOf(quote.replace(/<[^>]*>/g, ' '));
}

/** The shortest excerpt of a passage that marks it: shorter ones are too likely to be found anywhere. */
export const MIN_EXCERPT = 6;

/**
 * The text an answer puts inside quotation marks (“…”, 「…」, 『…』, "…"), as
 * the pieces that mark a passage. An excerpt that skips words with an
 * ellipsis (`……`, `…`, `...`) is its pieces, each of which must be in the
 * passage on its own; so is a table row the answer quotes with its cells
 * joined by `｜` or `|`. A piece shorter than {@link MIN_EXCERPT} letters and
 * digits marks nothing.
 */
export function quotedPiecesOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[“「『"]([^”」』"]+)[”」』"]/g)) {
    for (const piece of m[1].split(/…+|\.{3,}|[｜|]/)) {
      if (readingOf(piece).length >= MIN_EXCERPT) out.push(piece.trim());
    }
  }
  return out;
}

/** The readings of {@link quotedPiecesOf}. */
export function quotedExcerptsOf(text: string): string[] {
  return quotedPiecesOf(text).map(readingOf);
}

/** A record an answer links to (`[label](/record/OBJ/ID)`). */
export interface LinkedRecord {
  object: string;
  id: string;
}

/** The records an answer's markdown links to, each once, in order. */
export function linkedRecordsOf(markdown: string): LinkedRecord[] {
  const out: LinkedRecord[] = [];
  const seen = new Set<string>();
  for (const m of markdown.matchAll(/\]\(\.?\/record\/([a-z_][a-z0-9_]*)\/([A-Za-z0-9_-]{1,128})\)/g)) {
    const key = `${m[1]}/${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ object: m[1], id: m[2] });
  }
  return out;
}

/** An answer's markdown without its fenced blocks (a diagram's quoted labels are not quotes). */
export function proseOf(markdown: string): string {
  return markdown.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
}
