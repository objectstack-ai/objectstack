// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An upgrade script against the package that carries it: a field it names that
 * the package's own object does not declare (`upgrade-script-unknown-field`),
 * and a write to an object its `objects` does not list
 * (`upgrade-script-unlisted-object`).
 *
 * Both are errors, where the same field question is advice on a hook or an
 * action body. A script runs on a customer's data, once, in a release that is
 * out: a name that resolves to nothing stops the run in every organization.
 * The first finding also keeps a field declared for as long as a script that
 * names it is carried, for the customer who skips the release it came with.
 *
 * ## What is read
 *
 * The lowered `body`, parsed and never run. Reads count as well as writes: a
 * column that is gone is most often one the script READS. A name is followed
 * through a local bound once (`const invoices = ctx.api.object('crm_invoice')`,
 * `const open = { owner_id: { $null: true } }`), both sides of a conditional,
 * a spread of one of these, and the entries pushed onto a list that is handed
 * to `updateEach`.
 *
 * ## What is not
 *
 * A computed name, a value a function receives, a condition on a related
 * record, and every object this stack does not declare. Such a name is skipped
 * in silence here and fails the first batch that reaches it.
 */

import type * as ts from 'typescript';

import { createSourceFileChecked } from './checked-parse.js';
import { nearestName, recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';
import {
  bodyParseFailureVerdict, IMPLICIT_FIELDS, indexObjectFields, judgeableFieldsOf, loadTypeScript, unwrapTypeOnly,
} from './validate-hook-body-writes.js';

export const UPGRADE_SCRIPT_UNKNOWN_FIELD = 'upgrade-script-unknown-field';
export const UPGRADE_SCRIPT_UNLISTED_OBJECT = 'upgrade-script-unlisted-object';
export const UPGRADE_SCRIPT_SOURCE_UNPARSEABLE = 'upgrade-script-source-unparseable';

export interface UpgradeScriptFieldFinding {
  severity: 'error';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

const READS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);
const WRITES: ReadonlySet<string> = new Set(['insert', 'update', 'updateById', 'updateEach', 'delete']);

/** One `<handle>.<method>(…)` on a literally named object, with the fields it names. */
interface ScriptCall {
  object: string;
  method: string;
  fields: string[];
}

/** Every data call of a body whose object is written out. */
function readCalls(source: string): { calls: ScriptCall[]; failure?: string } {
  const tsc = loadTypeScript();
  const { sourceFile, failure } = createSourceFileChecked(
    tsc, 'upgrade-script.ts', `async function __body(ctx) {\n${source}\n}`,
    { target: tsc.ScriptTarget.Latest, setParentNodes: true, scriptKind: tsc.ScriptKind.TS, synthesizedLinesBefore: 1 },
  );
  if (failure) return { calls: [], failure: bodyParseFailureVerdict(failure) };

  // Every local of each scope, with the value it holds for good; `null` for one that is not known.
  const scopes = new Map<ts.Node, Map<string, ts.Expression | null>>();
  const assigned = new Set<string>();
  const pushed = new Map<ts.Expression, ts.Expression[]>();

  const scopeOf = (node: ts.Node, ofFunction: boolean): ts.Node => {
    let at: ts.Node = node;
    while (at.parent) {
      at = at.parent;
      if (tsc.isFunctionLike(at)) break;
      if (!ofFunction && (tsc.isBlock(at) || tsc.isCaseBlock(at) || tsc.isForStatement(at)
        || tsc.isForInStatement(at) || tsc.isForOfStatement(at) || tsc.isCatchClause(at))) break;
    }
    return at;
  };
  const bind = (scope: ts.Node, name: ts.BindingName, value: ts.Expression | null): void => {
    if (!tsc.isIdentifier(name)) {
      for (const element of name.elements) if (!tsc.isOmittedExpression(element)) bind(scope, element.name, null);
      return;
    }
    const locals = scopes.get(scope) ?? new Map<string, ts.Expression | null>();
    scopes.set(scope, locals.set(name.text, locals.has(name.text) ? null : value));
  };
  const markAssigned = (target: ts.Node): void => {
    if (tsc.isIdentifier(target)) assigned.add(target.text);
    // A write to a member changes what the name holds, as far as this reading goes.
    else tsc.forEachChild(target, markAssigned);
  };
  const walk = (node: ts.Node, visit: (node: ts.Node) => void): void => {
    visit(node);
    tsc.forEachChild(node, (child) => walk(child, visit));
  };
  walk(sourceFile, (node) => {
    if (tsc.isVariableDeclaration(node)) {
      const list = node.parent;
      const blockScoped = (list.flags & (tsc.NodeFlags.Let | tsc.NodeFlags.Const)) !== 0 || tsc.isCatchClause(list);
      bind(scopeOf(node, !blockScoped), node.name, node.initializer ?? null);
    } else if (tsc.isParameter(node)) {
      bind(node.parent, node.name, null);
    } else if ((tsc.isFunctionDeclaration(node) || tsc.isClassDeclaration(node)) && node.name) {
      bind(scopeOf(node, false), node.name, null);
    } else if (tsc.isBinaryExpression(node)
      && node.operatorToken.kind >= tsc.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= tsc.SyntaxKind.LastAssignment) {
      markAssigned(node.left);
    } else if ((tsc.isPrefixUnaryExpression(node) || tsc.isPostfixUnaryExpression(node))
      && (node.operator === tsc.SyntaxKind.PlusPlusToken || node.operator === tsc.SyntaxKind.MinusMinusToken)) {
      markAssigned(node.operand);
    } else if ((tsc.isForInStatement(node) || tsc.isForOfStatement(node)) && !tsc.isVariableDeclarationList(node.initializer)) {
      markAssigned(node.initializer);
    }
  });

  /** The expression behind `node`: type wrappers off, and a local that is bound once in its place. */
  const settle = (node: ts.Node, depth = 0): ts.Expression | undefined => {
    const bare = unwrapTypeOnly(tsc, node) as ts.Expression;
    if (!tsc.isIdentifier(bare)) return bare;
    if (assigned.has(bare.text) || depth > 4) return undefined;
    for (let at: ts.Node | undefined = bare.parent; at; at = at.parent) {
      const value = scopes.get(at)?.get(bare.text);
      if (value !== undefined) return value === null ? undefined : settle(value, depth + 1);
    }
    return undefined;
  };
  const textOf = (node: ts.Node | undefined): string | undefined => {
    const value = node && settle(node);
    return value && (tsc.isStringLiteral(value) || tsc.isNoSubstitutionTemplateLiteral(value)) ? value.text : undefined;
  };
  /** `read` of `value`, or nothing when it is being read already: `var q = q || {}`, `list.push(...list)`. */
  const inside = new Set<ts.Node>();
  const unlessInside = <T>(value: ts.Node, read: () => T[]): T[] => {
    if (inside.has(value)) return [];
    inside.add(value);
    try { return read(); } finally { inside.delete(value); }
  };
  /** The values `node` may have: both sides of a choice. */
  const choices = (node: ts.Node | undefined): ts.Expression[] => {
    const value = node && settle(node);
    return value ? unlessInside(value, () => choicesOf(value)) : [];
  };
  const choicesOf = (value: ts.Expression): ts.Expression[] => {
    if (tsc.isConditionalExpression(value)) return [...choices(value.whenTrue), ...choices(value.whenFalse)];
    if (tsc.isBinaryExpression(value)) {
      const op = value.operatorToken.kind;
      if (op === tsc.SyntaxKind.AmpersandAmpersandToken) return choices(value.right);
      if (op === tsc.SyntaxKind.BarBarToken || op === tsc.SyntaxKind.QuestionQuestionToken) {
        return [...choices(value.left), ...choices(value.right)];
      }
    }
    return [value];
  };
  /** The written-out members of every object `node` may be, spreads included. */
  const members = (node: ts.Node | undefined): { key: string; value: ts.Node }[] =>
    choices(node).flatMap((value) => (!tsc.isObjectLiteralExpression(value) ? [] : value.properties.flatMap((p) => {
      if (tsc.isSpreadAssignment(p)) return members(p.expression);
      if (tsc.isShorthandPropertyAssignment(p)) return [{ key: p.name.text, value: p.name }];
      if (!tsc.isPropertyAssignment(p)) return [];
      return tsc.isIdentifier(p.name) || tsc.isStringLiteral(p.name) ? [{ key: p.name.text, value: p.initializer }] : [];
    })));
  const under = (node: ts.Node | undefined, key: string): ts.Node[] =>
    members(node).filter((member) => member.key === key).map((member) => member.value);
  /** The entries of every list `node` may be; what is pushed onto one counts. */
  const entries = (node: ts.Node | undefined): ts.Node[] =>
    choices(node).flatMap((value) => (!tsc.isArrayLiteralExpression(value) ? []
      : unlessInside(value, () => [...value.elements, ...(pushed.get(value) ?? [])]
        .flatMap((e) => (tsc.isSpreadElement(e) ? entries(e.expression) : [e])))));
  const texts = (nodes: ts.Node[]): string[] => nodes.map(textOf).filter((text): text is string => text !== undefined);

  /** A path reaches the driver whole; its first part is the field. */
  const headOf = (path: string): string => path.split('.')[0];
  const conditionFields = (node: ts.Node | undefined): string[] => members(node).flatMap(({ key, value }) => {
    if (key === '$and' || key === '$or') return entries(value).flatMap(conditionFields);
    if (key === '$not') return conditionFields(value);
    return key.startsWith('$') ? [] : [headOf(key)];
  });
  const named = (node: ts.Node | undefined): string[] => members(node).map(({ key }) => key);

  const queryFields = (method: string, query: ts.Node | undefined): string[] => [
    ...under(query, 'where').flatMap(conditionFields),
    ...under(query, 'searchFields').flatMap((list) => texts(entries(list))),
    ...(method === 'aggregate'
      ? [
        ...under(query, 'groupBy').flatMap(entries).flatMap((e) => texts([e, ...under(e, 'field')])),
        ...under(query, 'aggregations').flatMap(entries)
          // `*` in a count is every row, and no field.
          .flatMap((e) => [...texts(under(e, 'field')).filter((f) => f !== '*'), ...under(e, 'filter').flatMap(conditionFields)]),
      ]
      : [
        ...under(query, 'fields').flatMap((list) => texts(entries(list))),
        ...under(query, 'orderBy').flatMap(entries).flatMap((e) => texts(under(e, 'field')).map(headOf)),
        ...under(query, 'expand').flatMap(named),
      ]),
  ];
  const fieldsOf = (method: string, args: readonly ts.Expression[]): string[] => {
    switch (method) {
      case 'insert': return [...named(args[0]), ...entries(args[0]).flatMap(named)];
      case 'update':
        return [
          ...named(args[0]), ...under(args[1], 'where').flatMap(conditionFields),
          ...under(args[1], 'expect').flatMap(named), ...under(args[1], 'increment').flatMap(named),
        ];
      case 'updateById': return named(args[1]);
      case 'updateEach':
        return entries(args[0])
          .flatMap((e) => [...under(e, 'where').flatMap(conditionFields), ...under(e, 'data').flatMap(named)]);
      case 'delete':
        return [...under(args[0], 'where').flatMap(conditionFields), ...under(args[0], 'expect').flatMap(named)];
      default: return queryFields(method, args[0]);
    }
  };

  walk(sourceFile, (node) => {
    if (!tsc.isCallExpression(node) || !tsc.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'push') return;
    const list = settle(node.expression.expression);
    if (list && tsc.isArrayLiteralExpression(list)) pushed.set(list, [...(pushed.get(list) ?? []), ...node.arguments]);
  });

  const calls: ScriptCall[] = [];
  walk(sourceFile, (node) => {
    if (!tsc.isCallExpression(node) || !tsc.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    if (!READS.has(method) && !WRITES.has(method)) return;
    // Any `….object('name')` is a handle: `ctx.api`, an alias of it, or the one a transaction hands over.
    const handle = settle(node.expression.expression);
    if (!handle || !tsc.isCallExpression(handle)) return;
    const receiver = unwrapTypeOnly(tsc, handle.expression);
    if (!tsc.isPropertyAccessExpression(receiver) || receiver.name.text !== 'object' || handle.arguments.length !== 1) return;
    const object = textOf(handle.arguments[0]);
    if (object !== undefined) calls.push({ object, method, fields: fieldsOf(method, node.arguments) });
  });
  return { calls };
}

/** Judge every upgrade script of a stack against the objects the stack declares. */
export function validateUpgradeScriptFields(stack: AnyRec): UpgradeScriptFieldFinding[] {
  const findings: UpgradeScriptFieldFinding[] = [];
  const scripts = recordsOf(subjectCollection(stack, 'upgradeScripts'));
  let index: Map<string, Set<string>> | undefined;

  scripts.forEach((script, i) => {
    const source = isRec(script.body) ? script.body.source : undefined;
    if (typeof source !== 'string' || source.trim() === '') return;
    const name = typeof script.name === 'string' ? script.name : `#${i}`;
    const report = (rule: string, message: string, hint: string): void => {
      findings.push({ severity: 'error', rule, where: `upgrade script "${name}"`, path: `upgradeScripts[${i}]`, message, hint });
    };
    const { calls, failure } = readCalls(source);
    if (failure) {
      report(UPGRADE_SCRIPT_SOURCE_UNPARSEABLE, failure, 'Correct the syntax error, or write the code as a function in `handler`.');
      return;
    }
    const listed = new Set(Array.isArray(script.objects) ? script.objects : []);
    const said = new Set<string>();
    const once = (key: string): boolean => !said.has(key) && !!said.add(key);
    index ??= indexObjectFields(stack);
    for (const { object, method, fields } of calls) {
      if (WRITES.has(method) && !listed.has(object) && once(object)) {
        report(
          UPGRADE_SCRIPT_UNLISTED_OBJECT,
          `the script calls \`${method}\` on '${object}', which its \`objects\` does not list, so the batch is refused.`,
          `Add '${object}' to \`objects\`: the list is what an administrator reads before the upgrade.`,
        );
      }
      const declared = judgeableFieldsOf(index, object);
      if (!declared) continue;
      for (const field of fields) {
        if (declared.has(field) || IMPLICIT_FIELDS.has(field) || !once(`${object}.${field}`)) continue;
        const near = nearestName(field, declared);
        report(
          UPGRADE_SCRIPT_UNKNOWN_FIELD,
          `the script names the field '${field}' of '${object}' (in \`${method}\`), and the package does not declare it, `
          + 'so the batch is refused.',
          `${near ? `Did you mean '${near}'? ` : ''}If this release removes the field, keep it declared for as long as the `
          + 'package carries this script: a customer who skips releases runs the script on this version.',
        );
      }
    }
  });
  return findings;
}
