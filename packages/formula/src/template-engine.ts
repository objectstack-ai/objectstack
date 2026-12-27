/**
 * Template dialect engine — strict Mustache subset with a formatter whitelist.
 *
 * Holes are `{{ path }}` or `{{ path | formatter[:'arg'] }}` (ADR-0032 §3).
 * Holes are restricted to a **field/variable path** plus a **whitelisted
 * formatter** — never arbitrary CEL logic — so the grammar stays small (low
 * author/agent error surface), GUI-pickable (path + formatter dropdown), and
 * display strings stay declarative. Real logic belongs in `Predicate`/`Expr`
 * (CEL) fields, where it is validated and visible.
 *
 * The variable scope is the same as CEL (`record`, `previous`, `input`,
 * `os.user/org/env`, plus `extra`), so authors move fluidly between a CEL
 * formula and a template body without re-learning a namespace.
 *
 * Value→string semantics are explicit and defined per formatter (numbers,
 * dates, money, percent, null), instead of implicit coercion.
 */

import type { Expression } from '@objectstack/spec';

import { buildScope, labelEachOption } from './stdlib';
import type { DialectEngine, EvalContext, EvalResult } from './types';

/**
 * A hole: capture the full inner content (no `}` allowed inside). Uses a single
 * greedy `[^}]*` (not `\s*…\s*` around a lazy group) so the pattern is linear —
 * `\s` is a subset of `[^}]`, and wrapping a lazy group in `\s*` creates an
 * ambiguous (polynomial-ReDoS) matcher. Surrounding whitespace is stripped in
 * `parseHole` instead.
 */
const HOLE_RE = /\{\{([^}]*)\}\}/g;

// ───────────────────────── formatter whitelist (ADR-0032 §3) ──────────────

type Formatter = (
  value: unknown,
  arg: string | undefined,
  locale: string,
  timeZone?: string,
  currency?: string,
  optionLabels?: OptionLabelTable,
  unitNames?: UnitNameReader,
) => string;

/**
 * The option labels a mail render hands the `option` formatter: for each
 * `object.field` a template's `option` holes name, the label of each of the
 * field's options keyed by its stored value, in the locale the face is
 * rendered in (`{ 'opportunity.stage': { needs_analysis: 'Needs Analysis' } }`).
 * The caller that renders the mail builds it; this package never reads
 * metadata or translations.
 */
export type OptionLabelTable = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * What a declared refusal's render hands the `unit` formatter: the name of a
 * unit code in the reader's language, or `undefined` for a code that has none
 * to show. The caller that renders the refusal answers it (`@objectstack/runtime`);
 * this package holds no unit names.
 */
export type UnitNameReader = (code: string) => string | undefined;

/** One stored option value as its label from `labels`, or as stored when the labels hold no such value. */
function optionLabelOf(value: unknown, labels: Readonly<Record<string, string>> | undefined): string {
  const stored = baseString(value);
  return labels !== undefined && Object.prototype.hasOwnProperty.call(labels, stored) ? labels[stored] : stored;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}

function asDate(v: unknown): Date | undefined {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return undefined;
}

/** A calendar day with no time part (`YYYY-MM-DD`), which `new Date` reads as that day's UTC midnight. */
function isDateOnlyString(v: unknown): boolean {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

const FORMATTERS: Record<string, Formatter> = {
  upper: (v) => baseString(v).toUpperCase(),
  lower: (v) => baseString(v).toLowerCase(),
  trim: (v) => baseString(v).trim(),
  // number | number:2  → grouped, optional fixed decimals
  number: (v, arg, locale) => {
    const n = asNumber(v);
    if (n === undefined) return baseString(v);
    const digits = arg !== undefined ? Number(arg) : undefined;
    return new Intl.NumberFormat(locale, digits !== undefined && !Number.isNaN(digits)
      ? { minimumFractionDigits: digits, maximumFractionDigits: digits } : {}).format(n);
  },
  // currency | currency:EUR  → no argument formats in the tenant default
  // currency (`localization.currency`, handed in by the caller); an argument
  // is a literal ISO 4217 code. An argument that is not one (a path such as
  // `currency_code`, a lowercase or empty code) is refused when the template
  // is compiled or published (`judgeHoleFormatter`), and refused here too: it
  // throws rather than format the amount in a currency nobody wrote. The mail
  // dialect's `currency:@path` form is resolved by the mail renderer, which
  // hands this formatter the code it read; this formatter never reads a path.
  // With no argument and no tenant default it throws as well, whatever the
  // value: there is no currency to format in, and none is guessed.
  currency: (v, arg, locale, _timeZone, currency) => {
    if (arg !== undefined && !isCurrencyCode(arg)) {
      throw new RangeError(currencyArgumentRefusal(`currency:${arg}`, arg));
    }
    const refusal = arg === undefined ? currencyDefaultRefusal('`currency`', currency) : null;
    if (refusal) throw new RangeError(refusal);
    const n = asNumber(v);
    if (n === undefined) return baseString(v);
    const code = (arg ?? currency!).trim();
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(n);
  },
  // percent | percent:1  → 0.42 → "42%" (value is a 0..1 ratio)
  percent: (v, arg, locale) => {
    const n = asNumber(v);
    if (n === undefined) return baseString(v);
    const digits = arg !== undefined ? Number(arg) : 0;
    return new Intl.NumberFormat(locale, {
      style: 'percent',
      minimumFractionDigits: Number.isNaN(digits) ? 0 : digits,
      maximumFractionDigits: Number.isNaN(digits) ? 0 : digits,
    }).format(n);
  },
  // date | date:long | date:iso  → date-only. Intentionally tz-naive
  // (ADR-0053): a `Field.date` is a calendar day with no zone, so rendering
  // never applies a reference timezone — that would shift the day. A
  // date-only string (`2026-12-31`) parses as that day's UTC midnight, so it
  // is formatted in UTC: formatting it in the host's zone would print the day
  // before on any server west of UTC. Other inputs (an instant handed to
  // `date`) keep rendering their host-local day.
  date: (v, arg, locale) => {
    const d = asDate(v);
    if (!d) return baseString(v);
    if (arg === 'iso') return d.toISOString().slice(0, 10);
    const style = arg === 'long' ? 'long' : arg === 'medium' ? 'medium' : 'short';
    return new Intl.DateTimeFormat(locale, {
      dateStyle: style as 'short' | 'medium' | 'long',
      ...(isDateOnlyString(v) ? { timeZone: 'UTC' } : {}),
    }).format(d);
  },
  // datetime | datetime:long | datetime:iso. A `datetime` is a UTC instant;
  // when a reference `timeZone` is supplied (ADR-0053 Phase 2) the wall-clock
  // styles render in that zone. `iso` stays UTC (machine-readable, unambiguous).
  datetime: (v, arg, locale, timeZone) => {
    const d = asDate(v);
    if (!d) return baseString(v);
    if (arg === 'iso') return d.toISOString();
    const style = arg === 'long' ? 'long' : arg === 'medium' ? 'medium' : 'short';
    return new Intl.DateTimeFormat(locale, {
      dateStyle: style as 'short' | 'medium' | 'long',
      timeStyle: style as 'short' | 'medium' | 'long',
      ...(timeZone ? { timeZone } : {}),
    }).format(d);
  },
  // truncate:80  → cut with an ellipsis
  truncate: (v, arg) => {
    const s = baseString(v);
    const len = arg !== undefined ? Number(arg) : 80;
    if (Number.isNaN(len) || s.length <= len) return s;
    return s.slice(0, Math.max(0, len - 1)) + '…';
  },
  // default:'N/A'  → fallback when the value is null/undefined/empty
  default: (v, arg) => {
    const s = baseString(v);
    return s === '' ? (arg ?? '') : s;
  },
  json: (v) => {
    try { return JSON.stringify(v); } catch { return String(v); }
  },
  // option:opportunity.stage  → a mail template only (`OPTION_ARGUMENT_RULE`):
  // the stored value of a select field as its option's label, read from the
  // table the mail renderer hands in for that `object.field`, in the locale
  // the face renders in. A value the table does not hold prints as stored
  // (an option the field no longer declares, say). With no table for the
  // field it throws, whatever the value (`optionTableRefusal`): the hole
  // promises a label, so the stored value is never printed in its place, as
  // `currency` never picks a currency. A multi-select value labels each
  // element, in stored order, joined with `, ` — `labelEachOption`, the rule
  // `label(record.<field>)` prints a multi-select by too.
  option: (v, arg, _locale, _timeZone, _currency, optionLabels) => {
    const objectField = arg ?? '';
    const refusal = optionTableRefusal(`option:${objectField}`, objectField, optionLabels);
    if (refusal) throw new RangeError(refusal);
    const labels = optionLabels![objectField];
    if (Array.isArray(v)) return labelEachOption(v, (item) => optionLabelOf(item, labels));
    return optionLabelOf(v, labels);
  },
  // unit  → a declared refusal's sentence only (`UNIT_FORMATTER_RULE`): a unit
  // code as the unit's name in the reader's language, read from the names the
  // refusal's renderer hands in. A list names each code, in its order, joined
  // with `, ` as `option` joins one. A code with no name prints as it is.
  unit: (v, _arg, _locale, _timeZone, _currency, _optionLabels, unitNames) => {
    const nameOf = (code: unknown): string => {
      const text = baseString(code);
      return (text === '' ? undefined : unitNames?.(text)) || text;
    };
    return Array.isArray(v) ? labelEachOption(v, nameOf) : nameOf(v);
  },
};

/**
 * The formatters only a mail template's holes name. A mail render holds what
 * they read and an in-app slot does not: `option` prints an option's label in
 * the recipient's language from a table the mail renderer builds per send.
 */
const MAIL_ONLY_FORMATTERS: readonly string[] = ['option'];

/**
 * The formatters only a declared refusal's holes name (a hook's or an action's
 * `refusals`). Its renderer holds the reader's language and reads the
 * organization's own units; no other template's renderer does.
 */
const REFUSAL_ONLY_FORMATTERS: readonly string[] = ['unit'];

/**
 * Public list of the template formatters an in-app template slot names (for
 * introspection/docs). A mail template names these and
 * {@link MAIL_TEMPLATE_FORMATTERS}' mail-only ones; a declared refusal names
 * these and `unit`.
 */
export const TEMPLATE_FORMATTERS: string[] = Object.keys(FORMATTERS)
  .filter((name) => !MAIL_ONLY_FORMATTERS.includes(name) && !REFUSAL_ONLY_FORMATTERS.includes(name));

/** Public list of the template formatters a mail template's holes name: {@link TEMPLATE_FORMATTERS}, then `option`. */
export const MAIL_TEMPLATE_FORMATTERS: string[] = [...TEMPLATE_FORMATTERS, ...MAIL_ONLY_FORMATTERS];

/** The formatters a declared refusal's holes name: {@link TEMPLATE_FORMATTERS}, then `unit`. */
const REFUSAL_FORMATTERS: string[] = [...TEMPLATE_FORMATTERS, ...REFUSAL_ONLY_FORMATTERS];

// ───────────────────────── hole grammar both dialects share ───────────────
//
// The rules about a hole's formatter part, judged by this one function for
// both template dialects: this engine's (in-app slots, ADR-0032 §3) and the
// mail renderer's (`mail-hole-grammar.ts`, read by `@objectstack/plugin-email`
// and by `@objectstack/lint`'s email template rule). Each dialect parses its
// own path; what follows the first `|` is split into a name and an argument
// by `splitHoleFormatter` and judged here, once, so the two dialects accept
// exactly the same formatter parts.
//
// - A formatter is a name of one word, optionally followed by `:` and its
//   argument. The mail renderer used to print any other text after the `|`
//   (`{{ due | date-long }}`, `{{ x | two words }}`) to the reader as
//   written, while this engine refused it.
// - One formatter per hole. A second `|` used to be read as part of the first
//   formatter's argument, so `{{ x | default:0 | number:2 }}` rendered the
//   text `0 | number:2` — formatter syntax printed to the reader — and
//   `{{ x | upper | lower }}` was left on the page as written.
// - The `currency` argument is a literal ISO 4217 code in capitals. A bare
//   path (`currency:currency_code`) is not read: `Intl` refused it and the
//   formatter used to substitute USD, so the amount printed in a currency
//   nobody wrote.
// - A mail template may instead read the code from the send's data, marked
//   with `@` (`currency:@currency_code`, `CURRENCY_ARGUMENT_RULE`). The mark
//   keeps the two forms apart for every input: a literal code never starts
//   with `@`, and no path does. The in-app dialect refuses the marked form by
//   name: its doors judge the roots of a hole's path against the slot's
//   closed scope and do not read an argument, so a path there would reach
//   the page unjudged.
// - `option` is a mail template's formatter only (`OPTION_ARGUMENT_RULE`):
//   it prints a select value as its option's label in the recipient's
//   language, from a table the mail renderer builds per send, and an in-app
//   slot has no such table. The in-app dialect refuses it as a formatter it
//   does not know (`known-formatter`). Its argument is the bare
//   `object.field` the value belongs to (`option:opportunity.stage`); any
//   other argument names no option list and is refused (`option-field-shape`).
//   Whether the object and field exist is judged against the app's objects
//   by the mail grammar's caller (`judgeMailHoleGrammar`'s `objects`).
// - `unit` is a declared refusal's formatter only (`UNIT_FORMATTER_RULE`): it
//   prints a unit code as the unit's name. The other dialects refuse it as a
//   formatter they do not know (`known-formatter`). It takes no argument, and
//   one is refused (`unit-no-argument`) rather than dropped.

/** The rule a refused hole breaks. */
export type TemplateHoleGrammarRule =
  | 'one-formatter'
  | 'formatter-shape'
  | 'known-formatter'
  | 'currency-code-literal'
  | 'currency-code-path-mail-only'
  | 'currency-code-path-undeclared'
  | 'option-field-shape'
  | 'option-object-unknown'
  | 'option-object-outside-closure'
  | 'option-field-unknown'
  | 'option-field-no-options'
  | 'unit-no-argument';

/**
 * The `currency` argument rule, in the one sentence the mail renderer, the
 * `email-template-hole-grammar` authoring rule and the spec's
 * `email_template` face descriptions all quote.
 */
export const CURRENCY_ARGUMENT_RULE =
  'A `currency` argument is either a literal ISO 4217 code in three capital letters (`currency:EUR`) or, '
  + 'in a mail template only, `@` followed by a path into the send\'s data whose value is such a code '
  + '(`currency:@currency_code`).';

/**
 * The `option` argument rule, in the one sentence the mail renderer, the
 * `email-template-hole-grammar` authoring rule and the spec's
 * `email_template` face descriptions all quote.
 */
export const OPTION_ARGUMENT_RULE =
  'An `option` hole, in a mail template only, prints the label of the select option whose value it holds, in the '
  + 'recipient\'s language, and its argument names the object and the field the value belongs to, written bare as '
  + '`object.field` (`{{ stage | option:opportunity.stage }}`): the object is one the app has and the field one '
  + 'of its fields that declares options. A multi-select value prints the label of each of its values, joined '
  + 'with `, `, and a value outside the field\'s options prints as stored.';

/** What the `unit` formatter is and where it is written, in the one sentence every refusal of it quotes. */
const UNIT_FORMATTER_RULE =
  'A `unit` hole, in a sentence of a hook\'s or an action\'s `refusals` only, prints the name of the unit whose '
  + 'code it holds, in the reader\'s language (`{{ unit | unit }}`). It takes no argument. A list of codes prints '
  + 'the name of each, joined with `, `, and a code with no name to show prints as it is.';

/**
 * Why an `option` hole cannot be rendered, or `null` when it can: the hole
 * prints the labels of its `object.field`, so it is rendered only when the
 * caller handed in a label table ({@link OptionLabelTable}) holding that key.
 * The mail renderer builds the table per recipient locale from the field's
 * options; a render that reached the hole without one would otherwise print
 * the stored value where the published grammar promises a label. Every
 * renderer that refuses such a hole shows this sentence, and a renderer can
 * ask it before it formats anything, as it asks `currencyDefaultRefusal`.
 *
 * @param hole         the hole as written, braces included, or the formatter part when no hole text is at hand
 * @param objectField  the hole's `object.field` argument
 * @param optionLabels the label table the caller supplied, if any
 */
export function optionTableRefusal(hole: string, objectField: string, optionLabels: unknown): string | null {
  if (
    optionLabels !== null
    && typeof optionLabels === 'object'
    && Object.prototype.hasOwnProperty.call(optionLabels, objectField)
    && (optionLabels as Record<string, unknown>)[objectField] !== null
    && typeof (optionLabels as Record<string, unknown>)[objectField] === 'object'
  ) return null;
  return (
    `the hole ${hole} prints the option labels of \`${objectField}\`, and no label table for that field reached `
    + 'this render: the renderer builds one in the recipient\'s locale from the field\'s options, and none was '
    + `supplied. The stored value is not printed in place of the label. ${OPTION_ARGUMENT_RULE}`
  );
}

/** An `option` argument as written: one object name, a dot, one field name, no quotes and no `@`. */
const OPTION_FIELD_RE = /^(\w+)\.(\w+)$/;

/** The object and field an `option` hole names. */
export interface OptionFieldReference {
  object: string;
  field: string;
}

/**
 * The object and field an `option` hole names (`option:opportunity.stage` →
 * `{ object: 'opportunity', field: 'stage' }`), or `undefined` when the
 * formatter part is not that form. The argument is read as written: a quoted
 * one (`option:'opportunity.stage'`), a marked path (`option:@stage_ref`), one
 * with no dot, more than one dot or an empty side is not a reference.
 *
 * @param formatterPart the text after the hole's first `|`, trimmed
 */
export function optionFieldReference(formatterPart: string): OptionFieldReference | undefined {
  const colon = formatterPart.indexOf(':');
  if (colon === -1 || formatterPart.slice(0, colon).trim() !== 'option') return undefined;
  const m = OPTION_FIELD_RE.exec(formatterPart.slice(colon + 1).trim());
  return m ? { object: m[1], field: m[2] } : undefined;
}

/** A hole the shared grammar refuses, with the sentence an author is shown. */
export interface TemplateHoleGrammarRefusal {
  rule: TemplateHoleGrammarRule;
  /** Names the hole as written, the rule it breaks and the remedy. */
  message: string;
}

/** A formatter name as a hole writes one; any other text after the `|` names no formatter. */
const WORD_RE = /^\w+$/;

/** A hole's formatter part, split into the formatter name and its argument. */
export interface HoleFormatterParts {
  /** The text before the first `:`, trimmed: the formatter name when the hole is well formed. */
  name: string;
  /** The text after the first `:`, trimmed, one enclosing quote mark removed at each end; absent when no `:` was written. */
  arg?: string;
}

/**
 * Split a hole's formatter part (the text after its first `|`, trimmed) into
 * a name and an argument — the one tokenizer both template dialects read, so
 * a formatter part one of them accepts is never one the other refuses or
 * prints. `currency :EUR` is `currency` with `EUR`, and `default:'n/a'` and
 * `default:"n/a"` both give `n/a`. The name is judged by
 * {@link judgeHoleFormatter}.
 */
export function splitHoleFormatter(formatterPart: string): HoleFormatterParts {
  const colon = formatterPart.indexOf(':');
  if (colon === -1) return { name: formatterPart };
  return {
    name: formatterPart.slice(0, colon).trim(),
    arg: formatterPart.slice(colon + 1).trim().replace(/^['"]|['"]$/g, ''),
  };
}

/** An ISO 4217 alphabetic code: three capital letters, the form `Intl` formats with. */
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

function isCurrencyCode(arg: string): boolean {
  return CURRENCY_CODE_RE.test(arg.trim());
}

/**
 * The dialect a hole is judged in: the in-app template engine's (the default),
 * a mail template's, or a declared refusal's (a sentence of a hook's or an
 * action's `refusals`), which is the in-app one with the `unit` formatter.
 */
export type TemplateHoleDialect = 'in-app' | 'mail' | 'refusal';

/**
 * Why a `currency` hole with no argument cannot be formatted, or `null` when
 * it can: such a hole formats in the tenant default currency
 * (`localization.currency`), so it is formatted only when the caller supplied
 * one that is an ISO 4217 code in three capitals. Every renderer that refuses
 * such a hole (the in-app engine, the mail renderer) shows this sentence; the
 * mail dialect's remedy also names the `currency:@path` form.
 *
 * @param hole     the hole as written, braces included, or the formatter's name when no hole text is at hand
 * @param currency the tenant default currency the caller supplied, if any
 * @param dialect  `'mail'` names the `currency:@path` form in the remedy; the in-app dialect (the default) does not
 */
export function currencyDefaultRefusal(
  hole: string,
  currency: unknown,
  dialect: TemplateHoleDialect = 'in-app',
): string | null {
  if (typeof currency === 'string' && isCurrencyCode(currency)) return null;
  const remedy = dialect === 'mail'
    ? 'name the currency in the hole: a literal ISO 4217 code in three capital letters (`currency:EUR`), or '
      + '`@` followed by a path into the send\'s data whose value is such a code (`currency:@currency_code`).'
    : 'name the currency in the hole with a literal ISO 4217 code in three capital letters (`currency:EUR`).';
  return (
    `the hole ${hole} has no currency argument, so it formats in the tenant default currency (the `
    + '`localization.currency` setting), and no tenant default currency reached this render: the '
    + 'organization has none set, or the caller did not supply it. The amount is not formatted in any '
    + `currency. Set the default currency in Setup → Company Settings → Language & Region, or ${remedy}`
  );
}

function currencyArgumentRefusal(hole: string, arg: string, dialect: TemplateHoleDialect = 'in-app'): string {
  if (dialect === 'mail') {
    return (
      `the hole ${hole} gives the currency formatter the argument '${arg.trim()}', which is neither an ISO 4217 `
      + 'currency code nor a marked path: a bare argument is never read as a path to a value. '
      + `${CURRENCY_ARGUMENT_RULE} Write the code itself, or mark the path that holds it with \`@\`.`
    );
  }
  return (
    `the hole ${hole} gives the currency formatter the argument '${arg.trim()}', which is not an ISO 4217 `
    + 'currency code: the argument is a literal code in three capital letters (`currency:EUR`), and it is '
    + 'never read as a path to a value. Write the code itself, or format the amount in the caller that '
    + 'supplies the data and pass the formatted text as its own variable.'
  );
}

/** The `@` mark, then a dotted path of word characters with no empty segment. */
const CURRENCY_CODE_PATH_RE = /^@(\w+(?:\.\w+)*)$/;

/**
 * The path a `currency` hole reads its code from (`currency:@currency_code` →
 * `currency_code`), or `undefined` when the formatter part is not that form.
 * The form is read from the text as written: an argument in quotes
 * (`currency:'@x'`) is not a path, and neither is a mark with no path after
 * it, a space after the mark, or an empty segment (`@a..b`).
 *
 * @param formatterPart the text after the hole's first `|`, trimmed
 */
export function currencyCodePath(formatterPart: string): string | undefined {
  const colon = formatterPart.indexOf(':');
  if (colon === -1 || formatterPart.slice(0, colon).trim() !== 'currency') return undefined;
  return CURRENCY_CODE_PATH_RE.exec(formatterPart.slice(colon + 1).trim())?.[1];
}

function describeCodeValue(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (typeof value === 'string') return `'${value}'`;
  try {
    return `${typeof value} ${JSON.stringify(value)}`;
  } catch {
    return typeof value;
  }
}

/**
 * Why the value a `currency:@path` hole read from the send's data cannot be
 * the currency it formats in, or `null` when it is an ISO 4217 code in three
 * capital letters, exactly as stored. A missing or null value, a lowercase
 * code (`eur`), a padded one or any other value is refused: the amount is then
 * formatted in no currency at all, never in a default one.
 *
 * @param hole  the hole as written, braces included
 * @param path  the path after the `@` mark
 * @param value what the path resolved to in the send's data
 */
export function currencyCodeValueRefusal(hole: string, path: string, value: unknown): string | null {
  if (typeof value === 'string' && CURRENCY_CODE_RE.test(value)) return null;
  return (
    `the hole ${hole} reads the currency code from \`${path}\`, whose value in this send's data is `
    + `${describeCodeValue(value)}, not an ISO 4217 code in three capital letters, so the amount is not `
    + `formatted in any currency. ${CURRENCY_ARGUMENT_RULE} Supply the code in capitals (\`EUR\`) under `
    + `\`${path}\`.`
  );
}

/**
 * True when the formatter part (the text after a hole's first `|`) carries a
 * second `|` outside a quoted argument — a second formatter. A `|` inside a
 * closed quoted argument (`default:'a | b'`) is the argument's own text.
 */
function chainsASecondFormatter(formatterPart: string): boolean {
  const colon = formatterPart.indexOf(':');
  if (colon === -1) return formatterPart.includes('|');
  if (formatterPart.slice(0, colon).includes('|')) return true;
  const arg = formatterPart.slice(colon + 1).trim();
  const quote = arg[0];
  if (quote === "'" || quote === '"') {
    const close = arg.indexOf(quote, 1);
    if (close !== -1) return arg.slice(close + 1).includes('|');
  }
  return arg.includes('|');
}

/** The formatters a hole of `dialect` names. */
function knownFormatters(dialect: TemplateHoleDialect): readonly string[] {
  if (dialect === 'mail') return MAIL_TEMPLATE_FORMATTERS;
  return dialect === 'refusal' ? REFUSAL_FORMATTERS : TEMPLATE_FORMATTERS;
}

/**
 * Judge one hole's formatter against the grammar both template dialects share.
 *
 * The name ({@link splitHoleFormatter}) must be one word (`formatter-shape`):
 * the mail renderer used to print `{{ due | date-long }}` to the reader as
 * written; the in-app dialect refuses such a hole in its own parse and keeps
 * its own wording. A formatter the hole names must be one {@link TEMPLATE_FORMATTERS} holds
 * (`known-formatter`). The mail renderer used to print the raw value for any
 * other name, so `{{ amount | curency:EUR }}` sent `1234.5` where money was
 * meant; the in-app dialect refuses such a hole in its own parse, before this
 * rule's sentence is read, and keeps its own wording.
 *
 * @param hole          the hole as written, braces included — the refusal names it
 * @param formatterPart the text after the hole's first `|`, trimmed
 * @param formatter     the formatter name the dialect parsed
 * @param arg           the argument the dialect parsed, quotes removed; `undefined` when none was written
 * @param dialect       `'mail'` admits the `currency:@path` form ({@link CURRENCY_ARGUMENT_RULE}); the
 *                      in-app dialect (the default) refuses it by name. `'refusal'` admits `unit`
 * @returns the refusal, or `null` when the hole is within the grammar
 */
export function judgeHoleFormatter(
  hole: string,
  formatterPart: string,
  formatter: string,
  arg: string | undefined,
  dialect: TemplateHoleDialect = 'in-app',
): TemplateHoleGrammarRefusal | null {
  const known = knownFormatters(dialect);
  if (chainsASecondFormatter(formatterPart)) {
    return {
      rule: 'one-formatter',
      message:
        `the hole ${hole} chains a second formatter: a hole takes one formatter, `
        + '`{{ path | formatter[:arg] }}`, and the text after the second `|` is never applied. Keep one '
        + 'formatter here, and do any further formatting or branching in the caller that supplies the data, '
        + 'passing the finished value as its own variable.',
    };
  }
  if (!WORD_RE.test(formatter)) {
    return {
      rule: 'formatter-shape',
      message:
        `the hole ${hole} ${formatter === '' ? 'writes no formatter name after the `|`' : `writes '${formatter}' where the formatter name goes`}, `
        + 'so it would never format the value: a formatter is one word, optionally followed by `:` and its '
        + `argument, \`{{ path | formatter[:arg] }}\`. Known formatters: ${known.join(', ')}. Write one `
        + 'of them, or format the value in the caller that supplies the data and pass the finished text as its own '
        + 'variable.',
    };
  }
  if (!known.includes(formatter)) {
    const elsewhere = MAIL_ONLY_FORMATTERS.includes(formatter)
      ? `\`${formatter}\` formats only in a mail template, whose renderer reads what it needs per recipient; `
        + 'it is not a formatter of this template. '
      : REFUSAL_ONLY_FORMATTERS.includes(formatter)
        ? `It is not a formatter of this template. ${UNIT_FORMATTER_RULE} `
        : '';
    return {
      rule: 'known-formatter',
      message:
        `the hole ${hole} names the formatter '${formatter}', which is not a template formatter, so it would `
        + `never format the value. ${elsewhere}Known formatters: ${known.join(', ')}. Correct the name, or `
        + 'format the value in the caller that supplies the data and pass the finished text as its own variable.',
    };
  }
  if (formatter === 'unit' && arg !== undefined) {
    return {
      rule: 'unit-no-argument',
      message: `the hole ${hole} gives the unit formatter an argument, and it reads none. ${UNIT_FORMATTER_RULE}`,
    };
  }
  if (formatter === 'option' && optionFieldReference(formatterPart) === undefined) {
    return {
      rule: 'option-field-shape',
      message:
        `the hole ${hole} ${arg === undefined || arg === '' ? 'names no object and field after `option`' : `gives the option formatter the argument \`${formatterPart.slice(formatterPart.indexOf(':') + 1).trim()}\``}, `
        + 'so no option list is named to label the value with: the argument is one object name and one field '
        + `name joined by a dot, written bare, with no quotes and no \`@\`. ${OPTION_ARGUMENT_RULE}`,
    };
  }
  if (formatter === 'currency' && arg !== undefined && !isCurrencyCode(arg)) {
    if (currencyCodePath(formatterPart) === undefined) {
      return { rule: 'currency-code-literal', message: currencyArgumentRefusal(hole, arg, dialect) };
    }
    if (dialect !== 'mail') {
      return {
        rule: 'currency-code-path-mail-only',
        message:
          `the hole ${hole} reads its currency code from the data (\`currency:@path\`), a form only a mail `
          + 'template reads: here the `currency` argument is a literal ISO 4217 code in three capital letters '
          + '(`currency:EUR`), because the doors that judge this text check a hole\'s path against the roots '
          + 'it binds and never read an argument. Write the code itself, or format the amount in the caller '
          + 'that supplies the data and pass the formatted text as its own variable.',
      };
    }
  }
  return null;
}

/**
 * Apply a whitelisted formatter to a value, the single source of truth for
 * value→string semantics across dialects. Returns `undefined` for an unknown
 * formatter name so callers can decide how to handle it (the template engine
 * rejects at compile time; other consumers may pass the raw value through).
 *
 * Exported so renderers that don't run the full CEL template engine — notably
 * the email pipeline (ADR-0053 Phase 2 slice 4) — format dates, money, etc.
 * identically to in-app templates, including reference-timezone `datetime`.
 *
 * `opts.currency` is the tenant default currency a `currency` with no
 * argument formats in. Without one, that call throws a `RangeError` carrying
 * {@link currencyDefaultRefusal}'s sentence: it never picks a currency.
 *
 * `opts.optionLabels` is the label table an `option` hole reads
 * ({@link OptionLabelTable}), keyed by the hole's `object.field` argument.
 * A value it does not hold for that key prints as stored. With no table, or
 * one without that key, that call throws a `RangeError` carrying
 * {@link optionTableRefusal}'s sentence: it never prints the stored value
 * where a label was promised.
 *
 * `unit` is unknown here: only a declared refusal's render names units.
 */
export function formatValue(
  name: string,
  value: unknown,
  arg: string | undefined,
  opts: { locale?: string; timeZone?: string; currency?: string; optionLabels?: OptionLabelTable } = {},
): string | undefined {
  const fmt = REFUSAL_ONLY_FORMATTERS.includes(name) ? undefined : FORMATTERS[name];
  if (!fmt) return undefined;
  return fmt(value, arg, opts.locale ?? 'en-US', opts.timeZone, opts.currency, opts.optionLabels);
}

function baseString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'bigint') return value.toString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** The keys a hole's path is read by, in order: `items[0].name` is `items`, `0`, `name`. */
function pathSegments(path: string): string[] {
  return path.replace(/\[(\w+)\]/g, '.$1').split('.').filter(Boolean);
}

function resolvePath(scope: Record<string, unknown>, path: string): unknown {
  let cursor: unknown = scope;
  for (const seg of pathSegments(path)) {
    if (cursor == null || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return cursor;
}

interface ParsedHole {
  path: string;
  filter?: { name: string; arg?: string };
  /** Set when the hole is a path and formatter the shared grammar refuses ({@link judgeHoleFormatter}). */
  refusal?: TemplateHoleGrammarRefusal;
}

/**
 * A hole's path: identifier characters, `.` segments and `[i]` indices.
 *
 * `$` is an identifier character here (#22110): a host scope may name a
 * variable with it — a flow's engine-set `$error` (the fault a `try_catch` or
 * fault edge caught), `$runId`, `$flowLabel` — and since protocol 18 a flow's
 * text slots render through this engine, so `{{ $error.message }}` is how a
 * fault-handler notification names the error. Without it the hole failed to
 * compile and the variable had no template spelling at all. A `$` name that no
 * scope binds resolves to nothing, like every other unknown path.
 */
const PATH_ONLY_RE = /^[\w$.[\]]+$/;

/**
 * Whether a `{{ name }}` hole reads the variable bound under exactly `name`.
 *
 * Derived from the hole's own reading, never a second grammar: the name must be
 * a path a hole admits ({@link PATH_ONLY_RE}), and the keys that path is read
 * by must spell the name back. `a.b` does (a dotted name is read through its
 * nested value); `a[0]`, `a..b` and `a.` do not, because the hole reads another
 * key. A name led by a digit, or with a `$` inside, is readable and stays so.
 */
export function isTemplateReadableName(name: string): boolean {
  return PATH_ONLY_RE.test(name) && pathSegments(name).join('.') === name;
}

/**
 * The plain variable name `raw` makes, for a name box that takes only
 * characters a hole reads, and for the name a refusal suggests: each blank
 * character becomes `_`, every character outside ASCII letters, digits and `_`
 * is dropped, and leading digits are dropped so the name is an identifier in an
 * expression too. The letters keep their case.
 *
 * With `dotted`, for the places a flow writes into a value (`cfg.mode`), the
 * dots stay too, one between two parts and none at either end.
 *
 * `''` when nothing of `raw` is left. Every other answer satisfies
 * {@link isTemplateReadableName}, which admits more (`1a`, `a$b`).
 */
export function toTemplateReadableName(raw: string, options?: { readonly dotted?: boolean }): string {
  const text = raw.replace(/\s/g, '_');
  if (!options?.dotted) return text.replace(/\W/g, '').replace(/^\d+/, '');
  return pathSegments(text.replace(/[^\w.]/g, '').replace(/^[\d.]+/, '')).join('.');
}

/**
 * The name a refusal of `raw` gives as its example: the one
 * {@link toTemplateReadableName} makes of it, or `total_amount` when that holds
 * no letter or digit (`金额`, `金 额`).
 */
export function exampleTemplateReadableName(raw: string, options?: { readonly dotted?: boolean }): string {
  const name = toTemplateReadableName(raw, options);
  return /[^_.]/.test(name) ? name : 'total_amount';
}

/** The dialects this engine renders; a mail template's holes are the mail renderer's. */
type TemplateEngineDialect = Exclude<TemplateHoleDialect, 'mail'>;

/**
 * Parse a hole's inner content into a path + optional single formatter.
 * Returns null when the inner content is not a valid path[+formatter] form
 * (e.g. arbitrary CEL was written into a hole — rejected, ADR-0032 §3).
 */
function parseHole(inner: string, dialect: TemplateEngineDialect = 'in-app'): ParsedHole | null {
  const pipe = inner.indexOf('|');
  if (pipe === -1) {
    const path = inner.trim();
    return PATH_ONLY_RE.test(path) ? { path } : null;
  }
  const path = inner.slice(0, pipe).trim();
  if (!PATH_ONLY_RE.test(path)) return null;
  const filterPart = inner.slice(pipe + 1).trim();
  // `name` or `name:arg` or `name:'arg'`
  const { name, arg } = splitHoleFormatter(filterPart);
  const refusal = judgeHoleFormatter(`{{${inner}}}`, filterPart, name, arg, dialect);
  // A chained hole is refused by the one-formatter rule before its first
  // formatter's name is looked up (`upper | lower` names no formatter).
  if (refusal?.rule === 'one-formatter') return { path, refusal };
  if (!FORMATTERS[name]) return null;
  return { path, filter: { name, arg }, ...(refusal ? { refusal } : {}) };
}

/** The first hole of `source` that is `currency` with no argument, as written, braces included. */
function firstTenantCurrencyHole(source: string, dialect: TemplateEngineDialect): string | undefined {
  for (const m of source.matchAll(HOLE_RE)) {
    const parsed = parseHole(m[1], dialect);
    if (parsed?.filter?.name === 'currency' && parsed.filter.arg === undefined) return m[0];
  }
  return undefined;
}

function compileTemplate(source: string, dialect: TemplateEngineDialect): EvalResult<ParsedHole[]> {
  const open = (source.match(/\{\{/g) ?? []).length;
  const close = (source.match(/\}\}/g) ?? []).length;
  if (open !== close) {
    return { ok: false, error: { kind: 'parse', message: 'template has unbalanced {{ }} delimiters' } };
  }
  const holes: ParsedHole[] = [];
  let m: RegExpExecArray | null;
  HOLE_RE.lastIndex = 0;
  while ((m = HOLE_RE.exec(source)) !== null) {
    const parsed = parseHole(m[1], dialect);
    if (!parsed) {
      return {
        ok: false,
        error: {
          kind: 'parse',
          message:
            `invalid template hole \`{{ ${m[1]} }}\` — holes are a field path with an optional ` +
            `formatter (\`{{ record.amount | currency }}\`), not arbitrary logic. ` +
            `Move logic into a CEL field. Known formatters: ${knownFormatters(dialect).join(', ')}.`,
        },
      };
    }
    if (parsed.refusal) {
      return { ok: false, error: { kind: 'parse', message: `invalid template hole: ${parsed.refusal.message}` } };
    }
    holes.push(parsed);
  }
  return { ok: true, value: holes };
}

/**
 * The template engine, as a {@link DialectEngine} and with the one thing a
 * declared refusal's sentence adds: the `unit` formatter.
 */
export interface TemplateEngine extends DialectEngine {
  /** Compile `source`. `'refusal'` admits the `unit` formatter; the in-app dialect (the default) refuses it. */
  compile(source: string, dialect?: 'in-app' | 'refusal'): EvalResult<unknown>;
  /**
   * Render a template. With `unitNames` it is a declared refusal's sentence,
   * and `unit` prints the names that function answers. Without, `unit` is
   * refused as a formatter this template does not have.
   */
  evaluate<T = unknown>(expr: Expression, ctx: EvalContext & { unitNames?: UnitNameReader }): EvalResult<T>;
}

export const templateEngine: TemplateEngine = {
  dialect: 'template',

  compile(source: string, dialect: 'in-app' | 'refusal' = 'in-app'): EvalResult<unknown> {
    return compileTemplate(source, dialect);
  },

  evaluate<T = unknown>(expr: Expression, ctx: EvalContext & { unitNames?: UnitNameReader }): EvalResult<T> {
    if (expr.dialect !== 'template') {
      return {
        ok: false,
        error: { kind: 'dialect', message: `templateEngine cannot evaluate dialect '${expr.dialect}'` },
      };
    }
    if (typeof expr.source !== 'string') {
      return { ok: false, error: { kind: 'parse', message: 'template Expression.source required' } };
    }
    const { unitNames } = ctx;
    const dialect = unitNames ? 'refusal' : 'in-app';
    const check = compileTemplate(expr.source, dialect);
    if (!check.ok) return check as EvalResult<T>;

    // Tenant default currency for a `currency` hole with no argument: the
    // context's reserved `currency` channel only, never a root. Without one
    // such a hole refuses the whole sentence, before anything is rendered.
    const currency = typeof ctx.currency === 'string' ? ctx.currency : undefined;
    const currencyHole = firstTenantCurrencyHole(expr.source, dialect);
    const currencyRefusal = currencyHole === undefined ? null : currencyDefaultRefusal(currencyHole, currency);
    if (currencyRefusal) {
      return { ok: false, error: { kind: 'runtime', message: `invalid template hole: ${currencyRefusal}` } };
    }

    const scope = buildScope(ctx);
    // Formatter locale: the context's reserved `locale` channel only, never a
    // root — a root named `locale` is a value like any other (#26232).
    const locale = typeof ctx.locale === 'string' && ctx.locale !== '' ? ctx.locale : 'en-US';
    // Reference timezone for `datetime` rendering (ADR-0053 Phase 2). Unset →
    // Intl uses the runtime zone, matching pre-Phase-2 behavior.
    const timeZone = typeof ctx.timezone === 'string' ? ctx.timezone : undefined;

    const out = expr.source.replace(HOLE_RE, (_match, inner) => {
      const parsed = parseHole(String(inner), dialect);
      if (!parsed) return _match; // compile already validated; defensive
      const value = resolvePath(scope, parsed.path);
      if (parsed.filter) {
        return FORMATTERS[parsed.filter.name](value, parsed.filter.arg, locale, timeZone, currency, undefined, unitNames);
      }
      return baseString(value);
    });
    return { ok: true, value: out as unknown as T };
  },
};
