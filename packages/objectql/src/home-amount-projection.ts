// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D5, D7 parameters 3 and 4] The write-time home projection: a
 * `record`-mode amount declaring `currencyConfig.homeAmount` is converted into
 * the organization's home currency when it is written, and the result is
 * stored in the declared home field together with the rate it used.
 *
 * ## What one projection computes
 *
 * For each declaration, over the row IMAGE the write stores (the insert row
 * after every hook and strip, or the stored row with the final update payload
 * laid over it):
 *
 * - **A blank amount** stores a blank home amount and a blank rate. There is
 *   nothing to convert, so nothing is looked up and nothing is refused.
 * - **The home currency** is the organization's `localization.currency`
 *   setting, read through the host. Unset, the write is refused
 *   `ERR_HOME_CURRENCY_UNSET` / 400 (ADR-0144 Open item 4): the sources rule
 *   out a silent default, so the engine never picks one.
 * - **The same currency as home** stores rate `1` and the amount rounded to
 *   the home currency's fraction digits, with no rate lookup and no rate row
 *   needed (Open item 6).
 * - **A foreign currency** reads the rate row of that currency with the latest
 *   `effective_date` on or before the record's document date (Open item 2):
 *   never a row dated after the document, and never "the most recent row".
 *   None ⇒ the write is refused `ERR_EXCHANGE_RATE_MISSING` / 400, naming the
 *   currency and the date (D5: "a missing rate refuses the write"; no 1:1
 *   rate, no nearest row, no null home amount is stored in its place).
 * - **The arithmetic** is parameter 3: "1 home unit = `rate` units of the
 *   foreign currency", so the home amount is the record amount DIVIDED by the
 *   rate. It is exact decimal arithmetic on the decimal spellings of the two
 *   numbers (scaled integers, never a floating-point division), rounded once,
 *   half away from zero, to the home currency's CLDR fraction digits read from
 *   `CURRENCY_FRACTION_DIGITS` (Open item 3): JPY 0, USD 2, KWD 3. CLDR's
 *   count differs from ISO 4217's minor units for some codes (IQD, HUF, COP,
 *   IDR, PKR among them); the table is CLDR's, and so is the rounding.
 * - **The rate stored** is the rate row's own value, never rounded (D1: the
 *   amount is stored "with the rate used"; a rounded rate would not reproduce
 *   the stored home amount). The rate field is `readonly`, and a readonly
 *   value is judged for its shape only (`ReadonlyValueScope`), so a `scale`
 *   it declares below the rate's twelve decimals is no write constraint: the
 *   column (every numeric column is the same exact decimal) keeps every digit,
 *   and the declared scale reaches only the display.
 *
 * ## A record that takes over another's rate (`homeAmount.rateFrom`)
 *
 * A reversal or a correction cancels the record it names only at that
 * record's rate, which its own document date no longer finds once the rate
 * was corrected. Such an amount declares `rateFrom: 'LOOKUP.AMOUNT'`. While
 * the lookup is filled:
 *
 * - the rate is the one the named record's amount stored, unrounded. The
 *   document date is not read, and no rate row has to exist;
 * - an amount of the same size as the named one, either sign, stores the named
 *   home amount with that sign, so the two cancel to the last digit;
 * - a named record that cannot give a rate refuses the write on the lookup:
 *   it is not found, is the record itself, belongs to another organization,
 *   is in another currency, or stores no rate. There is no fallback to the
 *   document date, which would store a home amount that does not cancel.
 *
 * With the lookup empty the amount converts as every other does. The writer
 * learns nothing of a record its read door does not return: that one answers
 * as a missing record does, before any other refusal, and none of them names a
 * value of the named record.
 *
 * ## Who writes the two fields
 *
 * Only this projection. The spec makes the home and rate fields declare
 * `readonly: true`, so a caller's value for either is stripped before the
 * projection runs; the projection writes AFTER every strip, onto the payload
 * the driver stores, so its own values are never stripped. It also runs after
 * the field defaults, so a `defaultValue` on either field never stands: the
 * projection overwrites it. A writer the strips do not judge (a system write,
 * an update under `preserveAudit`) that sends the home or rate field triggers
 * the projection, which recomputes over it: the stored home amount is always
 * the declared conversion of the stored amount, never a copied-in number (the
 * one exception is the engine's own: the same-size rule of `rateFrom`). A
 * corrected rate row reaches stored amounts only through an explicit
 * recompute, because an update that touches none of the amount, its code, its
 * document date, the lookup of its `rateFrom` or the two projected fields does
 * not project at all (D5). An update that fills, clears or re-points that
 * lookup does: a cleared one converts at the rate the table holds then.
 */

import { isValueDomainMember } from '@objectstack/spec/shared';
import { CURRENCY_FRACTION_DIGITS, homeAmountRateFromOf } from '@objectstack/spec/data';
import {
  PARENT_CODE_UNREAD,
  followParentCurrencyCodes,
  isRecordCurrencyBlank,
  recordCurrencyFieldOf,
  recordCurrencyInputOf,
  recordCurrencyPathOf,
  type ParentRowsReader,
  type RecordCurrencyPath,
} from './validation/record-currency-code.js';
import { ValidationError, buildFieldError } from './validation/record-validator.js';
import { extensionResultFaultOf } from './extension-results.js';
import { isFederatedUnprovisionedInjectedColumn } from './federated-object.js';

// The conversion arithmetic and the document date live in `@objectstack/formula`
// (`home-amount-arithmetic.ts`), the one copy this projection and the form's
// live home-amount preview both read. Re-exported so this module's callers
// keep their import site.
import { documentDateOf, divideToPlaces, formatScaledDecimal, toScaledDecimal, type ScaledDecimal } from '@objectstack/formula';
export { documentDateOf, divideToPlaces, formatScaledDecimal, toScaledDecimal };
export type { ScaledDecimal };

/** The object the rates are read from (ADR-0144 D3). */
export const EXCHANGE_RATE_OBJECT = 'sys_exchange_rate';

/** The ADR-0112 `code` {@link ExchangeRateMissingError} carries. */
export const EXCHANGE_RATE_MISSING_CODE = 'ERR_EXCHANGE_RATE_MISSING' as const;

/** The ADR-0112 `code` {@link HomeCurrencyUnsetError} carries. */
export const HOME_CURRENCY_UNSET_CODE = 'ERR_HOME_CURRENCY_UNSET' as const;

/** A `homeAmount.rateFrom`: the lookup that names a record, and the amount there whose stored rate is taken over. */
export interface HomeAmountRateSource {
  /** The lookup field of the amount's own object. */
  readonly via: string;
  /** Its label, for the reference finding. */
  readonly label?: string;
  /** The object it references; `undefined` when the field, as served, is no lookup naming one. */
  readonly target: string | undefined;
  /** The amount on that object. */
  readonly amount: string;
}

/** One `homeAmount` declaration, with the code field its amount is in. */
export interface HomeAmountPlanEntry {
  /** The `record`-mode `currency` field declaring `homeAmount`. */
  readonly amountField: string;
  /**
   * Its `currencyConfig.currencyField` as written: the sibling field holding
   * the ISO 4217 code of the amount, or a `MASTER_DETAIL.CODE` path ({@link path}).
   */
  readonly codeField: string;
  /**
   * [ADR-0144 D2, amended] Set when the amount follows its parent's code
   * through a `master_detail`: the image is read with the parent's code laid
   * under {@link codeField} (`followParentCurrencyCodes`), and the payload key
   * that moves the currency is the `master_detail` field.
   */
  readonly path?: RecordCurrencyPath;
  /** `homeAmount.field`: where the home amount is stored. */
  readonly homeField: string;
  /** `homeAmount.rateDate`: the document date that picks the rate. */
  readonly rateDateField: string;
  /**
   * The document date is a `datetime` field: an instant, whose calendar day is
   * taken in the organization's `localization.timezone`. A `date` field's value
   * is its own calendar day.
   */
  readonly rateDateIsInstant: boolean;
  /** `homeAmount.rateField`: where the rate used is stored. */
  readonly rateField: string;
  /** `homeAmount.rateFrom`: the record whose stored rate the amount takes over while its lookup is filled. */
  readonly rateFrom?: HomeAmountRateSource;
  /**
   * What is wrong with the declaration, on an object an extension gave it
   * (`extension-results.ts`). Such an entry refuses the write of its amount and
   * does nothing else: no other field of it is set, and the fields it named
   * keep what a write sends ({@link homeAmountOutputs}).
   */
  readonly fault?: string;
  /** How to correct it, where that is not to correct or delete the declaration. */
  readonly remedy?: string;
}

/**
 * Every `homeAmount` declaration of an object's field map, in declaration
 * order. Read off the registered declaration: the spec already refused a
 * pointer at a missing or wrong-typed field, so a declaration here names
 * fields that exist. Empty for an object declaring none (the common case), so
 * an ordinary write pays one loop over its field names.
 */
export function planHomeAmounts(schema: unknown): HomeAmountPlanEntry[] {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return [];
  const plan: HomeAmountPlanEntry[] = [];
  for (const [amountField, def] of Object.entries(fields as Record<string, unknown>)) {
    const noted = extensionResultFaultOf(schema, 'homeAmount', amountField);
    if (noted) {
      // It may declare no `homeAmount` any more, and a refusal reads none of these.
      plan.push({ amountField, codeField: '', homeField: '', rateDateField: '', rateDateIsInstant: false, rateField: '', ...noted });
      continue;
    }
    const codeField = recordCurrencyFieldOf(def);
    if (codeField === undefined) continue;
    const home = (def as { currencyConfig?: { homeAmount?: unknown } }).currencyConfig?.homeAmount;
    if (home === null || typeof home !== 'object') continue;
    const { field, rateDate, rateField } = home as { field?: unknown; rateDate?: unknown; rateField?: unknown };
    if (typeof field !== 'string' || typeof rateDate !== 'string' || typeof rateField !== 'string') continue;
    const rateDateType = ((fields as Record<string, unknown>)[rateDate] as { type?: unknown } | undefined)?.type;
    const path = recordCurrencyPathOf(codeField, fields);
    const rateFrom = homeAmountRateFromOf(def);
    plan.push({
      amountField, codeField, homeField: field, rateDateField: rateDate, rateDateIsInstant: rateDateType === 'datetime', rateField,
      ...(path ? { path } : {}),
      ...(rateFrom ? { rateFrom: rateSourceOf(rateFrom, fields as Record<string, unknown>) } : {}),
    });
  }
  return plan;
}

function rateSourceOf({ via, amount }: { via: string; amount: string }, fields: Record<string, unknown>): HomeAmountRateSource {
  const { type, reference, label } = (Object.prototype.hasOwnProperty.call(fields, via) ? fields[via] ?? {} : {}) as
    { type?: unknown; reference?: unknown; label?: unknown };
  return {
    via,
    amount,
    target: type === 'lookup' && typeof reference === 'string' && reference !== '' ? reference : undefined,
    ...(typeof label === 'string' ? { label } : {}),
  };
}

/** The fields the engine alone writes for `plan`: the home amounts and the rates used. */
export function homeAmountOutputs(plan: readonly HomeAmountPlanEntry[]): string[] {
  return plan.flatMap((entry) => (entry.fault === undefined ? [entry.homeField, entry.rateField] : []));
}

/**
 * The keys whose presence in an update payload makes the projection run for
 * `entry`. For an amount that follows its parent's code the code's key is the
 * `master_detail` field: a child moved to another parent is converted from
 * that parent's code, as a written sibling code converts. The lookup of a
 * `rateFrom` is one too: filled, cleared or re-pointed, it changes the rate.
 */
function projectionInputs(entry: HomeAmountPlanEntry): readonly string[] {
  if (entry.fault !== undefined) return [entry.amountField];
  return [
    entry.amountField, recordCurrencyInputOf(entry), entry.rateDateField, entry.homeField, entry.rateField,
    ...(entry.rateFrom ? [entry.rateFrom.via] : []),
  ];
}

/**
 * The entries an update payload moves: it carries the amount, its code (for a
 * child following its parent, the `master_detail` field), its document date,
 * the lookup of its `rateFrom`, or one of the two projected fields. Only these are projected on an update,
 * so an edit of any other field never re-reads a rate (a corrected rate
 * reaches stored rows only through an explicit recompute), and an edit of the
 * parent's code never reaches here: the parent's code locks once a child
 * follows it (ADR-0144 D2, amended).
 */
export function homeAmountsTouched(
  plan: readonly HomeAmountPlanEntry[],
  payload: Record<string, unknown> | null | undefined,
): HomeAmountPlanEntry[] {
  if (!payload || plan.length === 0) return [];
  return plan.filter((entry) => projectionInputs(entry).some((key) => Object.prototype.hasOwnProperty.call(payload, key)));
}

// ── Exact decimal arithmetic ──────────────────────────────────────────────

/**
 * The number the home field stores: the rounded decimal's own spelling read
 * back as a number. A currency value is a bare number (ADR-0104 D1); the
 * arithmetic that produced it never touched a float.
 */
function toStoredNumber(value: ScaledDecimal): number {
  const n = Number(formatScaledDecimal(value));
  return Object.is(n, -0) ? 0 : n;
}

// ── What the projection reads ─────────────────────────────────────────────

/** The rate row the projection picked. */
export interface ExchangeRateRow {
  readonly rate: unknown;
  readonly effectiveDate: string | undefined;
}

/**
 * What a projection reads from outside the row, for one organization. The
 * engine supplies it per write, memoized, so a batch of N rows in one
 * currency and date asks the rate table once.
 */
export interface HomeAmountServing {
  /** The organization's `localization.currency`, or `undefined` when unset. */
  homeCurrency(organizationId: string | undefined): Promise<string | undefined>;
  /**
   * [#47769] The same currency, for the decimal places of an amount: asked without the
   * time zone, and once for a caller's write and the roll-up totals it moves. A serving
   * built by hand needs none: `homeCurrency` answers.
   */
  currencyToRound?(organizationId: string | undefined): Promise<string | undefined>;
  /** The organization's `localization.timezone` (IANA), or `undefined` when unset (read as UTC). */
  timezone(organizationId: string | undefined): Promise<string | undefined>;
  /** The `currency` row with the latest `effective_date` on or before `onOrBefore`, or `undefined`. */
  rateOn(organizationId: string | undefined, currency: string, onOrBefore: string): Promise<ExchangeRateRow | undefined>;
  /**
   * [ADR-0144 D2, amended] The parent rows a child amount following its
   * parent's code reads that code from: `ids` of `master`, each with
   * `fields`. A parent the writer's read door does not return answers
   * `PARENT_CODE_UNREAD` and is never read elevated; the others are read
   * under the write's elevated, organization-kept authority, and one not
   * found has no entry (see `ParentRowsReader`). Optional only so a serving
   * built by hand for a sibling-code amount needs none: without it every
   * following amount reads as having no code, so it is never converted and
   * its write is refused `ERR_CURRENCY_CODE_REQUIRED`. The record a
   * `rateFrom` lookup names is read through it too.
   */
  parentRows?: ParentRowsReader;
  /**
   * The amount `field` of `object` as that object is served, when it stores a
   * rate a `rateFrom` can take over. Optional as {@link parentRows} is: without
   * it a filled `rateFrom` lookup refuses the write.
   */
  amountOf?(object: string, field: string): NamedAmount | undefined;
  /**
   * The sentence of an `ERR_HOME_CURRENCY_UNSET` refusal in the writer's
   * language ({@link HomeCurrencyUnsetWording}), or `undefined` for the
   * built-in English one. Optional: a serving without it refuses in English.
   */
  unsetCurrencyMessage?(refused: HomeCurrencyUnsetRefused): Promise<string | undefined>;
}

/** The refusal an `ERR_HOME_CURRENCY_UNSET` sentence is worded for. */
export interface HomeCurrencyUnsetRefused {
  /** The organization the row lands in, or `undefined` for a row of none. */
  readonly organizationId: string | undefined;
  /** The object written, by its API name. */
  readonly object: string;
  readonly operation: 'insert' | 'update';
  /** The amount whose home amount could not be computed, by its API name. */
  readonly field: string;
  /** What `localization.currency` holds when that is not an ISO 4217 code; `undefined` when it holds nothing. */
  readonly held: string | undefined;
}

/** What {@link HomeCurrencyUnsetWording} is asked with: the refusal, and the languages the write carries. */
export interface HomeCurrencyUnsetWordingInput extends HomeCurrencyUnsetRefused {
  /** The writer's language (`ExecutionContext.locale`), when the write carries one. */
  readonly locale: string | undefined;
  /** The organization's language as the write carries it (`ExecutionContext.workspaceLocale`), when it does. */
  readonly workspaceLocale: string | undefined;
}

/**
 * Words an `ERR_HOME_CURRENCY_UNSET` refusal for a person (objectstack#46460):
 * the host that owns the setting knows its page, its labels and the languages
 * they are translated into, and the engine knows none of them. Handed over
 * with the reading of the setting itself, as the optional
 * `unsetCurrencyWording` member of a {@link HomeLocalizationResolver}.
 *
 * It words the sentence and nothing else. The refusal's `code`, status and
 * fields are the engine's and never change with it; an answer that is not a
 * non-empty string, or a wording that throws, leaves the built-in English
 * sentence standing.
 */
export type HomeCurrencyUnsetWording = (
  input: HomeCurrencyUnsetWordingInput,
) => string | undefined | Promise<string | undefined>;

/** An amount that stores its rate, as {@link HomeAmountServing.amountOf} answers it. */
export interface NamedAmount {
  readonly entry: HomeAmountPlanEntry;
  /** The columns of its record a conversion or a recompute reads: one list, so a record is read once. */
  readonly columns: readonly string[];
}

/** {@link HomeAmountServing.amountOf} over the object's served schema. */
export function namedAmountOf(schema: unknown, field: string): NamedAmount | undefined {
  const entry = planHomeAmounts(schema).find((e) => e.amountField === field && e.fault === undefined);
  if (!entry) return undefined;
  const declared = (schema as { fields?: Record<string, unknown> }).fields ?? {};
  const organization = 'organization_id' in declared && !isFederatedUnprovisionedInjectedColumn(schema as never, 'organization_id');
  return { entry, columns: [...new Set([...(organization ? ['organization_id'] : []), ...projectionInputs(entry)])] };
}

/** An organization's two localization settings the projection reads; each `undefined` when unset. */
export interface HomeLocalization {
  /** `localization.currency`: the home currency. */
  readonly currency?: string;
  /** `localization.timezone` (IANA): the zone a `datetime` document date is dated in. */
  readonly timezone?: string;
}

/**
 * Reads an organization's {@link HomeLocalization}; the engine's host bridge to
 * the settings service. The same host may word the refusal of an amount while
 * no currency is chosen (objectstack#46460): one registration carries both, so
 * neither can be given without the other's owner.
 */
export type HomeLocalizationResolver = ((organizationId: string | undefined) => Promise<HomeLocalization | undefined>) & {
  /**
   * Optional. The currency alone, where asking for it costs less than asking for both: a
   * recorded home currency is known without a read.
   */
  currencyAlone?(organizationId: string | undefined): Promise<string | undefined>;
  /** Optional. See {@link HomeCurrencyUnsetWording}. */
  unsetCurrencyWording?: HomeCurrencyUnsetWording;
};

/**
 * What the write-time projection reads, handed to a caller that projects a
 * STORED row as a write would (the explicit recompute): the serving a write
 * reads its home currency, timezone and rate rows through, and the
 * organization a write converts a given row under.
 */
export interface HomeAmountReads {
  readonly serving: HomeAmountServing;
  organizationOf(row: Record<string, unknown>): string | undefined;
}

/** Wrap a serving so each (organization, currency, date) and each organization's home currency and timezone are read once. */
export function memoizeHomeAmountServing(serving: HomeAmountServing): HomeAmountServing {
  const homes = new Map<string, Promise<string | undefined>>();
  const rounds = new Map<string, Promise<string | undefined>>();
  const zones = new Map<string, Promise<string | undefined>>();
  const rates = new Map<string, Promise<ExchangeRateRow | undefined>>();
  const parents = new Map<string, Promise<Record<string, unknown> | typeof PARENT_CODE_UNREAD | undefined>>();
  const readParents = serving.parentRows;
  const amounts = new Map<string, NamedAmount | undefined>();
  return {
    ...(serving.unsetCurrencyMessage ? { unsetCurrencyMessage: (refused: HomeCurrencyUnsetRefused) => serving.unsetCurrencyMessage!(refused) } : {}),
    ...(serving.currencyToRound
      ? {
        currencyToRound(organizationId: string | undefined) {
          const key = organizationId ?? '';
          let hit = rounds.get(key);
          if (!hit) rounds.set(key, hit = serving.currencyToRound!(organizationId));
          return hit;
        },
      }
      : {}),
    ...(serving.amountOf
      ? {
        amountOf(object: string, field: string) {
          const key = `${object}\u0000${field}`;
          if (!amounts.has(key)) amounts.set(key, serving.amountOf!(object, field));
          return amounts.get(key);
        },
      }
      : {}),
    homeCurrency(organizationId) {
      const key = organizationId ?? '';
      let hit = homes.get(key);
      if (!hit) {
        hit = serving.homeCurrency(organizationId);
        homes.set(key, hit);
      }
      return hit;
    },
    timezone(organizationId) {
      const key = organizationId ?? '';
      let hit = zones.get(key);
      if (!hit) {
        hit = serving.timezone(organizationId);
        zones.set(key, hit);
      }
      return hit;
    },
    rateOn(organizationId, currency, onOrBefore) {
      const key = `${organizationId ?? ''}\u0000${currency}\u0000${onOrBefore}`;
      let hit = rates.get(key);
      if (!hit) {
        hit = serving.rateOn(organizationId, currency, onOrBefore);
        rates.set(key, hit);
      }
      return hit;
    },
    ...(readParents
      ? {
        // Each (master, fields, id) is read once; a batch asks only for the ids not asked before, in one read.
        async parentRows(master: string, ids: readonly string[], fields: readonly string[]) {
          const scope = `${master}\u0000${[...fields].sort().join(',')}\u0000`;
          const missing = [...new Set(ids)].filter((id) => !parents.has(scope + id));
          if (missing.length > 0) {
            const read = readParents(master, missing, fields);
            for (const id of missing) parents.set(scope + id, read.then((rows) => rows.get(id)));
          }
          const out = new Map<string, Record<string, unknown> | typeof PARENT_CODE_UNREAD>();
          for (const id of ids) {
            const row = await parents.get(scope + id);
            if (row !== undefined) out.set(id, row);
          }
          return out;
        },
      }
      : {}),
  };
}

// ── The refusals ──────────────────────────────────────────────────────────

const verb = (operation: 'insert' | 'update') => (operation === 'insert' ? 'Insert' : 'Update');
const rowPhrase = (recordId: unknown) => (recordId === undefined || recordId === null ? '' : ` (record ${String(recordId)})`);

/**
 * `ERR_EXCHANGE_RATE_MISSING` / 400 — no rate row for the record's currency
 * is in force on its document date (ADR-0144 D5, Open item 9). Identified by
 * `code`, which survives crossing package boundaries.
 */
export class ExchangeRateMissingError extends Error {
  readonly code = EXCHANGE_RATE_MISSING_CODE;
  readonly status = 400;
  /** The same number under ADR-0112 D5's spelling. */
  readonly httpStatus = 400;
  /** The object written. */
  readonly object: string;
  /** The amount that could not be converted. */
  readonly field: string;
  /** Its currency: the code of the rate row that is missing. */
  readonly currency: string;
  /** The document date, `YYYY-MM-DD`: no row is in force on or before it. */
  readonly date: string;
  /** The organization's home currency the amount was to be converted into. */
  readonly homeCurrency: string;

  constructor(
    object: string,
    operation: 'insert' | 'update',
    entry: HomeAmountPlanEntry,
    currency: string,
    date: string,
    homeCurrency: string,
    recordId?: unknown,
  ) {
    super(
      `${verb(operation)} on '${object}'${rowPhrase(recordId)} was REFUSED: '${entry.amountField}' is in ${currency} `
        + `and is converted into the home currency ${homeCurrency} at the rate in force on its document date `
        + `('${entry.rateDateField}' = ${date}), and no exchange rate for ${currency} has an effective date on or `
        + `before ${date}. The row was not written. Add an exchange rate for ${currency} effective on or before `
        + `${date} (Setup → Company Settings → Exchange Rates; a rate states how many ${currency} one ${homeCurrency} buys), then write `
        + `again. A missing rate is never replaced by 1, by a later rate, or by an empty home amount.`,
    );
    this.name = 'ExchangeRateMissingError';
    this.object = object;
    this.field = entry.amountField;
    this.currency = currency;
    this.date = date;
    this.homeCurrency = homeCurrency;
  }
}

/**
 * `ERR_HOME_CURRENCY_UNSET` / 400 — the organization has no home currency, so
 * an amount declaring a home amount cannot be converted (ADR-0144 Open item
 * 4). Identified by `code`.
 */
export class HomeCurrencyUnsetError extends Error {
  readonly code = HOME_CURRENCY_UNSET_CODE;
  readonly status = 400;
  /** The same number under ADR-0112 D5's spelling. */
  readonly httpStatus = 400;
  /** The object written. */
  readonly object: string;
  /** The amount whose home amount could not be computed. */
  readonly field: string;
  /** The setting to fill, `namespace.key`. */
  readonly setting = 'localization.currency';

  /**
   * `worded`: the sentence a {@link HomeCurrencyUnsetWording} gave for this
   * refusal. It replaces the built-in English message and nothing else.
   */
  constructor(object: string, operation: 'insert' | 'update', entry: HomeAmountPlanEntry, held: string | undefined, recordId?: unknown, worded?: string) {
    const state = held === undefined
      ? 'the organization has no home currency: the setting Setup → Company Settings → Language & Region → Default currency (localization.currency) is not set'
      : `the organization's home currency setting Setup → Company Settings → Language & Region → Default currency (localization.currency) holds '${held}', which is not an ISO 4217 currency code`;
    super(
      worded
        ?? `${verb(operation)} on '${object}'${rowPhrase(recordId)} was REFUSED: '${entry.amountField}' stores its amount `
        + `converted into the home currency in '${entry.homeField}', and ${state}. The row was not written. `
        + `Set Setup → Company Settings → Language & Region → Default currency to the organization's home currency (for example USD), then write `
        + `again. The platform never assumes a home currency.`,
    );
    this.name = 'HomeCurrencyUnsetError';
    this.object = object;
    this.field = entry.amountField;
  }
}

/** Is this one of the projection's own refusals? */
export function isHomeAmountRefusal(e: unknown): e is ExchangeRateMissingError | HomeCurrencyUnsetError {
  return e instanceof ExchangeRateMissingError || e instanceof HomeCurrencyUnsetError;
}

// ── The rate another record stored (`rateFrom`) ───────────────────────────

const rowIdOf = (value: unknown): string | undefined =>
  !isRecordCurrencyBlank(value) && (typeof value === 'string' || typeof value === 'number') ? String(value) : undefined;

/** Does `image` name a record whose rate `entry` takes over? */
export function takesOverRate(entry: HomeAmountPlanEntry, image: Record<string, unknown>): boolean {
  return entry.rateFrom !== undefined && !isRecordCurrencyBlank(image[entry.rateFrom.via]);
}

/** How many named records one read asks for: a driver refuses an IN list past its bind ceiling. */
const RATE_SOURCE_READ_SIZE = 500;

/**
 * Read the records a batch of images takes a rate from through `serving`, one
 * read per lookup and {@link RATE_SOURCE_READ_SIZE} records, so projecting the
 * images one by one reads none of them again. Only a saving:
 * {@link projectHomeAmounts} reads what is not read yet.
 */
export async function readRateSources(
  plan: readonly HomeAmountPlanEntry[],
  images: ReadonlyArray<Record<string, unknown> | null | undefined>,
  serving: HomeAmountServing,
): Promise<void> {
  for (const { rateFrom } of plan) {
    if (!rateFrom || rateFrom.target === undefined || !serving.parentRows) continue;
    const named = serving.amountOf?.(rateFrom.target, rateFrom.amount);
    if (!named) continue;
    const ids = [...new Set(images.flatMap((image) => rowIdOf(image?.[rateFrom.via]) ?? []))];
    for (let at = 0; at < ids.length; at += RATE_SOURCE_READ_SIZE) {
      const rows = await serving.parentRows(rateFrom.target, ids.slice(at, at + RATE_SOURCE_READ_SIZE), named.columns);
      await followParentCurrencyCodes([named.entry], [...rows.values()].flatMap((row) => (row === PARENT_CODE_UNREAD ? [] : [row])), serving.parentRows);
    }
  }
}

/** What a named record gives: its stored rate, and its amount and home amount for the same-size rule. */
interface TakenRate {
  readonly rate: ScaledDecimal;
  readonly amount: ScaledDecimal | undefined;
  readonly home: ScaledDecimal | undefined;
}

/**
 * The rate `entry` takes over from the record its lookup names.
 *
 * @throws ValidationError on the lookup, when that record gives none
 */
async function takeOverRate(
  entry: HomeAmountPlanEntry,
  image: Record<string, unknown>,
  code: string,
  serving: HomeAmountServing,
  write: HomeAmountWrite,
): Promise<TakenRate> {
  const { via, label, target, amount } = entry.rateFrom!;
  const id = rowIdOf(image[via]);
  const refuse = (why: string): never => {
    throw new ValidationError([{
      field: via,
      code: 'invalid_value',
      message: `'${entry.amountField}' takes over the exchange rate of the record '${via}' names, and ${why}. The record was not written`,
    }]);
  };
  const named = target === undefined ? undefined : serving.amountOf?.(target, amount);
  if (target === undefined || !named) return refuse(`'${target ?? via}.${amount}' stores no rate on this server`);
  const row = id === undefined ? undefined : (await serving.parentRows?.(target, [id], named.columns))?.get(id);
  // One answer for a record that does not exist and one the writer cannot read.
  if (row === undefined || row === PARENT_CODE_UNREAD) {
    throw new ValidationError([buildFieldError({
      field: via, code: 'reference_not_found', def: { label }, value: id ?? String(image[via]), constraint: { target },
    })]);
  }
  if (target === write.object && id === String(write.recordId ?? image.id ?? '')) return refuse('it names itself. Name the record it reverses or corrects');
  if (!isRecordCurrencyBlank(row.organization_id) && String(row.organization_id) !== write.organizationId) {
    return refuse('that record belongs to another organization, which has its own rates');
  }
  const rate = toScaledDecimal(row[named.entry.rateField]);
  if (rate === undefined || rate.digits <= 0n) {
    return refuse('that record stores none: its amount is empty, or was never converted. Give it an amount, or have its home amounts recomputed');
  }
  const held = (await followParentCurrencyCodes([named.entry], [row], serving.parentRows))(row)[named.entry.codeField];
  // One answer for a currency that is blank and one the writer cannot read.
  if (typeof held !== 'string' || held.trim() === '') {
    return refuse('the currency of that record cannot be read. Clear the field to convert the amount at the rate of its own date');
  }
  if (held.trim() !== code) {
    return refuse('that record is in another currency. Write the amount in the same currency, or clear the field to convert it at the rate of its own date');
  }
  return { rate, amount: toScaledDecimal(row[named.entry.amountField]), home: toScaledDecimal(row[named.entry.homeField]) };
}

/** `1` or `-1` when `a` is `b` or its exact opposite, else `undefined`. */
function sameSizeSign(a: ScaledDecimal, b: ScaledDecimal): bigint | undefined {
  const scale = Math.max(a.scale, b.scale);
  const [x, y] = [a.digits * 10n ** BigInt(scale - a.scale), b.digits * 10n ** BigInt(scale - b.scale)];
  return x === y ? 1n : x === -y ? -1n : undefined;
}

// ── The projection ────────────────────────────────────────────────────────

const isIsoCurrency = (code: string): boolean => isValueDomainMember('iso_4217_currency', code);

/** The fields of a rate row that make it a rate. A write of none of them is no edit of the rate. */
export const RATE_FIELDS = ['currency', 'rate', 'effective_date'] as const;

/**
 * [#44741, ADR-0144 D3] Refuse a rate row (`image`) whose currency is the home
 * currency. A blank or unknown code, and an organization with no home currency,
 * are left to the checks that name them.
 *
 * @throws ValidationError on `currency`
 */
export async function refuseHomeCurrencyRate(
  image: Record<string, unknown>,
  homeCurrency: () => Promise<string | undefined>,
): Promise<void> {
  const code = typeof image.currency === 'string' ? image.currency.trim() : '';
  if (!isIsoCurrency(code) || (await homeCurrency())?.trim() !== code) return;
  throw new ValidationError([{
    field: 'currency',
    code: 'invalid_value',
    message: `${code} is the organization's home currency, so it has no exchange rate: a rate says how much of a `
      + `foreign currency one ${code} buys, and an amount in ${code} converts at 1. Choose a foreign currency.`,
  }]);
}

/** Where a projection runs: whose organization, which operation, which record. */
export interface HomeAmountWrite {
  readonly object: string;
  readonly operation: 'insert' | 'update';
  readonly organizationId: string | undefined;
  readonly recordId?: unknown;
}

/**
 * Project every entry of `plan` over one row `image` and answer the values to
 * write: for each entry, its home field and its rate field. Reads through
 * `serving`; never mutates `image`.
 *
 * An entry whose inputs another check refuses is left out, so that check
 * answers instead of a rate lookup over a value that will never be stored: a
 * blank code (`ERR_CURRENCY_CODE_REQUIRED`), a code that is not ISO 4217 or
 * an amount or document date that does not parse (the record validator).
 *
 * @throws HomeCurrencyUnsetError   no usable `localization.currency`
 * @throws ExchangeRateMissingError no rate row in force on the document date
 * @throws ValidationError          a foreign amount with a blank document date, a declaration with a fault, or a
 *                                  `rateFrom` lookup naming a record that gives no rate
 */
export async function projectHomeAmounts(
  plan: readonly HomeAmountPlanEntry[],
  image: Record<string, unknown>,
  serving: HomeAmountServing,
  write: HomeAmountWrite,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  // [ADR-0144 D2, amended] An amount that follows its parent's code converts
  // from the parent's code. A caller that read the parents for a whole batch
  // hands the image with each code laid on it already; otherwise it is read
  // here, through the same memoized serving.
  const unfollowed = plan.filter((entry) => entry.path !== undefined && !Object.prototype.hasOwnProperty.call(image, entry.codeField));
  if (unfollowed.length > 0) image = (await followParentCurrencyCodes(unfollowed, [image], serving.parentRows))(image);
  for (const entry of plan) {
    const amountValue = image[entry.amountField];
    if (entry.fault !== undefined) {
      if (isRecordCurrencyBlank(amountValue)) continue;
      throw new ValidationError([{
        field: entry.amountField,
        code: 'invalid_value',
        message: `'${entry.amountField}' of '${write.object}' cannot be converted into the home currency: ${entry.fault}. The record was not `
          + `written. ${entry.remedy ?? 'Correct the declaration of the field, or delete its `homeAmount`'}`,
      }]);
    }
    if (isRecordCurrencyBlank(amountValue)) {
      out[entry.homeField] = null;
      out[entry.rateField] = null;
      continue;
    }
    const amount = toScaledDecimal(amountValue);
    const codeValue = image[entry.codeField];
    if (amount === undefined || isRecordCurrencyBlank(codeValue) || typeof codeValue !== 'string') continue;
    const code = codeValue.trim();
    if (!isIsoCurrency(code)) continue;

    const homeValue = await serving.homeCurrency(write.organizationId);
    const home = typeof homeValue === 'string' && homeValue.trim() !== '' ? homeValue.trim() : undefined;
    if (home === undefined || !isIsoCurrency(home)) {
      // The host's sentence, when it gives one. Wording never becomes the
      // failure: whatever goes wrong there, this refusal stands in English.
      let worded: string | undefined;
      try {
        const answer = await serving.unsetCurrencyMessage?.({
          organizationId: write.organizationId, object: write.object, operation: write.operation, field: entry.amountField, held: home,
        });
        worded = typeof answer === 'string' && answer.trim() !== '' ? answer : undefined;
      } catch {
        worded = undefined;
      }
      throw new HomeCurrencyUnsetError(write.object, write.operation, entry, home, write.recordId, worded);
    }
    const places = CURRENCY_FRACTION_DIGITS[home]!;

    if (takesOverRate(entry, image)) {
      const taken = await takeOverRate(entry, image, code, serving, write);
      const sign = taken.amount && taken.home ? sameSizeSign(amount, taken.amount) : undefined;
      out[entry.homeField] = toStoredNumber(sign === undefined
        ? divideToPlaces(amount, taken.rate, places)
        : { ...taken.home!, digits: taken.home!.digits * sign });
      out[entry.rateField] = Number(formatScaledDecimal(taken.rate));
      continue;
    }

    if (code === home) {
      // Open item 6: the same currency as home converts at 1, with no lookup.
      out[entry.homeField] = toStoredNumber(divideToPlaces(amount, { digits: 1n, scale: 0 }, places));
      out[entry.rateField] = 1;
      continue;
    }

    const dateValue = image[entry.rateDateField];
    if (isRecordCurrencyBlank(dateValue)) {
      throw new ValidationError([{
        field: entry.rateDateField,
        code: 'required',
        message: `'${entry.rateDateField}' is required to convert '${entry.amountField}' (${code}) into the home `
          + `currency ${home}: the exchange rate is the one in force on this date`,
      }]);
    }
    const date = documentDateOf(dateValue, entry.rateDateIsInstant ? await serving.timezone(write.organizationId) : undefined);
    if (date === undefined) continue;

    const row = await serving.rateOn(write.organizationId, code, date);
    const rate = row ? toScaledDecimal(row.rate) : undefined;
    if (!row || rate === undefined || rate.digits <= 0n) {
      throw new ExchangeRateMissingError(write.object, write.operation, entry, code, date, home, write.recordId);
    }
    out[entry.homeField] = toStoredNumber(divideToPlaces(amount, rate, places));
    out[entry.rateField] = typeof row.rate === 'number' ? row.rate : Number(formatScaledDecimal(rate));
  }
  return out;
}

/**
 * The one patch a PREDICATE update can store for the projected fields of the
 * entries it touches, judged over every matched row's projection. `updateMany`
 * writes ONE patch to all of them, so a projected field is set only when it
 * comes out the same on every matched row (the payload moved every row to one
 * currency, amount and date, say). A patch that would project different
 * values on different rows cannot be one statement, and is refused before
 * anything is written: update those rows by id, where each is projected from
 * its own stored row. A caller's value for a projected field never stands
 * either way — the stored-expression rule for a predicate update, applied to
 * the home projection.
 */
export function settleBulkHomeAmounts(
  touched: readonly HomeAmountPlanEntry[],
  patch: Record<string, unknown>,
  projected: ReadonlyArray<Record<string, unknown>>,
  object: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  const refused: Array<{ field: string; code: 'invalid_value'; message: string }> = [];
  for (const entry of touched) {
    for (const name of homeAmountOutputs([entry])) {
      delete out[name];
      if (projected.length === 0) continue;
      const first = projected[0]![name];
      if (projected.every((values) => Object.is(values[name], first))) {
        if (first !== undefined) out[name] = first;
        continue;
      }
      refused.push({
        field: name,
        code: 'invalid_value',
        message: `'${name}' on '${object}' is the engine's conversion of '${entry.amountField}' into the home currency, `
          + 'and this update moves its inputs on rows where it then converts to different values, which one update '
          + 'of all the matched rows cannot store; update those rows by id, so each is converted from its own row',
      });
    }
  }
  if (refused.length > 0) throw new ValidationError(refused);
  return out;
}
