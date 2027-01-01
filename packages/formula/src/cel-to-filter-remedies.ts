// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47507] What to write instead of a condition `cel-to-filter.ts` refuses.
 *
 * Each sentence names the refused part by the author's own text, then, after
 * ` — `, says what to write. The enforceability lints quote a refusal up to that
 * dash (`refusalVerdict`), so the part is named before it. No sentence carries a
 * value of the caller's context: only the author's source is read here.
 */

import type { ASTNode } from '@marcbachmann/cel-js';

/** The author's own text of a node, cut short. */
export function sourceOf(node: ASTNode): string {
  const text = node.input.slice(node.start, node.end).trim();
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** What the compiler knows about a member read that stands alone as a condition. */
export interface BareRead {
  /** The record field it reads, or `null` when it reads none. */
  field: string | null;
  /** It reads a caller variable. */
  isVariable: boolean;
  /** The caller handed over the object's declared columns. */
  judged: boolean;
  /** The field's declared type, when the object declares it. */
  type: string | undefined;
  /** The `!` directly around it, when there is one. */
  negation: ASTNode | undefined;
}

/** The refusal of a member read standing alone as a condition. */
export function bareFieldRefusal(node: ASTNode, read: BareRead): string {
  const written = sourceOf(node);
  if (read.field === null) {
    return read.isVariable
      ? `\`${written}\` stands alone as a condition, and it is not a field of the record — ` +
          'compare a field with a value, `record.owner_id == current_user.id`'
      : `\`${written}\` is the whole record, which is not a condition — ` +
          `compare one of its fields with a value, \`${written}.status == 'open'\``;
  }
  const plain = node.op === '.?' ? written.replace('.?', '.') : written;
  const alone = read.negation ? sourceOf(read.negation) : written;
  // An empty value answers neither `== true` nor `== false`, so a negation has two readings to choose from.
  const comparison = read.negation
    ? `for a yes/no field write \`${plain} != true\` ("not yes, or not answered") or \`${plain} == false\` ("answered no")`
    : `write \`${plain} == true\` for a yes/no field`;
  if (node.op === '.?') return `\`${alone}\` is an optional read standing alone as a condition — ${comparison}`;
  if (!read.judged) return `\`${alone}\` stands alone as a condition, without a comparison — ${comparison}`;
  if (read.type === undefined) {
    return `\`${alone}\` stands alone as a condition, and the object declares no field "${read.field}" — ` +
      'check the name, then compare the field with a value';
  }
  return `\`${alone}\` stands alone as a condition, and "${read.field}" is a "${read.type}" field, not a yes/no field — ` +
    `compare it with a value, or write \`${plain} ${read.negation ? '==' : '!='} null\` for ` +
    `${read.negation ? '"has no value"' : '"has a value"'}`;
}

/** The refusal of a `!` over a test that reads no field of the record. Only a constant is called always true. */
export function negatedConstantRefusal(node: ASTNode, alwaysTrue: boolean): string {
  const written = sourceOf(node);
  return alwaysTrue
    ? `\`${written}\` is always true, so its negation matches nothing — remove it`
    : `the negated \`${written}\` reads no field of the record, so it cannot run as a query filter — ` +
        'compare a field of the record with a value';
}

/**
 * `'x' in record.tags` asks whether a list field holds a value. `in` lowers only
 * with a field on its left; `contains` is the form that lowers for a list, and
 * it takes text (`listMembershipSource`, the one prescription for this site).
 */
export function membershipRemedy(member: ASTNode, list: ASTNode): string {
  if (member.op !== 'value') return '';
  const field = sourceOf(list);
  const text = typeof member.args === 'string' ? sourceOf(member) : `'${sourceOf(member)}'`;
  return ` — to test whether the list \`${field}\` holds a value, write \`${field} != null && ${field}.contains(${text})\``;
}

/** The text of what a `size()` call counts, in either spelling, or `null`. */
function sizeSubject(node: ASTNode): string | null {
  if (node.op === 'call' && node.args[0] === 'size' && node.args[1].length === 1) return sourceOf(node.args[1][0]);
  if (node.op === 'rcall' && node.args[0] === 'size') return sourceOf(node.args[1]);
  return null;
}

/**
 * The tail of an operator's, an operand's or a method's refusal. The shapes the
 * visual condition builder writes get their own rewrite.
 */
export function remedyFor(node: ASTNode): string {
  // Fixed text: the parse rewrites a choice with a `null` arm, so the node's own
  // text is not always the author's.
  if (node.op === '?:') {
    return ' — a query filter has no `a ? b : c`; write each case as a comparison, joined by `&&` and `||`';
  }
  const written = sourceOf(node);
  const counted = sizeSubject(node);
  if (counted !== null) {
    return ` — \`${written}\` counts, and a query filter cannot count. To test for no value write ` +
      `\`${counted} == null\`; that does not match an empty list or an empty text`;
  }
  if (node.op === 'call' && node.args[0] === 'date') {
    const [day] = node.args[1];
    if (day?.op === 'value' && typeof day.args === 'string') {
      return ` — a query filter compares a date field with the date written as text: write \`${sourceOf(day)}\` ` +
        `instead of \`${written}\``;
    }
  }
  return ` — \`${written}\` cannot run as a query filter. Compare one field with one value, ` +
    '`record.status == \'open\'`; to use a computed value, store it in a field and compare that field';
}
