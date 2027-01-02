/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The value a param's default gives when its dialog opens (objectstack#48143),
 * for the dialog of one record and the dialog of a selection alike.
 *
 * A literal is used as written. A default worked out (`{ dialect: 'cel',
 * source: 'today()' }`) is evaluated by {@link evaluateExpressionDefault}, the
 * engine a create form uses, so "today" is the organization's calendar day
 * (ADR-0053). A param has no record: a default that reads one comes to nothing.
 *
 * `NOW()`, and its CEL spelling `now()`, is the moment the dialog opens: the
 * organization's day on a `date`, the instant on a `datetime`. A create form
 * leaves both to the server; here the dialog is what decides the value, and
 * the person sees it before it is sent.
 */
import { isCurrentUserDefaultToken, isRuntimeDefaultToken } from '@objectstack/spec/browser-safe';
import { isRuntimeDefault } from '../validation/server-owned-value.js';
import { evaluateExpressionDefault } from './expressionDefault.js';

export interface DialogParamDefaultScope {
  /** The param's declared type: it decides the shape of a date. */
  readonly type?: unknown;
  /** The organization's IANA time zone, when known. */
  readonly timeZone?: string | null;
  /** The dialog's predicate scope: its `current_user` is the acting user. */
  readonly scope?: Readonly<Record<string, unknown>> | null;
  readonly now?: Date;
}

/** Types whose own value may be an object that looks like an expression. */
const OBJECT_VALUED: ReadonlySet<unknown> = new Set(['json', 'record', 'composite', 'repeater']);
const TEMPORAL: ReadonlySet<unknown> = new Set(['date', 'datetime', 'time']);
const TODAY = { dialect: 'cel', source: 'today()' } as const;

const warned = new Set<string>();

/**
 * The opening value, or `undefined` when there is none (yet): the default
 * cannot be worked out, which is said once on the console, or it reads the
 * day and the organization's time zone has not been served.
 */
export function dialogParamDefault(name: string, defaultValue: unknown, scope: DialogParamDefaultScope): unknown {
  if (OBJECT_VALUED.has(scope.type)) return defaultValue;
  if (!isRuntimeDefault(defaultValue) || isCurrentUserDefaultToken(defaultValue)) return defaultValue;
  const isToken = isRuntimeDefaultToken(defaultValue);
  // The token is an instruction on a temporal type only; elsewhere it is the text it spells.
  if (isToken && !TEMPORAL.has(scope.type)) return defaultValue;
  const isNow = isToken || (defaultValue as { source: string }).source.trim() === 'now()';
  const now = scope.now ?? new Date();
  if (isNow && scope.type === 'datetime') return now.toISOString();

  const expression = isNow && scope.type === 'date' ? TODAY : defaultValue;
  // No record is bound: a read of one is unknown, never an empty record's answer.
  const facts = { fieldType: scope.type, record: {}, unknownField: () => true, scope: scope.scope, now };
  const answer = evaluateExpressionDefault(expression, { ...facts, timeZone: scope.timeZone });
  if (answer.status === 'value') return answer.value ?? undefined;
  // Waiting for the zone is no fault of the declaration.
  const waits = !scope.timeZone && evaluateExpressionDefault(expression, { ...facts, timeZone: 'UTC' }).status === 'value';
  const said = `${name}|${JSON.stringify(defaultValue)}`;
  if (!waits && !warned.has(said)) {
    warned.add(said);
    console.warn(
      `[dialogParamDefault] The default ${JSON.stringify(defaultValue)} of param "${name}" cannot be worked out when `
        + 'the dialog opens, so the param starts empty. No record is bound here: write an expression over the day '
        + "(`today()`, `daysFromNow(7)`) or a literal value.",
    );
  }
  return undefined;
}
