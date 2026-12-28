// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `async: true` hook on an `after*` event whose L2 body changes `ctx.result`
 * (`hook-async-result-write`).
 *
 * On an `after*` event a body may shape the result, and what it leaves on
 * `ctx.result` reaches the caller. An `async` hook runs beside the answer: the
 * caller does not wait for it, so its change reaches nobody. The hook runs
 * clean and the change is not used.
 *
 * ## What is recognised
 *
 * The body is parsed, never run. `ctx.result` is followed through `const` and
 * `let` names bound to it, `const { result } = ctx`, another name for `ctx`,
 * the variable of a `for … of` over it, the first parameter of a callback
 * handed to one of its list methods, and members of any of these. A finding
 * needs an assignment, an update, a `delete`, `Object.assign` or a list method
 * that changes the list ({@link CHANGING_METHODS}) on one of them. Everything
 * else (a helper function that is handed the record, a computed member of
 * `ctx`) is missed in silence; the runtime says it once per hook at `warn`
 * when a run did change the result (`packages/runtime/src/sandbox/body-runner.ts`).
 *
 * Severity: `warning`. The hook does run, and its other work may be all it is for.
 */

import { createRequire } from 'node:module';
import type ts from 'typescript';

import { createSourceFileChecked } from './checked-parse.js';
import { recordsOf } from './object-graph.js';
import { hookBodyFindingLocation } from './validate-hook-body-writes.js';

export const HOOK_ASYNC_RESULT_WRITE = 'hook-async-result-write';

export interface AsyncHookResultWriteFinding {
  severity: 'warning';
  rule: string;
  /** Human-readable location, e.g. `hook "label_rows" › body`. */
  where: string;
  /** Config path, e.g. `hooks[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

/** List methods that change the list they are called on. */
const CHANGING_METHODS: ReadonlySet<string> = new Set([
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin',
]);
/** List methods that answer a new list of the same records. */
const COPYING_METHODS: ReadonlySet<string> = new Set(['filter', 'slice', 'concat', 'toSorted', 'toReversed']);
/** List methods that answer one of the records. */
const PICKING_METHODS: ReadonlySet<string> = new Set(['find', 'findLast', 'at']);
/** List methods whose callback is handed the records. */
const CALLBACK_METHODS: ReadonlySet<string> = new Set([
  'forEach', 'map', 'filter', 'find', 'findLast', 'some', 'every', 'flatMap', 'findIndex',
]);

/** `part` is the result or something inside it; `list` is a new list of its records. */
type Reach = 'ctx' | 'part' | 'list' | undefined;

// Loaded only when the body of a hook these rules judge names the result: `@objectstack/lint`
// is on the kernel boot path and the compiler is not
// (`validate-hook-body-writes.ts` has the history, `lazy-deps.test.ts` the guard).
let cachedTs: typeof ts | undefined;
function loadTypeScript(): typeof ts {
  if (cachedTs) return cachedTs;
  const anchor =
    typeof import.meta !== 'undefined' && import.meta.url
      ? import.meta.url
      : typeof __filename !== 'undefined'
        ? __filename
        : process.cwd() + '/';
  cachedTs = createRequire(anchor)('typescript') as typeof ts;
  return cachedTs;
}

/** A parsed body, and how its expressions reach `ctx.result` (see the header). */
interface FollowedResult {
  tsc: typeof ts;
  sourceFile: ts.SourceFile;
  reachOf(node: ts.Expression): Reach;
  /** Is this the target of a change to the result: the result itself, or a member of it? */
  isTarget(node: ts.Expression): boolean;
  /** Is this `ctx.result` itself, and not a member of it? */
  isResult(node: ts.Expression): boolean;
}

/** Parse a body and follow `ctx.result` through it. `undefined`: the body does not name the result. */
export function followResult(source: string): FollowedResult | undefined {
  if (!/\bresult\b/.test(source)) return undefined;
  const tsc = loadTypeScript();
  const { sourceFile } = createSourceFileChecked(tsc, 'hook-body.ts', `async function __body(ctx) {\n${source}\n}`, {
    target: tsc.ScriptTarget.Latest,
    setParentNodes: true,
    scriptKind: tsc.ScriptKind.TS,
    synthesizedLinesBefore: 1,
  });

  // By name, within the function that binds it: a name bound to the result
  // anywhere in a function is read as it everywhere there, unless another
  // binding in the same function gives the name something else.
  const scopes = new Map<ts.Node, Map<string, Reach>>();
  const scopeOf = (node: ts.Node): ts.Node => tsc.findAncestor(node, (n) => tsc.isFunctionLike(n) || tsc.isSourceFile(n))!;
  const nameReach = (name: ts.Identifier): Reach => {
    for (let scope: ts.Node | undefined = scopeOf(name); scope; scope = scope.parent && scopeOf(scope.parent)) {
      const names = scopes.get(scope);
      if (names?.has(name.text)) return names.get(name.text);
    }
    return undefined;
  };
  const bind = (name: ts.BindingName, reach: Reach): void => {
    if (tsc.isIdentifier(name)) {
      const scope = scopeOf(name);
      const names = scopes.get(scope) ?? new Map<string, Reach>();
      scopes.set(scope, names);
      names.set(name.text, names.has(name.text) && names.get(name.text) !== reach ? undefined : reach);
      return;
    }
    for (const el of name.elements) {
      if (!tsc.isBindingElement(el)) continue;
      const key = el.propertyName ?? el.name;
      const isResult = tsc.isIdentifier(key) && key.text === 'result';
      bind(el.name, reach === 'ctx' ? (isResult ? 'part' : undefined) : reach && 'part');
    }
  };

  const reachOf = (node: ts.Expression): Reach => {
    if (tsc.isIdentifier(node)) return nameReach(node);
    if (
      tsc.isParenthesizedExpression(node) || tsc.isNonNullExpression(node)
      || tsc.isAsExpression(node) || tsc.isSatisfiesExpression(node)
    ) return reachOf(node.expression);
    if (tsc.isPropertyAccessExpression(node) || tsc.isElementAccessExpression(node)) {
      const of = reachOf(node.expression);
      if (of !== 'ctx') return of === undefined ? undefined : 'part';
      const key = tsc.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
      return (tsc.isIdentifier(key) && tsc.isPropertyAccessExpression(node)) || tsc.isStringLiteralLike(key)
        ? (key.text === 'result' ? 'part' : undefined)
        : undefined;
    }
    if (tsc.isConditionalExpression(node)) return reachOf(node.whenTrue) ?? reachOf(node.whenFalse);
    if (tsc.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      return op === tsc.SyntaxKind.QuestionQuestionToken || op === tsc.SyntaxKind.BarBarToken || op === tsc.SyntaxKind.AmpersandAmpersandToken
        ? (reachOf(node.right) ?? reachOf(node.left))
        : undefined;
    }
    if (tsc.isArrayLiteralExpression(node)) {
      return node.elements.some((el) => reachOf(tsc.isSpreadElement(el) ? el.expression : el) === 'part') ? 'list' : undefined;
    }
    if (tsc.isCallExpression(node) && tsc.isPropertyAccessExpression(node.expression)) {
      const of = reachOf(node.expression.expression);
      if (of === undefined || of === 'ctx') return undefined;
      const method = node.expression.name.text;
      if (COPYING_METHODS.has(method)) return 'list';
      return PICKING_METHODS.has(method) ? 'part' : undefined;
    }
    return undefined;
  };

  /** The reach of what a member is taken from, or `undefined` where the node is no member. */
  const memberOf = (node: ts.Expression): Reach => {
    if (tsc.isParenthesizedExpression(node) || tsc.isNonNullExpression(node) || tsc.isAsExpression(node)) return memberOf(node.expression);
    return tsc.isPropertyAccessExpression(node) || tsc.isElementAccessExpression(node) ? reachOf(node.expression) : undefined;
  };
  const isResult = (node: ts.Expression): boolean => memberOf(node) === 'ctx' && reachOf(node) === 'part';
  const isTarget = (node: ts.Expression): boolean => memberOf(node) === 'part' || isResult(node);

  const recordsHandedTo = new Set<ts.Node>();
  const visitBindings = (node: ts.Node): void => {
    if (tsc.isVariableDeclaration(node) && node.initializer) bind(node.name, reachOf(node.initializer));
    if (tsc.isForOfStatement(node) && tsc.isVariableDeclarationList(node.initializer)) {
      bind(node.initializer.declarations[0].name, reachOf(node.expression) && 'part');
    }
    if (tsc.isCallExpression(node) && tsc.isPropertyAccessExpression(node.expression) && CALLBACK_METHODS.has(node.expression.name.text)) {
      const of = reachOf(node.expression.expression);
      const callback = node.arguments[0];
      if ((of === 'part' || of === 'list') && callback) recordsHandedTo.add(callback);
    }
    if (tsc.isFunctionLike(node)) {
      node.parameters.forEach((p, i) => {
        if (node.parent === sourceFile) bind(p.name, 'ctx');
        else bind(p.name, i === 0 && recordsHandedTo.has(node) ? 'part' : undefined);
      });
    }
    tsc.forEachChild(node, visitBindings);
  };

  visitBindings(sourceFile);
  return { tsc, sourceFile, reachOf, isTarget, isResult };
}

/** Does this body change `ctx.result`, in a shape the header names? */
export function bodyChangesResult(source: string): boolean {
  const followed = followResult(source);
  if (!followed) return false;
  const { tsc, sourceFile, reachOf, isTarget } = followed;
  let changes = false;
  const visitWrites = (node: ts.Node): void => {
    if (changes) return;
    if (tsc.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op >= tsc.SyntaxKind.FirstAssignment && op <= tsc.SyntaxKind.LastAssignment && isTarget(node.left)) changes = true;
    } else if (tsc.isDeleteExpression(node)) {
      changes = isTarget(node.expression);
    } else if (tsc.isPrefixUnaryExpression(node) || tsc.isPostfixUnaryExpression(node)) {
      const op = node.operator;
      changes = (op === tsc.SyntaxKind.PlusPlusToken || op === tsc.SyntaxKind.MinusMinusToken) && isTarget(node.operand);
    } else if (tsc.isCallExpression(node) && tsc.isPropertyAccessExpression(node.expression)) {
      const { expression: receiver, name } = node.expression;
      if (CHANGING_METHODS.has(name.text)) changes = reachOf(receiver) === 'part';
      else if (name.text === 'assign' && tsc.isIdentifier(receiver) && receiver.text === 'Object' && node.arguments.length > 1) {
        changes = reachOf(node.arguments[0]) === 'part';
      }
    }
    if (!changes) tsc.forEachChild(node, visitWrites);
  };

  visitWrites(sourceFile);
  return changes;
}

/** Every `async` hook on an `after*` event whose L2 body changes `ctx.result` (see the header). */
export function validateAsyncHookResultWrites(
  stack: Record<string, unknown>,
  ctx?: { loweredHookRefs?: ReadonlySet<string> },
): AsyncHookResultWriteFinding[] {
  const findings: AsyncHookResultWriteFinding[] = [];
  recordsOf(stack?.hooks).forEach((hook, index) => {
    if (hook.async !== true || !Array.isArray(hook.events)) return;
    const after = hook.events.filter((e): e is string => typeof e === 'string' && e.startsWith('after'));
    const body = hook.body as { language?: unknown; source?: unknown } | undefined;
    if (after.length === 0 || body?.language !== 'js' || typeof body.source !== 'string') return;
    if (!bodyChangesResult(body.source)) return;
    const loc = hookBodyFindingLocation(hook, index, ctx);
    findings.push({
      severity: 'warning',
      rule: HOOK_ASYNC_RESULT_WRITE,
      where: `hook "${typeof hook.name === 'string' && hook.name ? hook.name : `#${index}`}" › body`,
      path: loc.path,
      message:
        `the hook is \`async: true\` on ${after.map((e) => `\`${e}\``).join(', ')} and changes \`ctx.result\`: the caller ` +
        `does not wait for an async hook, so the change is not used${loc.messageSuffix}`,
      hint: 'Drop `async: true` to let the hook change the result, or drop the change if the hook only does work beside it.',
    });
  });
  return findings;
}
