/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Studio field editor's currency section: a currency amount's
 * `currencyConfig` (ADR-0144 D2), in its three modes —
 *
 *  - `dynamic` (the default): no currency of its own; the organization
 *    currency displays;
 *  - `fixed`: one currency, `defaultCurrency`;
 *  - `record`: each record names its own, in the sibling code field
 *    `currencyField` points at, or a master-detail child takes its parent's,
 *    through a `currencyField` path `<master_detail>.<parent code field>`.
 *
 * The pointer is picked from the object's own record-currency code fields —
 * `text` fields declaring `valueDomain: 'iso_4217_currency'`, the only fields
 * the spec accepts there — or from those of a parent reached through one of
 * the object's `master_detail` fields; and "Create currency field" writes one such field
 * with explicit metadata and points at it, so the author never has to know the
 * convention to get a valid declaration. Nothing here guesses a code or a
 * pointer: an unpicked pointer stays absent and the spec's own refusal says so
 * on save.
 *
 * A stored `record`-mode amount may also declare `homeAmount` (ADR-0144 D5):
 * the home field, document date and rate field the engine writes the amount's
 * home-currency conversion into. The three pickers list what the spec's object
 * judge accepts; the judge stays the authority, and the tests hold every
 * offered pick to it by parsing the object. The spec takes the three pointers
 * together or none, so a pick that leaves one or two set is held here and
 * never committed (the autosave would send what the server refuses); one
 * inline hint names the pointers still to pick.
 *
 * A complete `homeAmount` may also declare `rateFrom`, `<lookup>.<amount>`: a
 * record that reverses or corrects another takes over the rate that one
 * stored. Its picker appears once the three pointers are set, and asks the
 * spec's own refusals which pairs to offer.
 *
 * In every mode, `maxDecimals` says what an amount with more decimals than its
 * currency has gets (objectstack#48129). It is about the amount and not about
 * where its currency comes from, so no edit of the other keys drops it.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { homeAmountRateFromAmountError, homeAmountRateFromLookupError } from '@objectstack/spec/data';
import { Plus } from 'lucide-react';
import { InspectorSelectField, InspectorTextField } from './_shared.js';
import { readFields, type FieldEntry } from '../previews/object-fields-io.js';
import { useMetadataClient } from '../useMetadata.js';

/** The record-currency code field's value domain (ADR-0144 D2). */
export const CURRENCY_CODE_VALUE_DOMAIN = 'iso_4217_currency';

/** The naming convention for a record-currency code field (guidance, never a contract — ADR-0144 D8 rule 2). */
export const CURRENCY_CODE_FIELD_NAME = 'currency_code';

export type CurrencyMode = 'dynamic' | 'fixed' | 'record';

/** `homeAmount` as authored: each pointer absent until picked (the spec refuses a partial one on save). */
export interface HomeAmountDraft {
  field?: string;
  rateDate?: string;
  rateField?: string;
  /** Optional: `LOOKUP.AMOUNT`, the amount whose stored rate is taken over while the lookup is filled. */
  rateFrom?: string;
}

/** The three pointers a `homeAmount` needs. */
type HomeAmountPointer = 'field' | 'rateDate' | 'rateField';

export interface CurrencyConfigDraft {
  currencyMode?: CurrencyMode;
  defaultCurrency?: string;
  currencyField?: string;
  homeAmount?: HomeAmountDraft;
  /** Absent: not declared, which is a third answer and not a default of one of the two. */
  maxDecimals?: MaxDecimals;
}

export type MaxDecimals = 'currency' | 'any';

/** The `maxDecimals` of `config`, to carry into a config built anew; no key when it declares none. */
const maxDecimalsOf = (config: CurrencyConfigDraft | undefined): Pick<CurrencyConfigDraft, 'maxDecimals'> =>
  config?.maxDecimals ? { maxDecimals: config.maxDecimals } : {};

/** The fields each required `homeAmount` pointer may name, from {@link homeAmountCandidates}. */
export interface HomeAmountCandidates {
  field: string[];
  rateDate: string[];
  rateField: string[];
}

/** The required `homeAmount` pointers, in the editor's order. */
const HOME_AMOUNT_POINTERS = ['field', 'rateDate', 'rateField'] as const;

/** The label key of each required `homeAmount` pointer's picker. */
const HOME_AMOUNT_POINTER_LABELS: Record<HomeAmountPointer, string> = {
  field: 'designer.field.currency.homeField',
  rateDate: 'designer.field.currency.rateDate',
  rateField: 'designer.field.currency.rateField',
};

/** The required pointers of `home` not set yet, in the editor's order. */
function missingHomeAmountPointers(home: HomeAmountDraft | undefined): HomeAmountPointer[] {
  return HOME_AMOUNT_POINTERS.filter((key) => !home?.[key]);
}

/** The scale an exchange rate carries; a rate field declaring less would show it rounded. */
const RATE_SCALE = 12;

/** Written by the engine alone: `readonly: true` and no `expression` (ADR-0144 D5). */
const isEngineWritten = (def: Record<string, unknown> | undefined): boolean =>
  def?.readonly === true && def.expression === undefined;

const homeAmountOf = (def: Record<string, unknown> | undefined): HomeAmountDraft | undefined => {
  const config = def?.currencyConfig as CurrencyConfigDraft | undefined;
  return config?.currencyMode === 'record' && config.homeAmount && typeof config.homeAmount === 'object'
    ? config.homeAmount
    : undefined;
};

/**
 * The fields of `entries` each `homeAmount` pointer of the amount `self` may
 * name: a stored `dynamic` `currency` field no other amount stores its home
 * amount in; a `date` / `datetime` document date; a `number` rate field with
 * scale 12 or none, not shared with an amount in another code field, on
 * another document date or with another `rateFrom` lookup. The home and rate
 * fields are engine-written.
 */
export function homeAmountCandidates(entries: readonly FieldEntry[], self: string): HomeAmountCandidates {
  const own = entries.find((e) => e.name === self)?.def;
  const ownConfig = own?.currencyConfig as CurrencyConfigDraft | undefined;
  const others = entries.filter((e) => e.name !== self && homeAmountOf(e.def));
  const homeTaken = new Set(others.map((e) => homeAmountOf(e.def)!.field));
  const rateDate = ownConfig?.homeAmount?.rateDate;
  const rateFromLookup = (home: HomeAmountDraft | undefined) => home?.rateFrom?.split('.')[0];
  const rateTaken = new Set(
    others
      .filter((e) => {
        const config = e.def.currencyConfig as CurrencyConfigDraft;
        return (
          config.currencyField !== ownConfig?.currencyField ||
          config.homeAmount!.rateDate !== rateDate ||
          rateFromLookup(config.homeAmount) !== rateFromLookup(ownConfig?.homeAmount)
        );
      })
      .map((e) => homeAmountOf(e.def)!.rateField),
  );
  const rest = entries.filter((e) => e.name !== self);
  return {
    field: rest
      .filter((e) => e.def.type === 'currency' && isEngineWritten(e.def) && !homeTaken.has(e.name))
      .filter((e) => ((e.def.currencyConfig as CurrencyConfigDraft | undefined)?.currencyMode ?? 'dynamic') === 'dynamic')
      .map((e) => e.name),
    rateDate: rest.filter((e) => e.def.type === 'date' || e.def.type === 'datetime').map((e) => e.name),
    rateField: rest
      .filter((e) => e.def.type === 'number' && isEngineWritten(e.def) && !rateTaken.has(e.name))
      .filter((e) => typeof e.def.scale !== 'number' || e.def.scale >= RATE_SCALE)
      .map((e) => e.name),
  };
}

const fieldMapOf = (entries: readonly FieldEntry[]): Record<string, unknown> =>
  Object.fromEntries(entries.map((e) => [e.name, e.def]));

/**
 * The lookups of `entries` a `rateFrom` of the amount `self` may start at, each
 * with the object it references: single-valued, with `deleteBehavior:
 * 'restrict'`, as `homeAmountRateFromLookupError` judges them.
 */
export function rateFromLookups(entries: readonly FieldEntry[], self: string): MasterDetailParent[] {
  const fields = fieldMapOf(entries);
  return entries
    .filter((e) => homeAmountRateFromLookupError({ object: '', field: self, via: e.name, amount: '' }, fields) === undefined)
    .map((e) => ({ via: e.name, reference: e.def.reference as string }));
}

/**
 * The `<lookup>.<amount>` pairs a `rateFrom` of the amount `self` may name: one
 * per amount of each looked-up object in `targetFields` (keyed by object name)
 * that stores a rate, as `homeAmountRateFromAmountError` judges them. An object
 * not read yet offers nothing.
 */
export function rateFromCandidates(
  entries: readonly FieldEntry[],
  self: string,
  targetFields: Readonly<Record<string, readonly FieldEntry[]>>,
): string[] {
  // The judge holds an amount to those declared before it (two that store their
  // rate in one column take it from one column); last, `self` is held to all.
  const own = entries.filter((e) => e.name === self);
  const fields = fieldMapOf([...entries.filter((e) => e.name !== self), ...own]);
  return rateFromLookups(entries, self).flatMap(({ via, reference }) => {
    const target = targetFields[reference] ?? [];
    const targetMap = fieldMapOf(target);
    return target
      .filter((e) => homeAmountRateFromAmountError({ object: '', field: self, via, amount: e.name }, fields, reference, targetMap) === undefined)
      .map((e) => `${via}.${e.name}`);
  });
}

/**
 * `config` with one `homeAmount` pointer set, or deleted when `value` is
 * empty; `homeAmount` itself, an optional `rateFrom` included, is deleted once
 * no required pointer is left.
 */
export function setHomeAmountPointer(
  config: CurrencyConfigDraft,
  key: keyof HomeAmountDraft,
  value: string,
): CurrencyConfigDraft {
  const { homeAmount, ...rest } = config;
  const next: HomeAmountDraft = { ...homeAmount };
  if (value) next[key] = value;
  else delete next[key];
  return missingHomeAmountPointers(next).length < HOME_AMOUNT_POINTERS.length ? { ...rest, homeAmount: next } : rest;
}

/** Whether a field def is a record-currency code field: `text` + the ISO 4217 domain. */
export function isCurrencyCodeFieldDef(def: Record<string, unknown> | undefined): boolean {
  return def?.type === 'text' && def.valueDomain === CURRENCY_CODE_VALUE_DOMAIN;
}

/** The fields of `entries` (other than `self`) a `record`-mode pointer may name. */
export function currencyCodeFieldCandidates(entries: readonly FieldEntry[], self: string): string[] {
  return entries.filter((e) => e.name !== self && isCurrencyCodeFieldDef(e.def)).map((e) => e.name);
}

/** A relation field of this object and the object it names. */
export interface MasterDetailParent {
  via: string;
  reference: string;
}

/**
 * The `master_detail` fields of `entries` (other than `self`) with the parent
 * object each names: the relations a `record`-mode pointer may follow to the
 * parent's code field (ADR-0144 D2 as amended, `MASTER_DETAIL.CODE`). A
 * `lookup` is not one; only a master-detail child takes its parent's currency.
 */
export function masterDetailParents(entries: readonly FieldEntry[], self: string): MasterDetailParent[] {
  return entries.flatMap((e) =>
    e.name !== self && e.def.type === 'master_detail' && typeof e.def.reference === 'string' && e.def.reference
      ? [{ via: e.name, reference: e.def.reference }]
      : [],
  );
}

/**
 * The parent paths a `record`-mode pointer may name, `<master_detail>.<code
 * field>`, one per code field of each parent in `parentFields` (keyed by
 * object name). A parent not read yet offers nothing.
 */
export function parentCurrencyCodeFieldCandidates(
  parents: readonly MasterDetailParent[],
  parentFields: Readonly<Record<string, readonly FieldEntry[]>>,
): string[] {
  return parents.flatMap(({ via, reference }) =>
    (parentFields[reference] ?? []).filter((e) => isCurrencyCodeFieldDef(e.def)).map((e) => `${via}.${e.name}`),
  );
}

/**
 * The fields of the objects `names`, keyed by object name, each read once
 * (draft-overlaid, as every Studio picker reads an object). An object is absent
 * while it is unread and where its read failed.
 */
function useFieldsOfObjects(names: readonly string[]): Readonly<Record<string, readonly FieldEntry[]>> {
  const client = useMetadataClient();
  const references = [...new Set(names)].sort().join('\u0000');
  const [fieldsOf, setFieldsOf] = React.useState<Readonly<Record<string, readonly FieldEntry[]>>>({});
  React.useEffect(() => {
    if (!references) return;
    let cancelled = false;
    for (const reference of references.split('\u0000')) {
      client
        .withPreviewDrafts(true)
        .get<Record<string, unknown>>('object', reference)
        .then((obj) => {
          if (cancelled || !obj) return;
          const read = readFields((obj as { fields?: unknown }).fields).entries;
          setFieldsOf((prev) => ({ ...prev, [reference]: read }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [client, references]);
  return fieldsOf;
}

/** The segment before the dot of a stored `<relation>.<field>` pointer. */
const relationOf = (stored: string | undefined): string | undefined =>
  stored && stored.indexOf('.') > 0 ? stored.slice(0, stored.indexOf('.')) : undefined;

/**
 * Every pointer the `record`-mode picker of `self` offers: this object's own
 * code fields, then the parent code fields reached through its `master_detail`
 * fields, read from each parent object (draft-overlaid, as every Studio picker
 * reads an object). A stored parent path through one of those relations is
 * kept while its parent is unread or the read failed, so it reads as the
 * author's pick rather than as missing; once the parent is read, a path to a
 * field it does not have is left out and reads as not found.
 */
export function useCurrencyCodeFieldCandidates(entries: readonly FieldEntry[], self: string, stored?: string): string[] {
  const parents = masterDetailParents(entries, self);
  const parentFields = useFieldsOfObjects(parents.map((p) => p.reference));
  const own = currencyCodeFieldCandidates(entries, self);
  const viaParent = parentCurrencyCodeFieldCandidates(parents, parentFields);
  const out = [...own, ...viaParent];
  const via = relationOf(stored);
  if (stored && via && !out.includes(stored)) {
    const parent = parents.find((p) => p.via === via);
    if (parent && !parentFields[parent.reference]) out.push(stored);
  }
  return out;
}

/**
 * The pairs the `rateFrom` picker of `self` offers, for the `homeAmount` on
 * screen: {@link rateFromCandidates} over the looked-up objects. A lookup of
 * this object itself (`objectName`) is read from `entries`, unsaved edits
 * included. A stored pair is kept while its object is unread, as
 * {@link useCurrencyCodeFieldCandidates} keeps a parent path.
 */
export function useRateFromCandidates(
  entries: readonly FieldEntry[],
  self: string,
  objectName: string | undefined,
): (home: HomeAmountDraft | undefined) => string[] {
  const lookups = rateFromLookups(entries, self);
  const read = useFieldsOfObjects(lookups.map((l) => l.reference).filter((name) => name !== objectName));
  return (home) => {
    const onScreen = withHomeAmount(entries, self, home);
    const targetFields = objectName ? { ...read, [objectName]: onScreen } : read;
    const out = rateFromCandidates(onScreen, self, targetFields);
    const lookup = lookups.find((l) => l.via === relationOf(home?.rateFrom));
    if (home?.rateFrom && lookup && !targetFields[lookup.reference]) out.push(home.rateFrom);
    return out;
  };
}

/** `entries` with the `homeAmount` of the amount `self` replaced by the one on screen. */
function withHomeAmount(entries: readonly FieldEntry[], self: string, home: HomeAmountDraft | undefined): FieldEntry[] {
  return entries.map((e) =>
    e.name === self ? { ...e, def: { ...e.def, currencyConfig: { ...(e.def.currencyConfig as object), homeAmount: home } } } : e,
  );
}

/** `currency_code`, or `currency_code_2`, `_3`, … when the name is taken. */
export function nextCurrencyCodeFieldName(entries: readonly FieldEntry[]): string {
  const taken = new Set(entries.map((e) => e.name));
  if (!taken.has(CURRENCY_CODE_FIELD_NAME)) return CURRENCY_CODE_FIELD_NAME;
  let n = 2;
  while (taken.has(`${CURRENCY_CODE_FIELD_NAME}_${n}`)) n += 1;
  return `${CURRENCY_CODE_FIELD_NAME}_${n}`;
}

/**
 * The config a mode switch writes. Each mode keeps only the keys it reads, so
 * the spec's own pairing rule holds by construction: `currencyField` exists
 * only under `record`, and `defaultCurrency` is carried only under `fixed`. A
 * key the author already wrote for the target mode is kept; none is invented.
 * `maxDecimals` belongs to every mode, so it is always kept.
 */
export function switchCurrencyMode(prev: CurrencyConfigDraft | undefined, mode: CurrencyMode): CurrencyConfigDraft {
  if (mode === 'fixed') {
    return { currencyMode: 'fixed', ...(prev?.defaultCurrency ? { defaultCurrency: prev.defaultCurrency } : {}), ...maxDecimalsOf(prev) };
  }
  if (mode === 'record') {
    return {
      currencyMode: 'record',
      ...(prev?.currencyField ? { currencyField: prev.currencyField } : {}),
      // `homeAmount` is read only under `record`, so only a record config carries one over.
      ...(prev?.currencyMode === 'record' && prev.homeAmount ? { homeAmount: prev.homeAmount } : {}),
      ...maxDecimalsOf(prev),
    };
  }
  return { currencyMode: 'dynamic', ...maxDecimalsOf(prev) };
}

/** The config "Create currency field" writes: `record`, pointing at the field it creates. */
export function pointAtCurrencyCodeField(prev: CurrencyConfigDraft | undefined, codeField: string): CurrencyConfigDraft {
  return { currencyMode: 'record', currencyField: codeField, ...maxDecimalsOf(prev) };
}

/**
 * The explicit metadata "Create currency field" writes: a required `text`
 * field in the ISO 4217 domain. Required because a record-mode amount without
 * a code has no currency, and the server refuses a blank code at write.
 */
export function newCurrencyCodeFieldDef(label: string): Record<string, unknown> {
  return { type: 'text', label, valueDomain: CURRENCY_CODE_VALUE_DOMAIN, required: true };
}

export function CurrencyConfigField({
  config,
  candidates,
  homeCandidates,
  homeCandidatesFor,
  rateFromFor,
  limitsDecimals,
  onCommit,
  onCreateCodeField,
  labelFor = (pointer) => pointer,
  disabled,
  tr,
}: {
  config: CurrencyConfigDraft | undefined;
  /** {@link useCurrencyCodeFieldCandidates} of the object this field belongs to. */
  candidates: readonly string[];
  /**
   * {@link homeAmountCandidates} of the object; absent where `homeAmount` is
   * refused (a `formula` amount, never written, is never converted at write).
   */
  homeCandidates?: HomeAmountCandidates;
  /**
   * The candidates judged against the `homeAmount` on screen, held picks
   * included: the rate field a pick offers depends on the document date
   * picked beside it. Absent, `homeCandidates` is used as it stands.
   */
  homeCandidatesFor?: (home: HomeAmountDraft | undefined) => HomeAmountCandidates;
  /** The `rateFrom` pairs for the `homeAmount` on screen; absent, the picker is not drawn. */
  rateFromFor?: (home: HomeAmountDraft | undefined) => string[];
  /**
   * The field takes a `maxDecimals`: the spec refuses the key where the server
   * computes the amount (a `formula`, a field with an `expression`).
   */
  limitsDecimals?: boolean;
  /** Write the whole config. */
  onCommit: (next: CurrencyConfigDraft) => void;
  /** Append a record-currency code field and point this amount at it, in one write. */
  onCreateCodeField: () => void;
  /** What a pointer a picker offers is called; absent, its API name. */
  labelFor?: (pointer: string) => string;
  disabled?: boolean;
  tr: (key: string) => string;
}) {
  const mode: CurrencyMode = config?.currencyMode ?? 'dynamic';
  const pointer = config?.currencyField;
  // A partial `homeAmount` lives here until it is complete or empty. It is
  // stamped with the committed `homeAmount` it was picked against, so a change
  // to that from elsewhere (a reload, an undo) ends the hold rather than
  // being overridden by it.
  const committedHome = JSON.stringify(config?.homeAmount ?? {});
  const [heldHome, setHeldHome] = React.useState<{ against: string; home: HomeAmountDraft } | null>(null);
  const home = heldHome && heldHome.against === committedHome ? heldHome.home : config?.homeAmount;
  const missing = missingHomeAmountPointers(home);
  const partial = missing.length > 0 && missing.length < HOME_AMOUNT_POINTERS.length;
  const offered = homeCandidates && (homeCandidatesFor ? homeCandidatesFor(home) : homeCandidates);
  const pickHomePointer = (key: keyof HomeAmountDraft, value: string) => {
    const next = setHomeAmountPointer({ ...(config ?? { currencyMode: 'record' }), homeAmount: home }, key, value);
    const left = missingHomeAmountPointers(next.homeAmount).length;
    if (left > 0 && left < HOME_AMOUNT_POINTERS.length) {
      setHeldHome({ against: committedHome, home: next.homeAmount! });
      return;
    }
    setHeldHome(null);
    onCommit(next);
  };
  return (
    <div className="space-y-2" data-testid="currency-config-field">
      <InspectorSelectField
        label={tr('designer.field.currency.mode')}
        value={mode}
        options={[
          { value: 'dynamic', label: tr('designer.field.currency.modeDynamic') },
          { value: 'fixed', label: tr('designer.field.currency.modeFixed') },
          { value: 'record', label: tr('designer.field.currency.modeRecord') },
        ]}
        onCommit={(v) => onCommit(switchCurrencyMode(config, v as CurrencyMode))}
        disabled={disabled}
      />
      {mode === 'fixed' && (
        <InspectorTextField
          label={tr('designer.field.currency.defaultCurrency')}
          value={config?.defaultCurrency ?? ''}
          // A three-letter code, written upper-case as ISO 4217 spells it.
          onCommit={(v) => {
            const code = v.trim().toUpperCase();
            onCommit({ currencyMode: 'fixed', ...(code ? { defaultCurrency: code } : {}), ...maxDecimalsOf(config) });
          }}
          placeholder="USD"
          disabled={disabled}
        />
      )}
      {mode === 'record' && (
        <>
          <InspectorSelectField
            label={tr('designer.field.currency.currencyField')}
            value={pointer ?? ''}
            options={[
              { value: '', label: tr('designer.field.currency.currencyFieldNone') },
              ...candidates.map((name) => ({ value: name, label: labelFor(name) })),
            ]}
            // Unpicking DELETES the pointer: the spec refuses a `record` config
            // without one on save, which is the honest answer, rather than a
            // pointer at a field the author never chose.
            // Re-picking the code field keeps an authored `homeAmount`: it
            // names other fields, which the new pointer does not move.
            onCommit={(v) =>
              onCommit({
                currencyMode: 'record',
                ...(v ? { currencyField: v } : {}),
                ...(config?.homeAmount ? { homeAmount: config.homeAmount } : {}),
                ...maxDecimalsOf(config),
              })
            }
            required
            disabled={disabled}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCreateCodeField}
            disabled={disabled}
            data-testid="currency-config-create-code-field"
          >
            <Plus className="me-1 h-3.5 w-3.5" />
            {tr('designer.field.currency.createCodeField')}
          </Button>
          <p className="text-xs text-muted-foreground">{tr('designer.field.currency.recordHint')}</p>
          {offered && (
            <div className="space-y-2 pt-2" data-testid="currency-config-home-amount">
              <p className="text-xs font-medium">{tr('designer.field.currency.homeAmount')}</p>
              {(
                [
                  ['field', 'homeField', 'homeFieldNone'],
                  ['rateDate', 'rateDate', 'rateDateNone'],
                  ['rateField', 'rateField', 'rateFieldNone'],
                ] as const
              ).map(([key, label, none]) => (
                <InspectorSelectField
                  key={key}
                  label={tr(`designer.field.currency.${label}`)}
                  value={home?.[key] ?? ''}
                  options={[
                    { value: '', label: tr(`designer.field.currency.${none}`) },
                    ...offered[key].map((name) => ({ value: name, label: labelFor(name) })),
                  ]}
                  onCommit={(v) => pickHomePointer(key, v)}
                  disabled={disabled}
                />
              ))}
              {partial && (
                <p className="text-xs text-amber-700 dark:text-amber-400" role="status" data-testid="currency-config-home-amount-held">
                  {tr('designer.field.currency.homeAmountHeld').replace(
                    '{missing}',
                    missing.map((key) => tr(HOME_AMOUNT_POINTER_LABELS[key])).join(', '),
                  )}
                </p>
              )}
              <p className="text-xs text-muted-foreground">{tr('designer.field.currency.homeAmountHint')}</p>
              {rateFromFor && home && (missing.length === 0 || home.rateFrom) && (
                <>
                  <InspectorSelectField
                    label={tr('designer.field.currency.rateFrom')}
                    value={home.rateFrom ?? ''}
                    options={[
                      { value: '', label: tr('designer.field.currency.rateFromNone') },
                      ...rateFromFor(home).map((path) => ({ value: path, label: labelFor(path) })),
                    ]}
                    onCommit={(v) => pickHomePointer('rateFrom', v)}
                    disabled={disabled}
                  />
                  <p className="text-xs text-muted-foreground">{tr('designer.field.currency.rateFromHint')}</p>
                </>
              )}
            </div>
          )}
        </>
      )}
      {/* One already written is shown where it is refused too, so it can be taken off. */}
      {(limitsDecimals || config?.maxDecimals) && (
        <>
          <InspectorSelectField
            label={tr('designer.field.currency.maxDecimals')}
            value={config?.maxDecimals ?? ''}
            options={[
              { value: '', label: tr('designer.field.currency.maxDecimalsNone') },
              { value: 'currency', label: tr('designer.field.currency.maxDecimalsCurrency') },
              { value: 'any', label: tr('designer.field.currency.maxDecimalsAny') },
            ]}
            onCommit={(v) => {
              const { maxDecimals: _maxDecimals, ...rest } = config ?? {};
              onCommit({ ...rest, currencyMode: mode, ...(v ? { maxDecimals: v as MaxDecimals } : {}) });
            }}
            disabled={disabled}
          />
          <p className="text-xs text-muted-foreground">{tr('designer.field.currency.maxDecimalsHint')}</p>
        </>
      )}
    </div>
  );
}

/**
 * objectstack#46635 — what the pickers call a pointer: the label of the field it
 * names, or starts at (`<relation>.<field>`), with the pointer itself beside it.
 */
function pointerLabel(entries: readonly FieldEntry[], pointer: string): string {
  const label = entries.find((e) => e.name === (relationOf(pointer) ?? pointer))?.def.label;
  return typeof label === 'string' && label && label !== pointer ? `${label} (${pointer})` : pointer;
}

/**
 * {@link CurrencyConfigField} for the field `self` of an object whose fields
 * are `entries`: the pointer picker offers {@link useCurrencyCodeFieldCandidates}.
 */
export function ObjectCurrencyConfigField({
  entries,
  self,
  objectName,
  ...rest
}: Omit<React.ComponentProps<typeof CurrencyConfigField>, 'candidates'> & {
  entries: readonly FieldEntry[];
  self: string;
  /** The object `entries` belong to, which a lookup may reference too. */
  objectName?: string;
}) {
  const candidates = useCurrencyCodeFieldCandidates(entries, self, rest.config?.currencyField);
  const homeCandidatesFor = (home: HomeAmountDraft | undefined) =>
    homeAmountCandidates(withHomeAmount(entries, self, home), self);
  // Only a `record` amount that may declare a `homeAmount` draws that picker, so only it reads the looked-up objects.
  const rateFromFor = useRateFromCandidates(rest.homeCandidates && rest.config?.currencyMode === 'record' ? entries : [], self, objectName);
  // Keyed by the field: a held partial `homeAmount` belongs to the field it was
  // picked on, never to the next field the inspector shows.
  return <CurrencyConfigField key={self} homeCandidatesFor={homeCandidatesFor} rateFromFor={rateFromFor} labelFor={(pointer) => pointerLabel(entries, pointer)} {...rest} candidates={candidates} />;
}
