// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47671] What an action param's `visibleWhen` / `requiredWhen` may read, and
 * the sign that a param's `visible` was meant to be one.
 *
 * Both keys are judged by one rule, in the console's dialogs and by the server
 * (`judgeActionParamConditions`, `@objectstack/formula`), which binds two roots:
 * `record`, the values entered for the action's params, and `current_user` with
 * four members. Every param has a key there, and one with no value is `null`.
 *
 * A condition that reads anything else cannot be evaluated. `visibleWhen` then
 * always asks for the param and `requiredWhen` refuses every submit, so each
 * such read is an error here. `visible` is the older key for who is offered a
 * param. It binds no `record`, so a read of one there leaves the param always
 * shown: a warning, since published actions may hold it.
 */

import {
  SCOPE_ROOTS,
  analyzeRelationshipTraversals,
  collectCelRootIdentifiers,
  evalFieldPredicate,
  nearestName,
  validateExpression,
} from '@objectstack/formula';
import { REFERENCE_VALUE_TYPES, isMultiValueField } from '@objectstack/spec/data';
import { findUnguardedNullableOperands } from './validate-null-guards.js';
import { workingDayElsewhereMessage } from './validate-working-day-sites.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

/** The declared types of the stack's fields, by object. */
export interface ActionParamFieldTypes {
  types: ReadonlyMap<string, Readonly<Record<string, string>>>;
  multiValued: ReadonlyMap<string, readonly string[]>;
}

const CONDITION_KEYS = ['visibleWhen', 'requiredWhen'] as const;

/** The members of `current_user` the server binds (`ActionParamConditionUser`, formula). */
const USER_MEMBERS = ['id', 'positions', 'isPlatformAdmin', 'organizationId'];

/** A caller with nothing beyond an id, for the trial of a condition over an empty dialog. */
const SOMEONE = { id: 'user', positions: [], isPlatformAdmin: false, organizationId: null };

/** What a condition nobody can evaluate costs, by key. */
export type ActionParamConditionCosts = Readonly<Record<(typeof CONDITION_KEYS)[number], string>>;

export const ACTION_PARAM_CONDITION_COSTS: ActionParamConditionCosts = {
  visibleWhen: 'The condition cannot be evaluated, so the param would always be asked for.',
  requiredWhen: 'The condition cannot be evaluated, so every submit would be refused.',
};

const RECORD_IS = '`record` here is what is entered in the dialog, not the record the action runs on.';

const ticked = (names: readonly string[]) => names.map((n) => `\`${n}\``).join(', ');

function celSourceOf(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  const { dialect, source } = (raw ?? {}) as AnyRec;
  return typeof source === 'string' && (dialect === undefined || dialect === 'cel') ? source : undefined;
}

/** The names read directly under `root`, in any spelling. */
function readsUnder(source: string, root: string): string[] {
  const found = analyzeRelationshipTraversals(source, root);
  return found ? [...new Set([...found.bareFields, ...found.traversals.keys(), ...found.multiHopFields])].sort() : [];
}

/**
 * Every finding about the conditions of one action's params. `where` names the
 * action, `costs` what a condition that cannot be evaluated does where it runs.
 */
export function actionParamConditionIssues(
  where: string,
  action: AnyRec,
  objectName: string | undefined,
  fields: ActionParamFieldTypes,
  costs: ActionParamConditionCosts = ACTION_PARAM_CONDITION_COSTS,
): ExprIssue[] {
  const params = (Array.isArray(action.params) ? action.params : [])
    .filter((p): p is AnyRec => !!p && typeof p === 'object')
    .map((p) => ({ p, name: (p.name ?? p.field) as unknown }))
    .filter((entry): entry is { p: AnyRec; name: string } => typeof entry.name === 'string');
  const names = params.map(({ name }) => name);
  const issues: ExprIssue[] = [];

  const fieldTypes: Record<string, string> = {};
  const multiValueFields: string[] = [];
  for (const { p, name } of params) {
    const owner = typeof p.objectOverride === 'string' ? p.objectOverride : objectName;
    const field = typeof p.field === 'string' ? p.field : undefined;
    const type = p.type ?? (owner && field ? fields.types.get(owner)?.[field] : undefined);
    if (typeof type !== 'string') continue;
    fieldTypes[name] = type;
    const multiple = p.multiple ?? (owner && field ? fields.multiValued.get(owner)?.includes(field) : undefined);
    if (isMultiValueField({ type, multiple: multiple === true })) multiValueFields.push(name);
  }

  for (const { p, name } of params) {
    const offered = celSourceOf(p.visible);
    const offeredReads = offered ? collectCelRootIdentifiers(offered) : undefined;
    if (offered && offeredReads?.ok && offeredReads.roots.includes('record')) {
      issues.push({
        where: `${where} param '${name}' visible`,
        source: offered,
        severity: 'warning',
        message: '`visible` of an action param reads `record`, which names nothing there: the condition cannot be '
          + 'evaluated and the param is always shown. `visible` is who is offered the param (`current_user`, '
          + '`features`). To ask for it by what is entered in another param, move the condition to `visibleWhen`.',
      });
    }
    for (const key of CONDITION_KEYS) {
      const source = celSourceOf(p[key]);
      if (!source) continue;
      const at = { where: `${where} param '${name}' ${key}`, source };
      const refusal = unreadableMessage(key, source, names, fieldTypes, costs[key]);
      if (refusal) {
        issues.push({ ...at, severity: 'error', message: refusal });
        continue;
      }
      const judged = validateExpression('predicate', p[key] as string, { scope: 'record', fieldTypes, multiValueFields });
      for (const e of judged.errors) issues.push({ ...at, severity: 'error', message: e.message });
      for (const w of judged.warnings) issues.push({ ...at, severity: 'warning', message: w.message });
      if (judged.errors.length > 0) continue;
      const faults = workingDayElsewhereMessage(source) ?? emptyValueMessage(key, source, names, costs[key]);
      if (faults) issues.push({ ...at, severity: 'error', message: faults });
    }
  }
  return [...issues, ...circleIssues(where, params)];
}

/** The refusal of a read the judge binds nothing for, or `undefined`. */
function unreadableMessage(
  key: (typeof CONDITION_KEYS)[number],
  source: string,
  names: readonly string[],
  types: Readonly<Record<string, string>>,
  cost: string,
): string | undefined {
  const read = collectCelRootIdentifiers(source);
  // A source that does not parse is the syntax check's to report.
  if (!read.ok) return undefined;

  const elsewhere = [...SCOPE_ROOTS, 'preflight']
    .find((root) => root !== 'record' && root !== 'current_user' && !names.includes(root) && read.roots.includes(root));
  if (elsewhere) {
    return `\`${key}\` of an action param reads \`${elsewhere}\`, but it binds only \`record\`, the values entered in `
      + `the dialog, and \`current_user\`. ${cost} Read another param as \`record.<param>\`. A condition `
      + 'on the page or on a feature belongs in `visible`.';
  }

  const member = readsUnder(source, 'current_user').find((m) => !USER_MEMBERS.includes(m));
  if (member !== undefined) {
    return `\`${key}\` of an action param reads \`current_user.${member}\`, which the server does not bind there. `
      + `${cost} It may read ${ticked(USER_MEMBERS.map((m) => `current_user.${m}`))}.`;
  }

  const unknown = readsUnder(source, 'record').find((n) => !names.includes(n));
  if (unknown !== undefined) {
    const near = nearestName(unknown, names);
    return `\`${key}\` of an action param reads \`record.${unknown}\`, but the action has no param \`${unknown}\`. ${RECORD_IS} `
      + `${cost} ${near ? `Did you mean \`record.${near}\`? ` : ''}The params are ${ticked(names)}. To read a `
      + `field of the record, declare a param for it with \`defaultFromRow: true\`.`;
  }

  const through = [...(analyzeRelationshipTraversals(source, 'record')?.traversals.keys() ?? [])]
    .find((n) => REFERENCE_VALUE_TYPES.has(types[n] ?? ''));
  if (through !== undefined) {
    return `\`${key}\` of an action param reads a field through \`record.${through}\`, but a picked record is its bare `
      + `id in the dialog. ${cost} Compare the id itself (\`record.${through} == '…'\`), or test that one `
      + `is picked (\`record.${through} != null\`).`;
  }
  return undefined;
}

/**
 * The refusal of a condition that cannot be evaluated while a param has no
 * value, which is how every dialog opens: an operator CEL has no `null`
 * overload for, found where it stands, or a fault of the whole condition over
 * an empty dialog.
 */
function emptyValueMessage(key: (typeof CONDITION_KEYS)[number], source: string, names: readonly string[], cost: string): string | undefined {
  const [operand] = findUnguardedNullableOperands(source, { nullableFields: new Set(names), roots: ['record'] });
  const fix = (n: string) => `Test it first: \`record.${n} != null && …\`.`;
  if (operand) {
    return `\`${key}\` applies \`${operand.operator}\` to \`${operand.operand}\`, which is \`null\` until a value is entered. `
      + `${cost} ${fix(operand.operand.replace(/^record\.\??/, ''))}`;
  }
  let reason: string | undefined;
  evalFieldPredicate(source, Object.fromEntries(names.map((n) => [n, null])), false, undefined, { current_user: SOMEONE }, {
    warn: false,
    onFault: (why) => { [reason] = why.split('\n'); },
  });
  if (reason === undefined) return undefined;
  const [first] = readsUnder(source, 'record');
  return `\`${key}\` cannot be evaluated while nothing is entered in the dialog: ${reason}. ${cost} `
    + `A param with no value is \`null\`.${first !== undefined ? ` ${fix(first)}` : ''}`;
}

/** The refusal of params whose `visibleWhen` read each other, once for each circle. */
function circleIssues(where: string, params: ReadonlyArray<{ p: AnyRec; name: string }>): ExprIssue[] {
  const reads = new Map<string, { source: string; of: string[] }>();
  for (const { p, name } of params) {
    const source = celSourceOf(p.visibleWhen);
    if (source) reads.set(name, { source, of: readsUnder(source, 'record') });
  }
  const issues: ExprIssue[] = [];
  const settled = new Set<string>();
  const walk = (name: string, path: string[]): void => {
    const start = path.indexOf(name);
    if (start >= 0) {
      const circle = path.slice(start);
      circle.forEach((n) => settled.add(n));
      issues.push({
        where: `${where} param '${circle[0]}' visibleWhen`,
        source: reads.get(circle[0]!)!.source,
        severity: 'error',
        message: circle.length === 1
          ? `\`visibleWhen\` of param \`${circle[0]}\` reads its own value. A param that is not asked for has no value, `
            + 'so it could never be asked for again. Read another param.'
          : `The \`visibleWhen\` of ${ticked(circle)} read each other in a circle. A param that is not asked for has no `
            + 'value for the others to read, so no answer holds. Take one of them out of the circle.',
      });
      return;
    }
    if (settled.has(name)) return;
    for (const next of reads.get(name)?.of ?? []) if (reads.has(next)) walk(next, [...path, name]);
    settled.add(name);
  };
  for (const name of reads.keys()) walk(name, []);
  return issues;
}
