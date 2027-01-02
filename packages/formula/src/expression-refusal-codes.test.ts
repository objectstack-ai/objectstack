// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal codes `validateExpression` and `collectCelRootIdentifiers` carry
 * beside their English message (`expression-refusal.ts`).
 *
 * Two kinds of pin, and they fail for different reasons:
 *
 *  - **One test per code** — the code, its params exactly, and the English
 *    message exactly. The message pins are the control for adding the code: a
 *    code rides BESIDE the sentence API callers, the CLI and the agent tool
 *    already read, and must not change a byte of it. Where a message embeds a
 *    diagnostic the CEL or template engine wrote (`detail`), the expected text
 *    takes that diagnostic from the engine itself — the pin is on our words and
 *    on the pass-through, never on the engine's wording.
 *  - **The closed set** — every code has a pin and nothing else does; every
 *    refusal a broad sweep of inputs provokes carries a code from the set, with
 *    params the message actually interpolates; and at the type level a refusal
 *    without a code does not compile. A new refusal path without a code goes
 *    red at the type check, and a code nobody pinned goes red here.
 */

import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { celEngine, collectCelRootIdentifiers, type CelRootIdentifiersResult } from './cel-engine';
import { templateEngine } from './template-engine';
import { validateExpression, type ExprInput, type ExprSchemaHint, type ExprValidationError, type FieldRole } from './validate';
import {
  EXPRESSION_REFUSAL_CODES,
  type CelRootsRefusalCode,
  type ExpressionRefusalCode,
  type ExpressionRefusalParams,
} from './expression-refusal';
import * as formula from './index';

/** What one refusal says, whichever producer said it. */
interface Said {
  readonly code: string;
  readonly params: unknown;
  readonly message: string;
}

/** The CEL engine's own diagnostic for `source` — what a CEL code's `detail` passes through. */
function celDetail(source: string): string {
  const compiled = celEngine.compile(source);
  if (compiled.ok) throw new Error(`expected \`${source}\` not to compile`);
  return compiled.error.message;
}

/** The template engine's own diagnostic for `source`. */
function templateDetail(source: string): string {
  const compiled = templateEngine.compile(source);
  if (compiled.ok) throw new Error(`expected \`${source}\` not to compile as a template`);
  return compiled.error.message;
}

/** The one refusal `validateExpression` reports, as an error, with nothing beside it. */
function onlyError(role: FieldRole, input: ExprInput, schema?: ExprSchemaHint): Said {
  const r = validateExpression(role, input, schema);
  expect(r.ok).toBe(false);
  expect(r.warnings).toHaveLength(0);
  expect(r.errors).toHaveLength(1);
  return r.errors[0];
}

/** The one advisory `validateExpression` reports, with no error beside it. */
function onlyWarning(role: FieldRole, input: ExprInput, schema?: ExprSchemaHint): Said {
  const r = validateExpression(role, input, schema);
  expect(r.ok).toBe(true);
  expect(r.errors).toHaveLength(0);
  expect(r.warnings).toHaveLength(1);
  return r.warnings[0];
}

/** `collectCelRootIdentifiers`'s refusal, with `error` read as the message. */
function rootsRefusal(source: string): Said {
  const r = collectCelRootIdentifiers(source);
  if (r.ok) throw new Error(`expected \`${source}\` to be refused`);
  return { code: r.code, params: r.params, message: r.error };
}

interface Pin<C extends ExpressionRefusalCode> {
  readonly produce: () => Said;
  readonly params: ExpressionRefusalParams[C];
  readonly message: string;
}

/** Over `maxListElements` (64) and under every other bound. */
const OVERSIZED_LIST = `size([${Array.from({ length: 65 }, () => '0').join(', ')}]) > 0`;

const NON_STRING_ENVELOPE_TAIL = (example: string, dialect: string): string =>
  `Write the expression as bare text (e.g. ${example}), or as an envelope whose \`source\` is that text ` +
  `(e.g. \`{ dialect: '${dialect}', source: '…' }\`).`;

const METHOD_CALL_TAIL =
  ' The callable names this platform advertises for authoring (the `functions` list `introspectScope` returns, ' +
  '`CEL_STDLIB_FUNCTIONS`) take their subject as an argument; only cel-js\'s own receiver methods ' +
  '(`record.name.split(\',\')`) are written after a dot.';

/** [#40734 N1] A date verdict's fault at a record-scoped site with no declared outcome: a formula field or a display condition. */
const RECORD_NO_OUTCOME_FAULT =
  'this faults at runtime on every row, and the server refuses no write over it: a formula field silently evaluates ' +
  'to null, and a display condition (a visibility, read-only or formatting condition, an action\'s visible, ' +
  'disabled or pressed) answers the fixed direction its kind takes on a fault, whatever the record holds: a ' +
  'field\'s visibleWhen shows the field, a field group\'s visibleWhen hides the group, a uiReadonlyWhen locks the ' +
  'field, an action\'s visible hides the action and its disabled disables it, and a console form can refuse to ' +
  'submit over a faulting field visibleWhen or uiReadonlyWhen. ';
/** [#39099] The middle and the tail of every `date-number-ordering-*` sentence. */
const DATE_NUMBER_ORDERING_HELD =
  'The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as its ISO-8601 instant), and no overload ' +
  'orders that text, a date or a duration against a number: ';
const DATE_NUMBER_ORDERING_USE =
  'Use `daysBetween(a, b)` for the whole days from one date to another (`daysBetween(d, today()) > 5`: more than ' +
  'five days after `d`), and compare a date with a date — `daysFromNow(n)` / `addDays(d, n)` shift one ' +
  '(`d < daysFromNow(5)`: earlier than five days from now).';

/** [#46195] The rewrites every `date-operand-mismatch*` sentence closes on, over the author's own field. */
const dateOperandUse = (d: string): string =>
  `Compare a length of time with a length of time (\`now() - ${d} > duration('24h')\`: more than 24 hours after ` +
  `\`${d}\`), count whole days (\`daysBetween(${d}, today()) > 1\`), or compare a date with a date (\`${d} < ` +
  `addDays(now(), -1)\`: earlier than one day ago).`;

const UNKNOWN_FUNCTION_TAIL =
  ' The callable names this platform advertises for authoring are the `functions` list `introspectScope` returns ' +
  '(`CEL_STDLIB_FUNCTIONS`) — pick one of those, or precompute the value in a stored field and reference that field instead.';

/**
 * Every code, its primary case first. The mapped type makes a code without a
 * pin a type error in this file; the first test below makes it a red run.
 */
const PINS: { readonly [C in ExpressionRefusalCode]: readonly [Pin<C>, ...Pin<C>[]] } = {
  'envelope-source-not-text': [
    {
      produce: () => onlyError('predicate', { dialect: 'cel', source: 42 } as unknown as ExprInput),
      params: { role: 'predicate', found: 'number' },
      message:
        'invalid predicate envelope: an expression envelope carries its expression as a string `source` — found a number. ' +
        NON_STRING_ENVELOPE_TAIL('`record.rating >= 4`', 'cel'),
    },
    {
      produce: () => onlyError('template', { source: ['a'] } as unknown as ExprInput),
      params: { role: 'template', found: 'array' },
      message:
        'invalid template envelope: an expression envelope carries its expression as a string `source` — found an array. ' +
        NON_STRING_ENVELOPE_TAIL('`Hi {{ record.name }}`', 'template'),
    },
    {
      produce: () => onlyError('value', { source: { a: 1 } } as unknown as ExprInput),
      params: { role: 'value', found: 'object' },
      message:
        'invalid value envelope: an expression envelope carries its expression as a string `source` — found an object. ' +
        NON_STRING_ENVELOPE_TAIL('`record.rating >= 4`', 'cel'),
    },
  ],
  'template-dialect-mismatch': [
    {
      produce: () => onlyError('template', { dialect: 'cel', source: 'x' }),
      params: { dialect: 'cel' },
      message: 'expected a text template but got a `cel` expression.',
    },
  ],
  'invalid-template': [
    {
      produce: () => onlyError('template', 'Hi {{ record.name '),
      params: { detail: templateDetail('Hi {{ record.name ') },
      message: `invalid template: ${templateDetail('Hi {{ record.name ')} (holes use \`{{ path }}\`).`,
    },
  ],
  'template-single-brace': [
    {
      produce: () => onlyError('template', 'Hi {name}'),
      params: { ref: 'name' },
      message: 'single-brace `{name}` is not a valid template hole — use double braces: `{{ name }}`.',
    },
  ],
  'cel-dialect-mismatch': [
    {
      produce: () => onlyError('predicate', { dialect: 'js', source: 'x' }),
      params: { dialect: 'js' },
      message: 'expected a CEL expression but got a `js` dialect.',
    },
  ],
  'invalid-cel': [
    {
      produce: () => onlyError('predicate', 'record.rating >='),
      params: { role: 'predicate', detail: celDetail('record.rating >='), celCode: 'unexpected_token', pos: { start: 16, end: 16 } },
      message: `invalid CEL predicate: ${celDetail('record.rating >=')} — predicates are bare CEL (e.g. \`record.rating >= 4\`).`,
    },
    {
      produce: () => onlyError('value', "1 + 'a'"),
      params: { role: 'value', detail: celDetail("1 + 'a'"), celCode: 'no_such_overload', pos: { start: 0, end: 7 } },
      message: `invalid CEL value: ${celDetail("1 + 'a'")} — values are bare CEL (e.g. \`record.rating >= 4\`).`,
    },
  ],
  'cel-optional-read': [
    {
      produce: () => onlyError('predicate', 'record.?a > 1'),
      params: {
        role: 'predicate', detail: celDetail('record.?a > 1'), celCode: 'no_such_overload', pos: { start: 0, end: 13 }, operator: '>',
        reads: [{
          reference: 'record.?a', plain: 'record.a', guarded: 'has(record.a) && record.a != null && (…)',
          defaulted: 'coalesce(record.?a.orValue(null), <default>)',
        }],
      },
      message:
        `invalid CEL predicate: ${celDetail('record.?a > 1')} — \`record.?a\` is an optional read, and \`>\` cannot be applied ` +
        'to one. Write the plain read `record.a` behind its guard: `has(record.a) && record.a != null && (…)`, with the condition ' +
        'in the parentheses. Or give the optional read a default, `coalesce(record.?a.orValue(null), <default>)`: the default ' +
        'stands in where the value is missing or null.',
    },
    {
      produce: () => onlyError('predicate', 'record.?a == null'),
      params: {
        role: 'predicate', detail: celDetail('record.?a == null'), celCode: 'no_such_overload', pos: { start: 0, end: 17 }, operator: '==',
        reads: [{ reference: 'record.?a', nullTest: '(!has(record.a) || record.a == null)' }],
      },
      message:
        `invalid CEL predicate: ${celDetail('record.?a == null')} — \`record.?a\` is an optional read, and \`==\` cannot be ` +
        'applied to one. Test the plain read, `(!has(record.a) || record.a == null)`.',
    },
    {
      // An index has no guard to name, and two reads are two entries.
      produce: () => onlyError('value', 'record.?t[0] + record.?b'),
      params: {
        role: 'value', detail: celDetail('record.?t[0] + record.?b'), celCode: 'no_such_overload', pos: { start: 0, end: 24 }, operator: '+',
        reads: [
          { reference: 'record.?t[0]', defaulted: 'coalesce(record.?t[0].orValue(null), <default>)' },
          {
            reference: 'record.?b', plain: 'record.b', guarded: 'has(record.b) && record.b != null ? (…) : <default>',
            defaulted: 'coalesce(record.?b.orValue(null), <default>)',
          },
        ],
      },
      message:
        `invalid CEL value: ${celDetail('record.?t[0] + record.?b')} — \`record.?t[0]\` is an optional read, and \`+\` cannot be ` +
        'applied to one. Give the optional read a default, `coalesce(record.?t[0].orValue(null), <default>)`: the default stands ' +
        'in where the value is missing or null. The same holds for `record.?b`: ' +
        '`has(record.b) && record.b != null ? (…) : <default>`, or `coalesce(record.?b.orValue(null), <default>)`.',
    },
    {
      // A query filter that lowers with no spelling: the comparison the message names, in their place.
      produce: () => onlyError('predicate', '!record.?a', { scope: 'record', filterCompiled: true }),
      params: {
        role: 'predicate', detail: celDetail('!record.?a'), celCode: 'no_such_overload', pos: { start: 0, end: 10 }, operator: '!',
        reads: [{ reference: 'record.?a', filterComparison: 'record.<field> == <value>' }],
      },
      message:
        `invalid CEL predicate: ${celDetail('!record.?a')} — \`record.?a\` is an optional read, and \`!\` cannot be applied to one. ` +
        'The condition compiles to a query filter, and it does not compile with the plain read either: compare a field of the record ' +
        'itself with a value, `record.<field> == <value>`.',
    },
    {
      // A reference the site does not resolve: the reference to compare, in the place of a spelling.
      produce: () => onlyError('predicate', "record.?owner.name == 'x'", { scope: 'record', fieldTypes: { owner: 'lookup' } }),
      params: {
        role: 'predicate', detail: celDetail("record.?owner.name == 'x'"), celCode: 'no_such_overload', pos: { start: 0, end: 25 }, operator: '==',
        reads: [{ reference: 'record.?owner.name', unresolvedReference: 'record.owner' }],
      },
      message:
        `invalid CEL predicate: ${celDetail("record.?owner.name == 'x'")} — \`record.?owner.name\` is an optional read, and \`==\` cannot ` +
        'be applied to one. No other spelling reads it here either: `record.owner` is a reference, and this site does not resolve it ' +
        'to the related record. Compare `record.owner` itself with an id.',
    },
  ],
  'cel-too-large': [
    {
      produce: () => onlyError('predicate', OVERSIZED_LIST),
      params: { role: 'predicate', detail: celDetail(OVERSIZED_LIST), limit: 'maxListElements', limitValue: 64 },
      message:
        `invalid CEL predicate: ${celDetail(OVERSIZED_LIST)} — this is valid CEL that exceeds the \`maxListElements\` ` +
        'budget (limit 64) — a SIZE fault, not a dialect mistake, so re-spelling the expression will not fix it. ' +
        'Shrink it (fewer clauses, shallower nesting, fewer list elements), or precompute the heavy part into a stored ' +
        'field and reference that field instead. Splitting it into several expressions changes how they combine at ' +
        'this authoring site, so check that site\'s semantics before doing that.',
    },
  ],
  'cel-method-call': [
    {
      produce: () => onlyError('predicate', "record.name.upper() == 'X'"),
      params: { role: 'predicate', detail: celDetail("record.name.upper() == 'X'"), name: 'upper', receiver: 'record.name' },
      message:
        `invalid CEL predicate: ${celDetail("record.name.upper() == 'X'")} — \`upper\` is callable bare, not as a method — ` +
        'a CALL-SHAPE fault, not a dialect mistake, so re-spelling the expression will not fix it. ' +
        'Write `upper(record.name)` instead.' + METHOD_CALL_TAIL,
    },
    {
      produce: () => onlyError('predicate', "record.tags[0].upper() == 'X'"),
      params: { role: 'predicate', detail: celDetail("record.tags[0].upper() == 'X'"), name: 'upper' },
      message:
        `invalid CEL predicate: ${celDetail("record.tags[0].upper() == 'X'")} — \`upper\` is callable bare, not as a method — ` +
        'a CALL-SHAPE fault, not a dialect mistake, so re-spelling the expression will not fix it. ' +
        'Write `upper(…)` with the receiver as its first argument instead.' + METHOD_CALL_TAIL,
    },
  ],
  'cel-unknown-function': [
    {
      produce: () => onlyError('predicate', "upperr(record.name) == 'X'"),
      params: { role: 'predicate', detail: celDetail("upperr(record.name) == 'X'"), name: 'upperr', suggestion: 'upper' },
      message:
        `invalid CEL predicate: ${celDetail("upperr(record.name) == 'X'")} — \`upperr\` is not a callable name here — ` +
        'a NAME fault, not a dialect mistake, so re-spelling the expression will not fix it. Did you mean `upper`?' +
        UNKNOWN_FUNCTION_TAIL,
    },
    {
      produce: () => onlyError('value', 'frobnicate(record.x)'),
      params: { role: 'value', detail: celDetail('frobnicate(record.x)'), name: 'frobnicate' },
      message:
        `invalid CEL value: ${celDetail('frobnicate(record.x)')} — \`frobnicate\` is not a callable name here — ` +
        'a NAME fault, not a dialect mistake, so re-spelling the expression will not fix it.' + UNKNOWN_FUNCTION_TAIL,
    },
  ],
  'cel-template-brace': [
    {
      produce: () => onlyError('predicate', "{status} == 'x'"),
      params: { role: 'predicate', detail: celDetail("{status} == 'x'"), ref: 'status' },
      message:
        `invalid CEL predicate: ${celDetail("{status} == 'x'")} — it looks like a \`{status}\` template brace was used ` +
        'inside a CEL expression — `{…}` parses as a CEL map literal and fails. Write the bare reference instead, e.g. `status`.',
    },
  ],
  'unknown-field': [
    {
      produce: () => onlyError('predicate', 'record.amout > 1', { fields: ['amount'], objectName: 'deal' }),
      params: { field: 'amout', objectName: 'deal', suggestion: 'amount' },
      message: 'unknown field `amout` on `deal` — did you mean `amount`?',
    },
    {
      produce: () => onlyError('predicate', 'record.zzz > 1', { fields: ['amount'] }),
      params: { field: 'zzz' },
      message: 'unknown field `zzz`',
    },
    {
      // A declared read attachment's second segment (#22386): the same code,
      // the dotted path, and the optional clause naming the declared leaves.
      produce: () =>
        onlyError('predicate', 'record.viewer.can_actt', {
          fields: ['status', 'viewer'],
          objectName: 'approval',
          attachedOnRead: { viewer: ['can_act', 'is_submitter'] },
        }),
      params: {
        field: 'viewer.can_actt',
        objectName: 'approval',
        suggestion: 'viewer.can_act',
        block: 'viewer',
        leaves: ['can_act', 'is_submitter'],
      },
      message:
        'unknown field `viewer.can_actt` on `approval` (the read attachment `viewer` declares `can_act`, `is_submitter`) ' +
        '— did you mean `viewer.can_act`?',
    },
  ],
  'unknown-role': [
    {
      produce: () => onlyError('predicate', "'org_admni' in current_user.positions", { roleCatalog: ['org_admin', 'sales'] }),
      params: { name: 'org_admni', suggestion: 'org_admin', catalog: ['org_admin', 'sales'] },
      message: 'unknown role `org_admni` — not a defined role; did you mean `org_admin`? Valid roles: org_admin, sales.',
    },
    {
      produce: () => onlyError('predicate', "'zzzzzzzz' in current_user.positions", { roleCatalog: ['org_admin', 'sales'] }),
      params: { name: 'zzzzzzzz', catalog: ['org_admin', 'sales'] },
      message: 'unknown role `zzzzzzzz` — not a defined role. Valid roles: org_admin, sales.',
    },
  ],
  'unbound-root': [
    {
      produce: () => onlyError('predicate', "pge.selectedProjectId != ''", { scope: 'record', roots: ['page'] }),
      params: { name: 'pge', roots: ['page'], suggestion: 'page' },
      message:
        'unbound root `pge` — beyond the record this authoring surface binds `page`, and `pge` is none of them: ' +
        '`pge.…` is an unknown variable, so the expression faults with `Unknown variable: pge` instead of reading it. ' +
        'Did you mean `page`?',
    },
  ],
  'bare-reference': [
    {
      produce: () => onlyError('value', 'amount * 2', { scope: 'record' }),
      params: { name: 'amount' },
      message:
        'bare reference `amount` — a formula/validation expression binds the record as the `record` namespace, ' +
        'not at top level, so `amount` is an unknown variable and the expression faults with `Unknown variable: amount` ' +
        'instead of reading the field. The site\'s fault rule decides the outcome (a formula field reads null, an ' +
        '`error` validation rule refuses the write, an action\'s `visible` hides the action). Write `record.amount`.',
    },
  ],
  'date-arithmetic': [
    {
      produce: () => onlyError('value', 'record.close_date + 1', { scope: 'record', fieldTypes: { close_date: 'date' } }),
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'record.close_date' },
      message:
        'date arithmetic `google.protobuf.Timestamp + int` — `record.close_date` is a date, and CEL can\'t do arithmetic ' +
        'on dates: ' + RECORD_NO_OUTCOME_FAULT + 'Use `daysBetween(a, b)` for the span ' +
        'in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date.',
    },
  ],
  // [#30250] A fail-closed site: the fault refuses the write, nothing reads null.
  'date-arithmetic-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', 'record.close_date + 1 > 3', {
          scope: 'record',
          fieldTypes: { close_date: 'date' },
          faultOutcome: 'fail-closed',
        }),
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'record.close_date' },
      message:
        'date arithmetic `google.protobuf.Timestamp + int` — `record.close_date` is a date, and CEL can\'t do arithmetic ' +
        'on dates: this faults at runtime, and here an expression that cannot be evaluated fails closed: the write (or the operation ' +
        'a hook guards) is refused, not skipped (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date.',
    },
  ],
  // [#30494] An advisory (fail-open) rule: the fault skips the rule and the
  // write proceeds, nothing reads null.
  'date-arithmetic-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'record.close_date + 1 > 3', {
          scope: 'record',
          fieldTypes: { close_date: 'date' },
          faultOutcome: 'fail-open',
        }),
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'record.close_date' },
      message:
        'date arithmetic `google.protobuf.Timestamp + int` — `record.close_date` is a date, and CEL can\'t do arithmetic ' +
        'on dates: ' +
        'this faults at runtime, and here the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: ' +
        'the write proceeds, the rule is never applied (its advisory never fires), and the only trace is a log line saying ' +
        'it could not be evaluated. ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date.',
    },
  ],
  // [#30016] A flattened (flow) condition: the fault fails the run, it never
  // reads null — `run-fails` where the run is proven to hold the field.
  'date-arithmetic-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'close_date + 1 > 3', {
          fields: ['close_date'],
          fieldTypes: { close_date: 'date' },
          faultOutcome: 'run-fails',
        }),
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'close_date' },
      message:
        'date arithmetic `google.protobuf.Timestamp + int` — `close_date` is a date, and CEL can\'t do arithmetic ' +
        'on dates: this faults at runtime, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date.',
    },
  ],
  'date-arithmetic-run-may-fail': [
    {
      produce: () =>
        onlyError('predicate', 'close_date + 1 > 3', { fields: ['close_date'], fieldTypes: { close_date: 'date' } }),
      params: { operands: 'google.protobuf.Timestamp + int', reference: 'close_date' },
      message:
        'date arithmetic `google.protobuf.Timestamp + int` — `close_date` is a date, and CEL can\'t do arithmetic ' +
        'on dates: this faults wherever `close_date` holds the date when the condition runs, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date.',
    },
  ],
  'date-text-arithmetic': [
    {
      produce: () =>
        onlyError('value', 'record.end_date - record.start_date', {
          scope: 'record',
          fieldTypes: { start_date: 'date', end_date: 'date' },
        }),
      params: { operands: 'DateText - DateText', reference: 'record.start_date' },
      message:
        'date arithmetic `DateText - DateText` — `record.start_date` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        RECORD_NO_OUTCOME_FAULT + 'Use `daysBetween(a, b)` for the span in whole days, ' +
        'and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  'date-text-arithmetic-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', 'record.end_date - record.start_date > duration("24h")', {
          scope: 'record',
          fieldTypes: { start_date: 'date', end_date: 'date' },
          faultOutcome: 'fail-closed',
        }),
      params: { operands: 'DateText - DateText', reference: 'record.start_date' },
      message:
        'date arithmetic `DateText - DateText` — `record.start_date` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        'this faults at runtime, and here an expression that cannot be evaluated fails closed: the write (or the operation ' +
        'a hook guards) is refused, not skipped (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  'date-text-arithmetic-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'record.end_date - record.start_date > duration("24h")', {
          scope: 'record',
          fieldTypes: { start_date: 'date', end_date: 'date' },
          faultOutcome: 'fail-open',
        }),
      params: { operands: 'DateText - DateText', reference: 'record.start_date' },
      message:
        'date arithmetic `DateText - DateText` — `record.start_date` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        'this faults at runtime, and here the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: ' +
        'the write proceeds, the rule is never applied (its advisory never fires), and the only trace is a log line saying ' +
        'it could not be evaluated. ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  'date-text-arithmetic-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'end_at - start_at > duration("1h")', {
          fields: ['start_at', 'end_at'],
          fieldTypes: { start_at: 'datetime', end_at: 'datetime' },
          faultOutcome: 'run-fails',
        }),
      params: { operands: 'DateText - DateText', reference: 'start_at' },
      message:
        'date arithmetic `DateText - DateText` — `start_at` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        'this faults at runtime, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  'date-text-arithmetic-run-may-fail': [
    {
      produce: () =>
        onlyError('predicate', 'end_at - start_at > duration("1h")', {
          fields: ['start_at', 'end_at'],
          fieldTypes: { start_at: 'datetime', end_at: 'datetime' },
        }),
      params: { operands: 'DateText - DateText', reference: 'start_at' },
      message:
        'date arithmetic `DateText - DateText` — `start_at` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        'this faults wherever `start_at` holds that text when the condition runs, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  // [#34660] A flow value envelope: the run fails when the value is computed, and no condition runs there.
  'date-text-arithmetic-value-run-may-fail': [
    {
      produce: () =>
        onlyError('value', { dialect: 'cel', source: 'record.end_at - record.start_at' }, {
          fieldTypes: { start_at: 'datetime', end_at: 'datetime' },
          flowValueEnvelope: true,
        }),
      params: { operands: 'DateText - DateText', reference: 'record.start_at' },
      message:
        'date arithmetic `DateText - DateText` — `record.start_at` is a date field, and the runtime holds a date field ' +
        'as its text (`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which CEL can\'t do arithmetic on: ' +
        'this faults wherever `record.start_at` holds that text when the value is computed, and ' +
        'a flow value that cannot be computed fails the run: the flow stops at this step and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Use `daysBetween(a, b)` for the span in whole days, and `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  // [#32595] A call handed a date field's text that no overload accepts.
  'date-text-call': [
    {
      produce: () =>
        onlyError('value', 'isoDate(record.start_at)', { scope: 'record', fieldTypes: { start_at: 'datetime' } }),
      params: { call: 'isoDate(record.start_at)', reference: 'record.start_at', rewrite: 'isoDate(date(record.start_at))' },
      message:
        '`isoDate(record.start_at)` — `record.start_at` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        RECORD_NO_OUTCOME_FAULT +
        'Parse the text into a timestamp first: `isoDate(date(record.start_at))`.',
    },
    {
      produce: () =>
        onlyError('value', 'record.start_date.getFullYear()', { scope: 'record', fieldTypes: { start_date: 'date' } }),
      params: {
        call: 'record.start_date.getFullYear()',
        reference: 'record.start_date',
        rewrite: 'date(record.start_date).getFullYear()',
      },
      message:
        '`record.start_date.getFullYear()` — `record.start_date` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        RECORD_NO_OUTCOME_FAULT +
        'Parse the text into a timestamp first: `date(record.start_date).getFullYear()`.',
    },
    {
      // [#34363] `timestamp()`'s string overload checks clean on a date-only field's text and faults on it.
      produce: () =>
        onlyError('value', "isoDate(timestamp(record.borrow_date) + duration('168h'))", {
          scope: 'record',
          fieldTypes: { borrow_date: 'date' },
        }),
      params: {
        call: 'timestamp(record.borrow_date)',
        reference: 'record.borrow_date',
        rewrite: 'date(record.borrow_date)',
        shift: 'isoDate(addDays(record.borrow_date, N))',
      },
      message:
        '`timestamp(record.borrow_date)` — `record.borrow_date` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        RECORD_NO_OUTCOME_FAULT +
        'Parse the text into a timestamp first: `date(record.borrow_date)`. ' +
        'To shift it by N whole days and keep it a date, write `isoDate(addDays(record.borrow_date, N))`.',
    },
  ],
  'date-text-call-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', '!startsWith(isoDate(record.start_at), "2026")', {
          scope: 'record',
          fieldTypes: { start_at: 'datetime' },
          faultOutcome: 'fail-closed',
        }),
      params: { call: 'isoDate(record.start_at)', reference: 'record.start_at', rewrite: 'isoDate(date(record.start_at))' },
      message:
        '`isoDate(record.start_at)` — `record.start_at` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        'this faults at runtime, and here an expression that cannot be evaluated fails closed: the write (or the operation ' +
        'a hook guards) is refused, not skipped (it does not read null). ' +
        'Parse the text into a timestamp first: `isoDate(date(record.start_at))`.',
    },
  ],
  'date-text-call-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'isoDatetime(record.start_at) > "2026"', {
          scope: 'record',
          fieldTypes: { start_at: 'datetime' },
          faultOutcome: 'fail-open',
        }),
      params: {
        call: 'isoDatetime(record.start_at)',
        reference: 'record.start_at',
        rewrite: 'isoDatetime(date(record.start_at))',
      },
      message:
        '`isoDatetime(record.start_at)` — `record.start_at` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        'this faults at runtime, and here the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: ' +
        'the write proceeds, the rule is never applied (its advisory never fires), and the only trace is a log line saying ' +
        'it could not be evaluated. ' +
        'Parse the text into a timestamp first: `isoDatetime(date(record.start_at))`.',
    },
  ],
  'date-text-call-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'isoDate(start_at) == "2026-11-01"', {
          fields: ['start_at'],
          fieldTypes: { start_at: 'datetime' },
          faultOutcome: 'run-fails',
        }),
      params: { call: 'isoDate(start_at)', reference: 'start_at', rewrite: 'isoDate(date(start_at))' },
      message:
        '`isoDate(start_at)` — `start_at` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        'this faults at runtime, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Parse the text into a timestamp first: `isoDate(date(start_at))`.',
    },
  ],
  'date-text-call-run-may-fail': [
    {
      produce: () =>
        onlyError('predicate', 'isoDate(start_at) == "2026-11-01"', {
          fields: ['start_at'],
          fieldTypes: { start_at: 'datetime' },
        }),
      params: { call: 'isoDate(start_at)', reference: 'start_at', rewrite: 'isoDate(date(start_at))' },
      message:
        '`isoDate(start_at)` — `start_at` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        'this faults wherever `start_at` holds that text when the condition runs, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Parse the text into a timestamp first: `isoDate(date(start_at))`.',
    },
  ],
  // [#34660] The same call in a flow value envelope, with the optional `shift` clause.
  'date-text-call-value-run-may-fail': [
    {
      produce: () =>
        onlyError('value', { dialect: 'cel', source: "isoDate(timestamp(record.borrow_date) + duration('168h'))" }, {
          fieldTypes: { borrow_date: 'date' },
          flowValueEnvelope: true,
        }),
      params: {
        call: 'timestamp(record.borrow_date)',
        reference: 'record.borrow_date',
        rewrite: 'date(record.borrow_date)',
        shift: 'isoDate(addDays(record.borrow_date, N))',
      },
      message:
        '`timestamp(record.borrow_date)` — `record.borrow_date` is a date field, and the runtime holds a date field as its text ' +
        '(`YYYY-MM-DD`, or an ISO-8601 instant for a date-time), which this call does not accept: ' +
        'this faults wherever `record.borrow_date` holds that text when the value is computed, and ' +
        'a flow value that cannot be computed fails the run: the flow stops at this step and the work the flow ' +
        'exists to do is not done (it does not read null). ' +
        'Parse the text into a timestamp first: `date(record.borrow_date)`. ' +
        'To shift it by N whole days and keep it a date, write `isoDate(addDays(record.borrow_date, N))`.',
    },
  ],
  'date-duration-value': [
    {
      produce: () =>
        onlyError('value', 'today() - record.start_date', { scope: 'record', fieldTypes: { start_date: 'date' } }),
      params: { reference: 'record.start_date' },
      message:
        'date arithmetic — this computes a `google.protobuf.Duration` from `record.start_date`, and a field can\'t hold ' +
        'a duration: it reads `{}` at runtime. Use `daysBetween(a, b)` for the span in whole days, and ' +
        '`daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
    {
      produce: () => onlyError('value', 'today() - daysAgo(3)', { scope: 'record', fieldTypes: { name: 'text' } }),
      params: {},
      message:
        'date arithmetic — this computes a `google.protobuf.Duration`, and a field can\'t hold ' +
        'a duration: it reads `{}` at runtime. Use `daysBetween(a, b)` for the span in whole days, and ' +
        '`daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)` to shift a date. ' +
        'For a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration: ' +
        '`(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`.',
    },
  ],
  'type-mismatch': [
    {
      produce: () => onlyWarning('predicate', 'record.name > 5', { scope: 'record', fieldTypes: { name: 'text' } }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'record.name' },
      message:
        'type mismatch `string > int` — `record.name` holds text but is used with `>` against a number. This faults at ' +
        'runtime, so the expression silently evaluates to null (unless the value happens to be numeric). Use a number ' +
        'field, or drop the arithmetic/comparison.',
    },
    {
      produce: () =>
        onlyWarning('predicate', 'record.active + 1 > 5', { scope: 'record', fieldTypes: { active: 'boolean' } }),
      params: { operands: 'bool + int', operator: '+', held: 'boolean', reference: 'record.active' },
      message:
        'type mismatch `bool + int` — `record.active` holds a boolean but is used with `+` against a number. This faults ' +
        'at runtime, so the expression silently evaluates to null (unless the value happens to be numeric). Use a number ' +
        'field, or drop the arithmetic/comparison.',
    },
  ],
  // [#29926] One code per fault outcome the caller declares (`faultOutcome`):
  // the three sentences differ in what the runtime does, so they are three
  // codes. `type-mismatch-fail-closed` is the sentence #29904 served as
  // `type-mismatch` with `outcome: 'fail-closed'`, byte for byte.
  'type-mismatch-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', 'record.name > 5', { scope: 'record', fieldTypes: { name: 'text' }, faultOutcome: 'fail-closed' }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'record.name' },
      message:
        'type mismatch `string > int` — `record.name` holds text but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and here ' +
        'an expression that cannot be evaluated fails closed: the write (or the operation a hook guards) is refused, not ' +
        'skipped. ' +
        'Compare like with like: use a number field, compare text with text, or convert explicitly — `size(record.name)` for its ' +
        'length, `double(record.name)` for its value (which itself faults on text that is not a number).',
    },
    {
      produce: () =>
        onlyError('predicate', 'record.active > 0', { scope: 'record', fieldTypes: { active: 'boolean' }, faultOutcome: 'fail-closed' }),
      params: { operands: 'bool > int', operator: '>', held: 'boolean', reference: 'record.active' },
      message:
        'type mismatch `bool > int` — `record.active` holds a boolean but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and here ' +
        'an expression that cannot be evaluated fails closed: the write (or the operation a hook guards) is refused, not ' +
        'skipped. Compare a boolean with `true` / `false`, or use a number field.',
    },
  ],
  'type-mismatch-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'name > 5', { scope: 'flattened', fields: ['name'], fieldTypes: { name: 'text' }, faultOutcome: 'run-fails' }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'name' },
      message:
        'type mismatch `string > int` — `name` holds text but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and here ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition, the write that fired ' +
        'it still lands, and the work the flow exists to do is not done. ' +
        'Compare like with like: use a number field, compare text with text, or convert explicitly — `size(name)` for its ' +
        'length, `double(name)` for its value (which itself faults on text that is not a number).',
    },
  ],
  // [#30250] The same outcome on a time-relative sweep, which no write fires.
  'type-mismatch-sweep-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'name > 5', {
          scope: 'flattened', fields: ['name'], fieldTypes: { name: 'text' }, faultOutcome: 'run-fails', timeRelativeSweep: true,
        }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'name' },
      message:
        'type mismatch `string > int` — `name` holds text but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and here ' +
        'a flow condition that cannot be evaluated fails the run: the time-relative sweep starts one run per row it finds, ' +
        'the run for this row stops at this condition and the work the flow exists to do is not done for that row, and ' +
        'nothing else happens (the sweep logs the failure and goes on to the next row). ' +
        'Compare like with like: use a number field, compare text with text, or convert explicitly — `size(name)` for its ' +
        'length, `double(name)` for its value (which itself faults on text that is not a number).',
    },
  ],
  'type-mismatch-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'record.name > 5', { scope: 'record', fieldTypes: { name: 'text' }, faultOutcome: 'fail-open' }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'record.name' },
      message:
        'type mismatch `string > int` — `record.name` holds text but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and here ' +
        'the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: the write proceeds, the rule is ' +
        'never applied (its advisory never fires), and the only trace is a log line saying it could not be evaluated. ' +
        'Compare like with like: use a number field, compare text with text, or convert explicitly — `size(record.name)` for its ' +
        'length, `double(record.name)` for its value (which itself faults on text that is not a number).',
    },
  ],
  // [#29959] A flow condition the caller declared no outcome for: still a
  // warning, worded for the failed run a fault is there (never a null). The
  // second case is the `record.<field>` read, judged as its bare name is.
  'type-mismatch-run-may-fail': [
    {
      produce: () => onlyWarning('predicate', 'name > 5', { scope: 'flattened', fields: ['name'], fieldTypes: { name: 'text' } }),
      params: { operands: 'string > int', operator: '>', held: 'text', reference: 'name' },
      message:
        'type mismatch `string > int` — `name` holds text but is used with `>` against a number. CEL has no such operation, so ' +
        'wherever the value is not numeric text (an empty value included) the expression faults, and a flow condition that ' +
        'faults when it is evaluated fails the run: the flow stops at this condition and the work it exists to do is not done ' +
        '(it does not read null). Whether `name` holds text there depends on what the run binds, which this check cannot ' +
        'prove here, so this is a warning, not a refusal. ' +
        'Compare like with like: use a number field, compare text with text, or convert explicitly — `size(name)` for its ' +
        'length, `double(name)` for its value (which itself faults on text that is not a number).',
    },
    {
      produce: () =>
        onlyWarning('predicate', 'record.active > 0', { scope: 'flattened', fields: ['active'], fieldTypes: { active: 'boolean' } }),
      params: { operands: 'bool > int', operator: '>', held: 'boolean', reference: 'record.active' },
      message:
        'type mismatch `bool > int` — `record.active` holds a boolean but is used with `>` against a number. CEL has no such ' +
        'operation, so wherever the value is not numeric text (an empty value included) the expression faults, and a flow ' +
        'condition that faults when it is evaluated fails the run: the flow stops at this condition and the work it exists ' +
        'to do is not done (it does not read null). Whether `record.active` holds a boolean there depends on what the run ' +
        'binds, which this check cannot prove here, so this is a warning, not a refusal. ' +
        'Compare a boolean with `true` / `false`, or use a number field.',
    },
  ],
  // [#38959 item 4] A date field ordered against a text counterpart (#32595):
  // the run answers it as a text comparison, so one sentence at every site,
  // graded by the site — the warning a formula field gives, the error a
  // record-triggered flow gives — and a counterpart that is no field read
  // names none.
  'date-text-ordering': [
    {
      produce: () =>
        onlyWarning('predicate', 'record.due > record.name', { scope: 'record', fieldTypes: { due: 'date', name: 'text' } }),
      params: { operands: 'google.protobuf.Timestamp > string', operator: '>', reference: 'record.name' },
      message:
        'date ordered against text `google.protobuf.Timestamp > string` — `>` orders a date field against ' +
        '`record.name`, which holds text. The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as ' +
        'its ISO-8601 instant), so this comparison evaluates as a text comparison and does not fault: it answers ' +
        'which text sorts first, character by character, not which date is later. To compare dates, parse the text ' +
        'first with `date(record.name)`, which reads null where the text is not a date. To compare the texts on ' +
        'purpose, write the date side as `string(…)`.',
    },
    {
      produce: () =>
        onlyError('predicate', 'name <= due', {
          scope: 'flattened', fields: ['due', 'name'], fieldTypes: { due: 'date', name: 'text' }, faultOutcome: 'run-fails',
        }),
      params: { operands: 'string <= google.protobuf.Timestamp', operator: '<=', reference: 'name' },
      message:
        'date ordered against text `string <= google.protobuf.Timestamp` — `<=` orders a date field against ' +
        '`name`, which holds text. The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as ' +
        'its ISO-8601 instant), so this comparison evaluates as a text comparison and does not fault: it answers ' +
        'which text sorts first, character by character, not which date is later. To compare dates, parse the text ' +
        'first with `date(name)`, which reads null where the text is not a date. To compare the texts on ' +
        'purpose, write the date side as `string(…)`.',
    },
    {
      produce: () =>
        onlyWarning('predicate', 'isoDate(today()) < due', { scope: 'flattened', fields: ['due'], fieldTypes: { due: 'date' } }),
      params: { operands: 'string < google.protobuf.Timestamp', operator: '<' },
      message:
        'date ordered against text `string < google.protobuf.Timestamp` — `<` orders a date field against ' +
        'a text value. The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as ' +
        'its ISO-8601 instant), so this comparison evaluates as a text comparison and does not fault: it answers ' +
        'which text sorts first, character by character, not which date is later. To compare dates, parse the text ' +
        'first with `date(…)`, which reads null where the text is not a date. To compare the texts on ' +
        'purpose, write the date side as `string(…)`.',
    },
    // [#38959 item 4, L2 S1] The params are the ordering's own in a mixed
    // source: the Timestamp typing faults first on the concatenation (`+`),
    // yet the operator, operands and counterpart named are the `<`'s.
    {
      produce: () =>
        onlyWarning('predicate', "'Due: ' + record.due == 'x' && record.due < record.name", {
          scope: 'record', fieldTypes: { due: 'date', name: 'text' },
        }),
      params: { operands: 'google.protobuf.Timestamp < string', operator: '<', reference: 'record.name' },
      message:
        'date ordered against text `google.protobuf.Timestamp < string` — `<` orders a date field against ' +
        '`record.name`, which holds text. The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as ' +
        'its ISO-8601 instant), so this comparison evaluates as a text comparison and does not fault: it answers ' +
        'which text sorts first, character by character, not which date is later. To compare dates, parse the text ' +
        'first with `date(record.name)`, which reads null where the text is not a date. To compare the texts on ' +
        'purpose, write the date side as `string(…)`.',
    },
    // [L2 S1] A text field read elsewhere in the source is not the
    // counterpart: `isoDate(today())` is computed text, so no reference.
    {
      produce: () =>
        onlyError('predicate', "record.name == 'a' && record.due > isoDate(today())", {
          scope: 'record', fieldTypes: { due: 'date', name: 'text' }, faultOutcome: 'fail-closed',
        }),
      params: { operands: 'google.protobuf.Timestamp > string', operator: '>' },
      message:
        'date ordered against text `google.protobuf.Timestamp > string` — `>` orders a date field against ' +
        'a text value. The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as ' +
        'its ISO-8601 instant), so this comparison evaluates as a text comparison and does not fault: it answers ' +
        'which text sorts first, character by character, not which date is later. To compare dates, parse the text ' +
        'first with `date(…)`, which reads null where the text is not a date. To compare the texts on ' +
        'purpose, write the date side as `string(…)`.',
    },
  ],
  // [#39099] A flow condition that orders a date against a number: it faults
  // on every row, so an error at every flow condition, under its outcome arm.
  'date-number-ordering-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'close_date > 3', {
          fields: ['close_date'],
          fieldTypes: { close_date: 'date' },
          faultOutcome: 'run-fails',
        }),
      params: { operands: 'google.protobuf.Timestamp > int', operator: '>', reference: 'close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > int` — `>` orders `close_date`, a date field, ' +
        'against a number. ' + DATE_NUMBER_ORDERING_HELD + 'this faults at runtime, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' + DATE_NUMBER_ORDERING_USE,
    },
  ],
  'date-number-ordering-run-may-fail': [
    {
      produce: () =>
        onlyError('predicate', 'close_date > 3', { fields: ['close_date'], fieldTypes: { close_date: 'date' } }),
      params: { operands: 'google.protobuf.Timestamp > int', operator: '>', reference: 'close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > int` — `>` orders `close_date`, a date field, ' +
        'against a number. ' + DATE_NUMBER_ORDERING_HELD +
        'this faults wherever `close_date` holds the date when the condition runs, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' + DATE_NUMBER_ORDERING_USE,
    },
    {
      // The index spelling is named by its member spelling.
      produce: () =>
        onlyError('predicate', "record['close_date'] <= 3", { fields: ['close_date'], fieldTypes: { close_date: 'datetime' } }),
      params: { operands: 'google.protobuf.Timestamp <= int', operator: '<=', reference: 'record.close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp <= int` — `<=` orders `record.close_date`, a date ' +
        'field, against a number. ' + DATE_NUMBER_ORDERING_HELD +
        'this faults wherever `record.close_date` holds the date when the condition runs, and ' +
        'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the work the flow ' +
        'exists to do is not done (it does not read null). ' + DATE_NUMBER_ORDERING_USE,
    },
  ],
  // [#40542] The same ordering at a record-scoped site, under the outcome arm
  // its date arithmetic takes there; a number FIELD is the number too.
  'date-number-ordering': [
    {
      produce: () => onlyError('predicate', 'record.close_date > 3', { scope: 'record', fieldTypes: { close_date: 'date' } }),
      params: { operands: 'google.protobuf.Timestamp > int', operator: '>', reference: 'record.close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > int` — `>` orders `record.close_date`, a date ' +
        'field, against a number. ' + DATE_NUMBER_ORDERING_HELD +
        RECORD_NO_OUTCOME_FAULT + DATE_NUMBER_ORDERING_USE,
    },
    {
      // [#40662 L2 N1] No date field written: the subject is `a date`.
      produce: () =>
        onlyError('predicate', 'today() > record.amount', { scope: 'record', fieldTypes: { amount: 'number' } }),
      params: { operands: 'google.protobuf.Timestamp > double', operator: '>' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > double` — `>` orders a date against a number. ' +
        DATE_NUMBER_ORDERING_HELD +
        RECORD_NO_OUTCOME_FAULT + DATE_NUMBER_ORDERING_USE,
    },
    {
      // [#40542 L1 F1] A sharing rule's condition compiles to a query filter:
      // the number reads as epoch milliseconds, not a fault; the rewrite is a literal.
      produce: () =>
        onlyError('predicate', 'record.close_date > 3', {
          scope: 'record', fieldTypes: { close_date: 'date' }, filterCompiled: true,
        }),
      params: { operands: 'google.protobuf.Timestamp > int', operator: '>', reference: 'record.close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > int` — `>` orders `record.close_date`, a date ' +
        'field, against a number. ' + DATE_NUMBER_ORDERING_HELD +
        'this condition compiles to a query filter, which reads a number compared with a date column as epoch ' +
        'milliseconds: a small number such as `5` is read as 1 January 1970, so `>` matches every row dated after ' +
          'it and `<` every row dated before it. A ' +
        'number field there (`record.due_date < record.amount`) compiles to a comparison of two columns stored as ' +
        'different classes, which the SQL driver refuses when the rule runs. ' +
        'Compare the date with a date written as text, which the filter compares as the stored text is ordered ' +
        '(`record.due_date > \'2026-01-01\'`: later than 1 January 2026); a query filter lowers no function call, ' +
        'so `daysBetween` and `daysFromNow` do not compile here.',
    },
    {
      // [#40705] A call a query filter cannot lower: no filter to describe.
      produce: () =>
        onlyError('predicate', 'timestamp(record.close_at) > record.amount', {
          scope: 'record', fieldTypes: { close_at: 'datetime', amount: 'number' }, filterCompiled: true,
        }),
      params: { operands: 'google.protobuf.Timestamp > double', operator: '>' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > double` — `>` orders a date against a number. ' +
        DATE_NUMBER_ORDERING_HELD +
        'this condition is compiled to a query filter, which cannot lower this one, so the rule cannot be enforced ' +
        'as written. ' +
        'Compare the date with a date written as text, which the filter compares as the stored text is ordered ' +
        '(`record.due_date > \'2026-01-01\'`: later than 1 January 2026); a query filter lowers no function call, ' +
        'so `daysBetween` and `daysFromNow` do not compile here.',
    },
  ],
  'date-number-ordering-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', 'record.close_date > record.amount', {
          scope: 'record', fieldTypes: { close_date: 'date', amount: 'number' }, faultOutcome: 'fail-closed',
        }),
      params: { operands: 'google.protobuf.Timestamp > double', operator: '>', reference: 'record.close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp > double` — `>` orders `record.close_date`, a date ' +
        'field, against a number. ' + DATE_NUMBER_ORDERING_HELD +
        'this faults at runtime, and here an expression that cannot be evaluated fails closed: the write (or the ' +
        'operation a hook guards) is refused, not skipped (it does not read null). ' + DATE_NUMBER_ORDERING_USE,
    },
  ],
  'date-number-ordering-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'record.close_date < 3', {
          scope: 'record', fieldTypes: { close_date: 'datetime' }, faultOutcome: 'fail-open',
        }),
      params: { operands: 'google.protobuf.Timestamp < int', operator: '<', reference: 'record.close_date' },
      message:
        'date ordered against a number `google.protobuf.Timestamp < int` — `<` orders `record.close_date`, a date ' +
        'field, against a number. ' + DATE_NUMBER_ORDERING_HELD +
        'this faults at runtime, and here the rule is advisory, so a rule that cannot be evaluated is skipped, not ' +
        'refused: the write proceeds, the rule is never applied (its advisory never fires), and the only trace is a log ' +
        'line saying it could not be evaluated. ' + DATE_NUMBER_ORDERING_USE,
    },
  ],
  // [#46195] A date, a moment or a length of time beside an operand it has no
  // overload for, under the outcome arm the other date verdicts take.
  'date-operand-mismatch': [
    {
      produce: () => onlyError('predicate', 'now() - record.close_at < now()', { scope: 'record', fieldTypes: { close_at: 'datetime' } }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'record.close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. T' + RECORD_NO_OUTCOME_FAULT.slice(1) +
        dateOperandUse('record.close_at'),
    },
    {
      // A date field's text: `+` joins it, and the message says so.
      produce: () => onlyError('predicate', 'record.close_at + record.close_at > 5', { scope: 'record', fieldTypes: { close_at: 'datetime' } }),
      params: { operands: 'string > int', operator: '>', reference: 'record.close_at' },
      message:
        'date operands that do not fit `string > int` — `>` is handed text and a number, and CEL has no such operation. ' +
        'The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as its ISO-8601 instant), and `+` over ' +
        'such text joins it, so two dates are never added. T' + RECORD_NO_OUTCOME_FAULT.slice(1) +
        dateOperandUse('record.close_at'),
    },
    {
      // A sharing rule's condition compiles to a query filter, which lowers no arithmetic.
      produce: () =>
        onlyError('predicate', 'now() - record.close_at < now()', {
          scope: 'record', fieldTypes: { close_at: 'datetime' }, filterCompiled: true,
        }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'record.close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. This condition is compiled to a query filter, which ' +
        'cannot lower this one, so the rule cannot be enforced as written. ' +
        'Compare the date with a date written as text, which the filter compares as the stored text is ordered ' +
        '(`record.due_date > \'2026-01-01\'`: later than 1 January 2026); a query filter lowers no function call, ' +
        'so `daysBetween` and `daysFromNow` do not compile here.',
    },
  ],
  'date-operand-mismatch-fail-closed': [
    {
      produce: () =>
        onlyError('predicate', 'now() - record.close_at < now()', {
          scope: 'record', fieldTypes: { close_at: 'datetime' }, faultOutcome: 'fail-closed',
        }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'record.close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. This faults at runtime, and here an expression that ' +
        'cannot be evaluated fails closed: the write (or the operation a hook guards) is refused, not skipped (it does ' +
        'not read null). ' +
        dateOperandUse('record.close_at'),
    },
  ],
  'date-operand-mismatch-fail-open': [
    {
      produce: () =>
        onlyError('predicate', 'now() - record.close_at < now()', {
          scope: 'record', fieldTypes: { close_at: 'datetime' }, faultOutcome: 'fail-open',
        }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'record.close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. This faults at runtime, and here the rule is ' +
        'advisory, so a rule that cannot be evaluated is skipped, not refused: the write proceeds, the rule is never ' +
        'applied (its advisory never fires), and the only trace is a log line saying it could not be evaluated. ' +
        dateOperandUse('record.close_at'),
    },
  ],
  'date-operand-mismatch-run-fails': [
    {
      produce: () =>
        onlyError('predicate', 'now() - close_at < now()', {
          fields: ['close_at'], fieldTypes: { close_at: 'datetime' }, faultOutcome: 'run-fails',
        }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. This faults at runtime, and a flow condition that ' +
        'cannot be evaluated fails the run: the flow stops at this condition and the work the flow exists to do is not ' +
        'done (it does not read null). ' +
        dateOperandUse('close_at'),
    },
  ],
  'date-operand-mismatch-run-may-fail': [
    {
      produce: () =>
        onlyError('predicate', 'now() - close_at < now()', {
          fields: ['close_at'], fieldTypes: { close_at: 'datetime' },
        }),
      params: { operands: 'google.protobuf.Duration < google.protobuf.Timestamp', operator: '<', reference: 'close_at' },
      message:
        'date operands that do not fit `google.protobuf.Duration < google.protobuf.Timestamp` — `<` is handed a length ' +
        'of time and a moment in time, and CEL has no such operation. This faults wherever `close_at` holds the date when ' +
        'the condition runs, and a flow condition that cannot be evaluated fails the run: the flow stops at this ' +
        'condition and the work the flow exists to do is not done (it does not read null). ' +
        dateOperandUse('close_at'),
    },
  ],
  'day-offset-number-field': [
    {
      // [#40826] An `(int)` day offset handed a number field: no overload takes the double the run holds.
      produce: () =>
        onlyError('value', 'daysFromNow(record.amount)', {
          scope: 'record', fields: ['amount'], fieldTypes: { amount: 'number' },
        }),
      params: {
        call: 'daysFromNow(record.amount)',
        function: 'daysFromNow',
        reference: 'record.amount',
        fieldType: 'number',
        rewrite: 'daysFromNow(int(record.amount))',
        alternative: 'addDays(today(), record.amount)',
      },
      message:
        '`daysFromNow(record.amount)` — `daysFromNow` takes a whole number of days (an int), and `record.amount` is ' +
        'a `number` field: the run hands a number-valued field over as a double, a whole value included, and no ' +
        'overload of `daysFromNow` takes a double, so the call faults on every row it is evaluated for. Write ' +
        '`daysFromNow(int(record.amount))`, or `addDays(today(), record.amount)`; both drop any fraction of a day.',
    },
  ],
  'day-offset-field': [
    {
      // [#40826] The same call handed a field outside the number-valued class: no rewrite is offered.
      produce: () =>
        onlyError('value', 'daysAgo(record.title)', {
          scope: 'record', fields: ['title'], fieldTypes: { title: 'text' },
        }),
      params: { call: 'daysAgo(record.title)', function: 'daysAgo', reference: 'record.title', fieldType: 'text' },
      message:
        '`daysAgo(record.title)` — `daysAgo` takes a whole number of days (an int), and `record.title` is a `text` ' +
        'field: the run never hands a field over as an int, so no overload of `daysAgo` takes it and the call faults ' +
        'on every row it is evaluated for. Hand it a whole number of days: an int literal (`daysAgo(30)`), or a ' +
        'number read through `int(…)`.',
    },
  ],
  'field-near-miss': [
    {
      produce: () => onlyWarning('predicate', "stauts == 'x'", { fields: ['status'], objectName: 'deal' }),
      params: { name: 'stauts', suggestion: 'status', objectName: 'deal' },
      message:
        '`stauts` is not a field of `deal` — did you mean `status`? (flow conditions reference fields bare, e.g. ' +
        '`status == …`). If `stauts` is a flow variable this is safe to ignore.',
    },
    {
      produce: () => onlyWarning('predicate', "stauts == 'x'", { fields: ['status'] }),
      params: { name: 'stauts', suggestion: 'status' },
      message:
        '`stauts` is not a field of `the trigger object` — did you mean `status`? (flow conditions reference fields ' +
        'bare, e.g. `status == …`). If `stauts` is a flow variable this is safe to ignore.',
    },
  ],
  'traversal-bare-and-traversed': [
    {
      produce: () =>
        onlyError('predicate', "record.account == 'a1' && record.account.name == 'x'", {
          fieldTypes: { account: 'lookup' },
          traversalHydration: true,
        }),
      params: { root: 'record', field: 'account' },
      message:
        '`record.account` is read BOTH through the relationship (`record.account.<related field>`) and as a plain value ' +
        '(`record.account`) in the same expression. Reading through the relationship resolves `record.account` to the ' +
        'related RECORD, so the plain-value comparison would stop matching the stored id — silently. To compare the id, ' +
        'write `record.account.id` for the value comparison, and keep `record.account.<related field>` for the ' +
        'traversal. `record.account.id` is not a null guard: it reads through `account` too, and a rule that reads ' +
        'through an empty `account` rejects the write instead of being skipped. If the plain value tests for empty, ' +
        'take that test out of this expression. To skip the rule while `account` is empty, guard it on `account` being ' +
        'set: make it the `then` of a `conditional` rule whose `when` is `record.account != null`. To refuse an empty ' +
        '`account`, make `account` required (`required: true`).',
    },
  ],
  'traversal-multi-hop': [
    {
      produce: () =>
        onlyError('predicate', "record.account.owner.name == 'x'", {
          fieldTypes: { account: 'lookup' },
          traversalHydration: true,
        }),
      params: { root: 'record', field: 'account' },
      message:
        '`record.account` is read through more than one relationship hop. Predicates resolve ONE hop ' +
        '(`record.account.<related field>`); a second hop is not loaded, so the expression would fault at evaluation ' +
        'time and reject the write. Denormalise the value you need onto `account`\'s object, or read it in a hook instead.',
    },
  ],
  'label-field-no-options': [
    {
      // #28659: the evaluator's own fault sentence, at author time.
      produce: () =>
        onlyError('value', 'label(record.first)', {
          scope: 'record',
          objectName: 'p4',
          fields: ['first', 'kind'],
          optionFields: ['kind'],
        }),
      params: { field: 'first' },
      message:
        'label(record.first): `first` declares no options, so it has no option label. ' +
        "label() reads a select field's option label; read any other field directly (record.first).",
    },
  ],
  // [#36167] A list-valued field compared with a scalar answers a constant.
  'list-equality': [
    {
      produce: () =>
        onlyError('predicate', "record.labels == 'frontend'", {
          scope: 'record',
          fields: ['labels'],
          fieldTypes: { labels: 'multiselect' },
        }),
      params: {
        reference: 'record.labels',
        operator: '==',
        operand: '"frontend"',
        answer: 'false',
        rewrite: '(has(record.labels) && record.labels != null && "frontend" in record.labels)',
      },
      message:
        'list compared with a scalar — `record.labels` holds a list (a multi-value field), and `==` compares the whole ' +
        'list with `"frontend"`, so the expression answers `false` on every row whatever the list holds: the condition ' +
        'never changes. Test membership with `in`: write ' +
        '`(has(record.labels) && record.labels != null && "frontend" in record.labels)`. ' +
        'To test whether the list is set, compare it with `null`.',
    },
    {
      produce: () =>
        onlyError('predicate', "'u1' != previous.owners", {
          scope: 'record',
          fields: ['owners'],
          fieldTypes: { owners: 'user' },
          multiValueFields: ['owners'],
        }),
      params: {
        reference: 'previous.owners',
        operator: '!=',
        operand: '"u1"',
        answer: 'true',
        rewrite: '(!has(previous.owners) || previous.owners == null || !("u1" in previous.owners))',
      },
      message:
        'list compared with a scalar — `previous.owners` holds a list (a multi-value field), and `!=` compares the whole ' +
        'list with `"u1"`, so the expression answers `true` on every row whatever the list holds: the condition ' +
        'never changes. Test membership with `in`: write ' +
        '`(!has(previous.owners) || previous.owners == null || !("u1" in previous.owners))`. ' +
        'To test whether the list is set, compare it with `null`.',
    },
    {
      // A bare field name at a flattened site proven to bind the typed row.
      produce: () =>
        onlyError('predicate', "owners != 'u1'", {
          scope: 'flattened',
          faultOutcome: 'run-fails',
          fields: ['owners'],
          fieldTypes: { owners: 'user' },
          multiValueFields: ['owners'],
        }),
      params: {
        reference: 'owners',
        operator: '!=',
        operand: '"u1"',
        answer: 'true',
        rewrite: '(owners == null || !("u1" in owners))',
      },
      message:
        'list compared with a scalar — `owners` holds a list (a multi-value field), and `!=` compares the whole ' +
        'list with `"u1"`, so the expression answers `true` on every row whatever the list holds: the condition ' +
        'never changes. Test membership with `in`: write `(owners == null || !("u1" in owners))`. ' +
        'To test whether the list is set, compare it with `null`.',
    },
    {
      // A source compiled to a query filter (a sharing rule's condition).
      produce: () =>
        onlyError('predicate', "record.labels == 'frontend'", {
          scope: 'record',
          filterCompiled: true,
          fields: ['labels'],
          fieldTypes: { labels: 'multiselect' },
        }),
      params: {
        reference: 'record.labels',
        operator: '==',
        operand: '"frontend"',
        answer: 'false',
        rewrite: '(record.labels != null && record.labels.contains("frontend"))',
      },
      message:
        'list compared with a scalar — `record.labels` holds a list (a multi-value field), and `==` compares the whole ' +
        'list with `"frontend"`: as CEL it answers `false` on every row, and this condition compiles to a query ' +
        'filter, where `==` against a list column is refused, so it never tests membership. Test membership with ' +
        '`contains`, which compiles to a membership filter: write ' +
        '`(record.labels != null && record.labels.contains("frontend"))`. To test whether the list is set, compare ' +
        'it with `null`.',
    },
  ],
  'empty-expression': [
    {
      produce: () => rootsRefusal('   '),
      params: {},
      message: 'expression is empty',
    },
  ],
  'cel-parse-failed': [
    {
      produce: () => rootsRefusal('a =='),
      params: { detail: celDetail('a ==') },
      message: celDetail('a =='),
    },
    {
      produce: () => rootsRefusal(OVERSIZED_LIST),
      params: { detail: celDetail(OVERSIZED_LIST) },
      message: celDetail(OVERSIZED_LIST),
    },
  ],
};

describe('expression refusal codes — one pin per code (code, params, unchanged message)', () => {
  for (const code of EXPRESSION_REFUSAL_CODES) {
    it(code, () => {
      const cases = PINS[code] as readonly Pin<typeof code>[];
      for (const pin of cases) {
        const said = pin.produce();
        expect(said.code).toBe(code);
        expect(said.params).toEqual(pin.params);
        expect(said.message).toBe(pin.message);
      }
    });
  }
});

/**
 * Inputs chosen to walk every arm of both producers, and a good many inputs
 * that are refused by none — the sweep asserts about whatever it provokes, so
 * a clean input costs nothing and a new arm reached by an old input is judged.
 */
const SWEEP_SOURCES: readonly string[] = [
  '',
  '   ',
  'record.rating >= 4',
  'record.rating >=',
  "1 + 'a'",
  'record.?a > 1',
  'a ==',
  OVERSIZED_LIST,
  "record.name.upper() == 'X'",
  "record.tags[0].upper() == 'X'",
  "upperr(record.name) == 'X'",
  'frobnicate(record.x)',
  "upper(1, 2) == 'X'",
  "record.name.contains() == true",
  "{status} == 'x'",
  'Hi {name}',
  'Hi {{ record.name }}',
  'Hi {{ record.name ',
  'Hi {{ }}',
  'record.amout > 1',
  'record.amount > 1',
  'amount * 2',
  "stauts == 'x'",
  "status == 'x'",
  "pge.selectedProjectId != ''",
  "page.selectedProjectId != ''",
  "'org_admni' in current_user.positions",
  "current_user.positions.contains('zzz')",
  'record.close_date + 1',
  'close_date + 1 > 3',
  // [#39099] A date field ordered against a number in a flow condition.
  'close_date > 3',
  // [#40542] The same at a record-scoped site.
  'record.close_date > 3',
  'record.close_date - record.close_date',
  'today() - record.close_date',
  'close_date - close_date > duration("1h")',
  // [#46195] A length of time ordered against a moment, at both scopes.
  'now() - record.close_date < now()',
  'now() - close_date < now()',
  // [#32595] A date field's text handed to a call that refuses text.
  'isoDate(record.close_date)',
  // [#34363] The string overload over a date-only field: the optional `shift` clause.
  "timestamp(record.close_date) + duration('24h')",
  'isoDate(close_date) == "2026-01-01"',
  'record.name > 5',
  // [#38959 item 4] A date field ordered against a text field: `date-text-ordering`.
  'record.close_date < record.name',
  'record.active + 1 > 5',
  "record.account == 'a1' && record.account.name == 'x'",
  "record.account.owner.name == 'x'",
  "type == 'grid' && status == 'q'",
  'has(status) && other == 1',
  'daysBetween(record.a, record.b) > 3',
  "label(record.name) + label(record.status)",
  // [#36167] A list-valued field compared with a scalar.
  "record.tags == 'frontend'",
  // [#40826] An `(int)` day offset handed a number field.
  'daysFromNow(record.amount)',
  'daysAgo(record.close_date)',
];

const SWEEP_INPUTS: readonly ExprInput[] = [
  ...SWEEP_SOURCES,
  ...SWEEP_SOURCES.map((source) => ({ dialect: 'cel', source })),
  ...SWEEP_SOURCES.map((source) => ({ dialect: 'template', source })),
  { dialect: 'js', source: 'x' },
  { source: 42 } as unknown as ExprInput,
  { source: ['a'] } as unknown as ExprInput,
  { source: { a: 1 } } as unknown as ExprInput,
  { source: true } as unknown as ExprInput,
  { dialect: 'cel' },
  null,
  undefined,
];

const SWEEP_SCHEMAS: readonly (ExprSchemaHint | undefined)[] = [
  undefined,
  { scope: 'record' },
  { scope: 'record', roots: ['page'] },
  {
    scope: 'record',
    objectName: 'deal',
    fields: ['amount', 'close_date', 'name', 'active', 'account', 'status'],
    fieldTypes: { close_date: 'date', name: 'text', active: 'boolean', account: 'lookup', tags: 'multiselect' },
    roleCatalog: ['org_admin', 'sales'],
    optionFields: ['status'],
  },
  { fields: ['status', 'close_date'], objectName: 'deal', fieldTypes: { close_date: 'date' } },
  // [#30016] The same flow condition where the run is proven to hold the
  // field: the date verdicts' `-run-fails` codes (the line above reaches
  // `-run-may-fail`).
  { fields: ['status', 'close_date'], objectName: 'deal', fieldTypes: { close_date: 'date' }, faultOutcome: 'run-fails' },
  // [#29926] The deal schema once per declared fault outcome, so the sweep
  // reaches each `type-mismatch-*` code and holds its params to its message.
  ...(['fail-closed', 'run-fails', 'fail-open'] as const).map((faultOutcome): ExprSchemaHint => ({
    scope: 'record',
    objectName: 'deal',
    fields: ['amount', 'name', 'active'],
    fieldTypes: { name: 'text', active: 'boolean' },
    faultOutcome,
  })),
  // [#30250] A fail-closed site with a date field reaches the date verdicts'
  // `-fail-closed` codes; a time-relative sweep's `run-fails` condition
  // reaches `type-mismatch-sweep-run-fails`.
  {
    scope: 'record',
    objectName: 'deal',
    fields: ['close_date'],
    fieldTypes: { close_date: 'date' },
    faultOutcome: 'fail-closed',
  },
  // [#30494] The same date schema on an advisory rule reaches the date
  // verdicts' `-fail-open` codes.
  {
    scope: 'record',
    objectName: 'deal',
    fields: ['close_date'],
    fieldTypes: { close_date: 'date' },
    faultOutcome: 'fail-open',
  },
  {
    scope: 'flattened',
    objectName: 'deal',
    fields: ['amount', 'name', 'active'],
    fieldTypes: { name: 'text', active: 'boolean' },
    faultOutcome: 'run-fails',
    timeRelativeSweep: true,
  },
  // [#29959] A flattened (flow) condition with no declared outcome reaches
  // `type-mismatch-run-may-fail`, bare and through `record.`.
  { scope: 'flattened', objectName: 'deal', fields: ['amount', 'name', 'active'], fieldTypes: { name: 'text', active: 'boolean' } },
  // [#40826] A number field typed, so a day offset handed it is refused.
  { scope: 'record', objectName: 'deal', fields: ['amount'], fieldTypes: { amount: 'number' } },
  // [#34660] A flow value envelope with a date field reaches the date-text
  // verdicts' `-value-run-may-fail` codes.
  { fieldTypes: { close_date: 'date' }, flowValueEnvelope: true },
  { fields: ['status'] },
  { fieldTypes: { account: 'lookup' }, traversalHydration: true },
];

const VALIDATE_CODES: ReadonlySet<string> = new Set(
  EXPRESSION_REFUSAL_CODES.filter((c) => c !== 'empty-expression' && c !== 'cel-parse-failed'),
);
const ROOTS_CODES: ReadonlySet<CelRootsRefusalCode> = new Set<CelRootsRefusalCode>(['empty-expression', 'cel-parse-failed']);

/**
 * The LOCATOR params (`expression-refusal.ts`): a structured reading of the
 * fault `detail` renders, not text the message interpolates. Judged by
 * {@link expectLocatorsRead} instead of by containment.
 */
const LOCATOR_PARAMS: ReadonlySet<string> = new Set(['celCode', 'pos']);

/** Every string a param carries, flattened — lists element by element, numbers as text. */
function paramStrings(params: unknown): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (LOCATOR_PARAMS.has(key)) continue;
    if (Array.isArray(value)) {
      for (const item of value) out.push(...(item && typeof item === 'object' ? paramStrings(item) : [String(item)]));
    }
    else out.push(String(value));
  }
  return out;
}

/**
 * A locator param, where present, is a reading of the engine's fault: only
 * `invalid-cel` and `cel-optional-read` carry them, the code is a cel-js snake_case token, and the
 * range lies inside the source it was read against.
 */
function expectLocatorsRead(said: { code: string; params: unknown; source: string }): void {
  const params = said.params as Record<string, unknown>;
  const present = Object.keys(params).filter((k) => LOCATOR_PARAMS.has(k));
  if (present.length === 0) return;
  expect(['invalid-cel', 'cel-optional-read']).toContain(said.code);
  if ('celCode' in params) expect(params.celCode).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
  if ('pos' in params) {
    const { start, end } = params.pos as { start: number; end: number };
    expect(Number.isInteger(start) && Number.isInteger(end)).toBe(true);
    expect(0 <= start && start <= end && end <= said.source.length, `${JSON.stringify(params.pos)} in ${JSON.stringify(said.source)}`).toBe(true);
  }
}

/**
 * A refusal's identity in the sweep: the whole refusal, which is its `code`,
 * `params`, `message` and `source` (`refusal()` in `validate.ts` builds exactly
 * those four). `inspect` and not `JSON.stringify`, because JSON writes an
 * `undefined` param as absent and `NaN` as `null`, and two refusals that differ
 * only there must still be judged apart.
 */
function refusalKey(said: ExprValidationError): string {
  return inspect(said, { depth: Infinity, breakLength: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity });
}

/**
 * The validateExpression sweep's budget. The case is synchronous: one
 * validateExpression call per role x input x schema, most of the
 * time in building a typed CEL environment for each call. Its work is the
 * sweep's breadth, which is the claim, so the breadth stays; only re-judging
 * duplicate refusals was cut (see the case). Readings of the case, in ms:
 *
 *   - CI, `main` push run 42192379976, job `Test Core (4/8)` (127808107135), a
 *     contended shard: 5034, `Test timed out in 5000ms.` A synchronous body
 *     runs to its end before vitest judges it, so 5034 is the whole run.
 *     The six other `Test Core` jobs sampled from the same three days: 429
 *     to 3065.
 *   - Local, 4 vCPU, this file alone: 757 to 830 before the cut, 534 to 645
 *     after it. Pinned to one CPU shared with two busy loops: 2542 to 3063
 *     before, 1961 to 2137 after.
 *   - Local, 4 vCPU, this file alone, when the flow value-envelope schema
 *     joined (15 schemas to 16): 192 to 225 with it, 186 to 267 for the 15
 *     in the same session. That schema stands down on every source but a
 *     date field's value, so the 16th adds nothing measurable and the budget
 *     stands.
 *
 * The rule follows `packages/cli/test/hook-timeout-override-refusal.test.ts`:
 * 3x the slowest reading, rounded up to the next second. 3 x 5034 = 15102, so
 * the budget is 16000. If the sweep's inputs or schemas grow, re-measure and
 * re-size.
 */
const VALIDATE_SWEEP_BUDGET_MS = 16_000;

describe('expression refusal codes — the closed set', () => {
  it('has a pin for every code, and no pin for a code outside the set', () => {
    expect(Object.keys(PINS).sort()).toEqual([...EXPRESSION_REFUSAL_CODES].sort());
    expect(new Set(EXPRESSION_REFUSAL_CODES).size).toBe(EXPRESSION_REFUSAL_CODES.length);
    for (const code of EXPRESSION_REFUSAL_CODES) expect(code).toMatch(/^[a-z]+(?:-[a-z]+)+$/);
  });

  it('is published from the package entry, frozen', () => {
    expect(formula.EXPRESSION_REFUSAL_CODES).toBe(EXPRESSION_REFUSAL_CODES);
    expect(Object.isFrozen(EXPRESSION_REFUSAL_CODES)).toBe(true);
  });

  it('every refusal validateExpression reports on the sweep carries a code from its set, with params the message interpolates', () => {
    const provoked = new Set<string>();
    const judged = new Set<string>();
    let refusals = 0;
    for (const role of ['predicate', 'value', 'template'] as const) {
      for (const input of SWEEP_INPUTS) {
        for (const schema of SWEEP_SCHEMAS) {
          const r = validateExpression(role, input, schema);
          for (const said of [...r.errors, ...r.warnings]) {
            refusals++;
            // At 98f640d581 the sweep's 3,865 refusals are 199 distinct
            // ones, and every assertion below reads only the refusal itself
            // — so one that equals a refusal already judged gets that verdict
            // again, and is judged once.
            const key = refusalKey(said);
            if (judged.has(key)) continue;
            judged.add(key);
            expect(VALIDATE_CODES.has(said.code), `${said.code} from ${JSON.stringify(input)}`).toBe(true);
            expect(typeof said.params).toBe('object');
            expect(said.params).not.toBeNull();
            for (const part of paramStrings(said.params)) expect(said.message).toContain(part);
            expectLocatorsRead(said);
            provoked.add(said.code);
          }
        }
      }
    }
    // Positive control: the sweep is not vacuous — it reaches every code this
    // producer owns, so a code whose arm stopped being reachable shows up too.
    expect(refusals).toBeGreaterThan(100);
    expect([...provoked].sort()).toEqual([...VALIDATE_CODES].sort());
  }, VALIDATE_SWEEP_BUDGET_MS);

  it('every refusal collectCelRootIdentifiers reports on the sweep carries a code from its set', () => {
    const provoked = new Set<string>();
    for (const source of SWEEP_SOURCES) {
      const r = collectCelRootIdentifiers(source);
      if (r.ok) continue;
      expect(ROOTS_CODES.has(r.code)).toBe(true);
      for (const part of paramStrings(r.params)) expect(r.error).toContain(part);
      provoked.add(r.code);
    }
    expect([...provoked].sort()).toEqual([...ROOTS_CODES].sort());
  });

  it('a refusal without a code does not type-check, on either producer', () => {
    // @ts-expect-error — `code` and `params` are required on every validateExpression refusal.
    const noCode: ExprValidationError = { source: 'x', message: 'y' };
    // @ts-expect-error — `code` and `params` are required on collectCelRootIdentifiers' failure arm.
    const noRootsCode: CelRootIdentifiersResult = { ok: false, error: 'y' };
    // @ts-expect-error — a code's params are its own: `invalid-cel` carries no `ref`.
    const wrongParams: ExprValidationError = { source: 'x', message: 'y', code: 'invalid-cel', params: { ref: 'r' } };
    expect([noCode, noRootsCode, wrongParams]).toHaveLength(3);
  });
});
