// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which designer catalogue rows say an expression refusal in the reader's
 * language (objectstack#45136).
 *
 * `@objectstack/formula` words every refusal in English, for the author to act
 * on, and states the same thing beside it as a `code` with typed `params`
 * (`expression-refusal.ts`). This module keys rows to the code and fills them
 * from the params. ⛔ It never reads the sentence.
 *
 * The `engine.celRefusal.*` family has zh rows only: the English is the
 * engine's own, so an `en` row would be a second copy of it. A console with no
 * row, and a code this table does not name, show the engine's sentence as
 * served.
 *
 * Every Studio surface that shows a refusal while the author types reads this
 * one table: the CEL editor (`CelPredicateField`), the live draft check
 * (`clientValidation`, worded by `translateSchemaIssue`) and the flow
 * inspectors (`expression-validate`).
 *
 * ⛔ No import here: `celAuthoring.ts` loads nothing at module load, and reads
 * this module statically.
 */

/** One catalogue row and the values its `{token}` holes take. */
export interface CelRefusalRow {
  key: string;
  vars: Readonly<Record<string, string>>;
}

/** The slice of an engine refusal read here. */
export interface CelRefusalLike {
  code?: string;
  params?: object;
}

/** The rows of one refusal, in reading order, or `undefined` for one whose params this console has no words for. */
type RowsOf = (params: Readonly<Record<string, string>>, raw: Readonly<Record<string, unknown>>) => CelRefusalRow[] | undefined;

/** The did-you-mean clause, present exactly when the engine suggests a name. */
const suggestionRow = (p: Readonly<Record<string, string>>): CelRefusalRow[] =>
  p.suggestion ? [{ key: 'engine.celRefusal.didYouMean', vars: { suggestion: p.suggestion } }] : [];

/**
 * One optional read of a `cel-optional-read` refusal: its spellings, each present when the engine
 * prescribes it, or the one of the last two that says why none works.
 */
type OptionalRead = Partial<
  Record<'reference' | 'plain' | 'guarded' | 'defaulted' | 'nullTest' | 'unresolvedReference' | 'filterComparison', string>
>;

const ROWS: Readonly<Record<string, RowsOf>> = {
  'unknown-field': (p) => {
    // A read attachment's leaf also names the leaves its block declares; no
    // Studio surface asks for that verdict, so it has no row.
    if (!p.field || p.block) return undefined;
    const lead: CelRefusalRow = p.objectName
      ? { key: 'engine.celRefusal.unknownFieldOnObject', vars: { field: p.field, objectName: p.objectName } }
      : { key: 'engine.celRefusal.unknownField', vars: { field: p.field } };
    return [lead, ...suggestionRow(p)];
  },
  'field-near-miss': (p) => {
    if (!p.name || !p.suggestion) return undefined;
    const lead: CelRefusalRow = p.objectName
      ? { key: 'engine.celRefusal.unknownFieldOnObject', vars: { field: p.name, objectName: p.objectName } }
      : { key: 'engine.celRefusal.unknownField', vars: { field: p.name } };
    return [lead, ...suggestionRow(p), { key: 'engine.celRefusal.flowVariable', vars: { name: p.name } }];
  },
  'bare-reference': (p) => (p.name ? [{ key: 'engine.celRefusal.bareReference', vars: { name: p.name } }] : undefined),
  'cel-unknown-function': (p) =>
    p.name
      ? [
          { key: 'engine.celRefusal.unknownFunction', vars: { name: p.name } },
          ...(p.suggestion ? suggestionRow(p) : [{ key: 'engine.celRefusal.unknownFunctionRemedy', vars: {} }]),
        ]
      : undefined,
  'cel-method-call': (p) => {
    if (!p.name) return undefined;
    return p.receiver
      ? [{ key: 'engine.celRefusal.methodCallOn', vars: { name: p.name, receiver: p.receiver } }]
      : [{ key: 'engine.celRefusal.methodCall', vars: { name: p.name } }];
  },
  // The engine guesses at the brace: any refused source that holds one gets this
  // code, a brace inside quoted text too. So its own fault stays in the sentence.
  'cel-template-brace': (p) =>
    p.ref && p.detail?.trim()
      ? [{ key: 'engine.celRefusal.templateBrace', vars: { ref: p.ref, detail: p.detail } }]
      : undefined,
  'list-equality': (p) =>
    p.reference && p.operator && p.answer && p.rewrite
      ? [
          {
            key: 'engine.celRefusal.listEquality',
            vars: { reference: p.reference, operator: p.operator, answer: p.answer, rewrite: p.rewrite },
          },
        ]
      : undefined,
  // A read that carries neither a spelling nor a reason (an engine older than
  // the reasons) has no row: the engine's sentence says why.
  'cel-optional-read': ({ operator }, { reads }) => {
    if (!operator || !Array.isArray(reads) || reads.length === 0) return undefined;
    const rows: CelRefusalRow[] = [];
    for (const { reference, plain, guarded, defaulted, nullTest, unresolvedReference, filterComparison } of reads as OptionalRead[]) {
      if (!reference || !(nullTest || guarded || defaulted || unresolvedReference || filterComparison)) return undefined;
      rows.push({ key: 'engine.celRefusal.optionalRead', vars: { reference, operator } });
      if (nullTest) rows.push({ key: 'engine.celRefusal.optionalReadNullTest', vars: { nullTest } });
      if (guarded && plain) rows.push({ key: 'engine.celRefusal.optionalReadGuarded', vars: { guarded, reference, plain } });
      if (defaulted) rows.push({ key: 'engine.celRefusal.optionalReadDefault', vars: { defaulted } });
      if (unresolvedReference) rows.push({ key: 'engine.celRefusal.optionalReadUnresolved', vars: { unresolvedReference } });
      if (filterComparison) rows.push({ key: 'engine.celRefusal.optionalReadFilter', vars: { filterComparison } });
    }
    return rows;
  },
  // The engine's own fault follows as written: it names what the parser or the
  // type check met, and this repo owns no wording for it.
  'invalid-cel': (p) => (p.detail?.trim() ? [{ key: 'engine.celRefusal.invalidCel', vars: { detail: p.detail } }] : undefined),
};

/** The rows that say `refusal`, or `undefined` when only its own sentence does. */
export function celRefusalRows(refusal: CelRefusalLike): CelRefusalRow[] | undefined {
  const { code, params } = refusal;
  if (code === undefined || !Object.prototype.hasOwnProperty.call(ROWS, code)) return undefined;
  const text: Record<string, string> = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string') text[name] = value;
  }
  return ROWS[code](text, (params ?? {}) as Readonly<Record<string, unknown>>);
}

/**
 * The refusal's words from `lookup` (the row in the reader's language, or
 * `undefined` where that language has none), or `undefined` when a row is
 * missing: the caller then shows the engine's sentence, never half of each.
 */
export function celRefusalText(
  rows: readonly CelRefusalRow[] | undefined,
  lookup: (key: string) => string | undefined,
): string | undefined {
  if (!rows || rows.length === 0) return undefined;
  const parts: string[] = [];
  for (const { key, vars } of rows) {
    const row = lookup(key);
    if (row === undefined) return undefined;
    parts.push(row.replace(/\{(\w+)\}/g, (hole, name: string) => (name in vars ? vars[name] : hole)));
  }
  // A full-width stop carries its own space; any other ending needs one.
  return parts.reduce((said, part) => (/[。？！]$/.test(said) ? said + part : `${said} ${part}`));
}
