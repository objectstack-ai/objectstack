// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The members of one object or array literal, put in a new order as text.
 *
 * `authored-source-codemod.ts` reads its edits off a diff of values, and a diff
 * of values does not say that a member moved: the fields of an object in
 * another order are the same fields. A caller that knows the order states it
 * (`StatedChange`, `op: 'arrange'`), and this module writes it, every byte of
 * a kept member moving with it: the comment lines above it, its value, its
 * separator and the comment on its last line.
 *
 * Where a member shares its line with other code, or a comment sits between
 * the members of a literal written on one line, which member the text belongs
 * to is a guess, so the literal is left and the reason is returned.
 */

import type TS from 'typescript';

/** One member of the new order: a member the literal writes, by its key or index, or a new one. */
export type ArrangedMember = { readonly from: string | number } | { readonly key?: string; readonly value: unknown };

type Placed = { readonly from: number } | { readonly key?: string; readonly value: unknown };

export interface ArrangeEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Whether a comment sits inside a node. A comment before or after it is not inside. */
export function commentInside(ts: typeof TS, sf: TS.SourceFile, node: TS.Node): boolean {
  const text = sf.text.slice(node.getStart(sf), node.end);
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) return true;
  }
  return false;
}

/**
 * The end of the line a member finishes on, past its separator and a comment
 * on that line, or null when other code follows it there. `comma` is where its
 * separator is, or -1.
 */
function lineAfter(text: string, end: number, limit: number): { next: number; comma: number } | null {
  let p = end;
  let comma = -1;
  while (p < limit) {
    if (text[p] === '\n') return { next: p + 1, comma };
    if (text[p] === ' ' || text[p] === '\t' || text[p] === '\r') p++;
    else if (text[p] === ',' && comma < 0) comma = p++;
    else if (text.startsWith('//', p)) {
      const nl = text.indexOf('\n', p);
      return nl < 0 ? null : { next: nl + 1, comma };
    } else if (text.startsWith('/*', p)) {
      const close = text.indexOf('*/', p);
      if (close < 0 || text.slice(p, close).includes('\n')) return null;
      p = close + 2;
    } else return null;
  }
  return null;
}

/**
 * The one edit that writes `order` into the literal between `open` (its
 * bracket) and `close` (the closing one). `spans` are its members' own ranges,
 * and every one of them is in `order` once.
 */
export function arrangeMembers(
  text: string,
  open: number,
  close: number,
  spans: ReadonlyArray<readonly [number, number]>,
  order: readonly Placed[],
  spell: (member: { key?: string; value: unknown }, indent: string) => string,
): ArrangeEdit | { readonly refused: string } {
  if (spans.length === 0) return { refused: 'there is no member to order' };
  const first = spans[0]!;
  const last = spans[spans.length - 1]!;

  if (!text.slice(open, close).includes('\n')) {
    for (let i = 1; i < spans.length; i++) {
      if (!/^\s*,\s*$/.test(text.slice(spans[i - 1]![1], spans[i]![0]))) return { refused: 'a comment sits between two members' };
    }
    const parts = order.map((m) => ('from' in m ? text.slice(...spans[m.from]!) : spell(m, '')));
    return { start: first[0], end: last[1], text: parts.join(', ') };
  }

  // One chunk a member: from the end of the line before it to the end of its own.
  const head = lineAfter(text, open + 1, first[0]);
  if (!head || head.comma >= 0) return { refused: 'the first member shares its line with other code' };
  const chunks: Array<{ text: string; comma: number }> = [];
  let from = head.next;
  let trailingComma = true;
  for (const [i, [start, end]] of spans.entries()) {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const after = lineAfter(text, end, close);
    if (!after || lineStart < from || !/^[ \t]*$/.test(text.slice(lineStart, start))) return { refused: 'a member shares its line with other code' };
    if (after.comma < 0) {
      if (i < spans.length - 1) return { refused: 'a separator is not on the line of its member' };
      trailingComma = false;
      chunks.push({ text: `${text.slice(from, end)},${text.slice(end, after.next)}`, comma: end - from });
    } else chunks.push({ text: text.slice(from, after.next), comma: after.comma - from });
    from = after.next;
  }

  const eol = text.slice(open, close).includes('\r\n') ? '\r\n' : '\n';
  const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', first[0] - 1) + 1))![0];
  const lines = order.map((m) => {
    if ('from' in m) return chunks[m.from]!;
    const line = `${indent}${spell(m, indent).replace(/\r?\n/g, eol)}`;
    return { text: `${line},${eol}`, comma: line.length };
  });
  // The last member has no separator here, so the new last one loses its own.
  const end = lines.pop()!;
  const tail = trailingComma ? end.text : end.text.slice(0, end.comma) + end.text.slice(end.comma + 1);
  return { start: head.next, end: from, text: lines.map((l) => l.text).join('') + tail };
}
