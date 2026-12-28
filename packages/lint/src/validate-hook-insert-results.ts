// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `afterInsert` hook whose L2 body puts a value on `ctx.result` that is no
 * record (`hook-insert-result-not-record`).
 *
 * An insert answers a record. When the hooks leave something else, the engine
 * answers the record it stored and logs one warning (`answerStoredRecord` in
 * `packages/objectql/src/verb-hook-result-shape.ts`). So `ctx.result = null`
 * hides nothing: the caller reads every field the author meant to keep back.
 *
 * ## What is recognised
 *
 * The body is parsed, never run. `ctx.result` is followed as
 * `validate-async-hook-result-writes.ts` follows it. A finding needs an
 * assignment to `ctx.result` itself of a value that is no record by reading
 * alone: `null`, `undefined`, `void 0`, or a text, number, boolean or list
 * literal, also as one side of `a ? b : c`. A name or a call is not judged.
 *
 * Silence is preferred to a false report. Not reported:
 *
 *  - an assignment that a later one in the same block always replaces;
 *  - an `async` hook, whose change reaches nobody ({@link HOOK_ASYNC_RESULT_WRITE});
 *  - a value that another event of the hook may be answered with (`null` on an
 *    update, a list on a read), where the body looks at something that tells the
 *    events apart ({@link TELLS_EVENTS_APART}).
 *
 * Severity: `warning`. The insert succeeds, and the hook's other work is done.
 */

import type ts from 'typescript';

import { recordsOf } from './object-graph.js';
import { followResult } from './validate-async-hook-result-writes.js';
import { hookBodyFindingLocation } from './validate-hook-body-writes.js';

export const HOOK_INSERT_RESULT_NOT_RECORD = 'hook-insert-result-not-record';

export interface HookInsertResultFinding {
  severity: 'warning';
  rule: string;
  /** Human-readable location, e.g. `hook "hide_cost" › body`. */
  where: string;
  /** Config path, e.g. `hooks[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

type NonRecord = 'null' | 'undefined' | 'a text' | 'a number' | 'a boolean' | 'a list';

/** The other events that can be answered with such a value; `undefined` and a text answer none. */
const RIGHT_ON: Readonly<Record<NonRecord, readonly string[]>> = {
  null: ['afterFind', 'afterUpdate'],
  undefined: [],
  'a text': [],
  'a number': ['afterUpdate', 'afterDelete'],
  'a boolean': ['afterDelete'],
  'a list': ['afterFind'],
};

/** The event itself, or what differs between events: the record before an update, and the shape of the result. */
const TELLS_EVENTS_APART = /\b(?:event|previous|isArray|length|typeof|instanceof)\b|\bresult\s*[!=]==?/;

/** Every value a body leaves on `ctx.result` that is no record by reading alone, in the order they are written. */
export function nonRecordsLeftOnResult(source: string): NonRecord[] {
  const followed = followResult(source);
  if (!followed) return [];
  const { tsc, sourceFile, isResult } = followed;

  const nonRecordIn = (node: ts.Expression): NonRecord | undefined => {
    if (
      tsc.isParenthesizedExpression(node) || tsc.isNonNullExpression(node)
      || tsc.isAsExpression(node) || tsc.isSatisfiesExpression(node)
    ) return nonRecordIn(node.expression);
    if (tsc.isConditionalExpression(node)) return nonRecordIn(node.whenTrue) ?? nonRecordIn(node.whenFalse);
    if (node.kind === tsc.SyntaxKind.NullKeyword) return 'null';
    if (tsc.isVoidExpression(node) || (tsc.isIdentifier(node) && node.text === 'undefined')) return 'undefined';
    if (tsc.isStringLiteralLike(node) || tsc.isTemplateExpression(node)) return 'a text';
    if (tsc.isNumericLiteral(node) || (tsc.isPrefixUnaryExpression(node) && tsc.isNumericLiteral(node.operand))) return 'a number';
    if (node.kind === tsc.SyntaxKind.TrueKeyword || node.kind === tsc.SyntaxKind.FalseKeyword) return 'a boolean';
    return tsc.isArrayLiteralExpression(node) ? 'a list' : undefined;
  };

  const assignments: ts.BinaryExpression[] = [];
  const returns: ts.ReturnStatement[] = [];
  const visit = (node: ts.Node): void => {
    if (tsc.isBinaryExpression(node) && node.operatorToken.kind === tsc.SyntaxKind.EqualsToken && isResult(node.left)) assignments.push(node);
    if (tsc.isReturnStatement(node)) returns.push(node);
    tsc.forEachChild(node, visit);
  };
  visit(sourceFile);

  /** Does `later` run whenever `earlier` did, so that the earlier value never reaches the caller? */
  const replaces = (later: ts.BinaryExpression, earlier: ts.BinaryExpression): boolean =>
    later.pos >= earlier.end
    && tsc.isExpressionStatement(later.parent)
    && (tsc.isBlock(later.parent.parent) || tsc.isCaseOrDefaultClause(later.parent.parent))
    && tsc.findAncestor(earlier, (n) => (n === later.parent.parent ? true : tsc.isFunctionLike(n) ? 'quit' : false)) !== undefined
    && !returns.some((r) => r.pos >= earlier.end && r.end <= later.pos);

  return assignments
    .filter((a) => !assignments.some((other) => replaces(other, a)))
    .map((a) => nonRecordIn(a.right))
    .filter((value): value is NonRecord => value !== undefined);
}

/** Every waited-for `afterInsert` hook whose L2 body leaves no record on `ctx.result` (see the header). */
export function validateHookInsertResults(
  stack: Record<string, unknown>,
  ctx?: { loweredHookRefs?: ReadonlySet<string> },
): HookInsertResultFinding[] {
  const findings: HookInsertResultFinding[] = [];
  recordsOf(stack?.hooks).forEach((hook, index) => {
    if (hook.async === true || !Array.isArray(hook.events) || !hook.events.includes('afterInsert')) return;
    const body = hook.body as { language?: unknown; source?: unknown } | undefined;
    if (body?.language !== 'js' || typeof body.source !== 'string') return;
    const others = hook.events.filter((e) => e !== 'afterInsert');
    const toldApart = TELLS_EVENTS_APART.test(body.source);
    const value = nonRecordsLeftOnResult(body.source)
      .find((v) => !toldApart || !others.some((e) => RIGHT_ON[v].includes(e as string)));
    if (value === undefined) return;
    const loc = hookBodyFindingLocation(hook, index, ctx);
    findings.push({
      severity: 'warning',
      rule: HOOK_INSERT_RESULT_NOT_RECORD,
      where: `hook "${typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`}" › body`,
      path: loc.path,
      message:
        `the hook sets \`ctx.result\` to ${value.startsWith('a ') ? value : `\`${value}\``}, which is no record: on ` +
        `\`afterInsert\` the caller gets the stored record instead${loc.messageSuffix}`,
      hint:
        'To hide a field, remove it from the record: `delete ctx.result.field`. To answer something else, assign a record.' +
        (others.length > 0 ? ' If the value is meant for another event of this hook, set it only there: `if (ctx.event === \'afterUpdate\') …`.' : ''),
    });
  });
  return findings;
}
