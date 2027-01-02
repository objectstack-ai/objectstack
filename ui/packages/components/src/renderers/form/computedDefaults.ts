/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A create form's COMPUTED defaults (`defaultValue: { dialect: 'cel', … }`),
 * shown while the form is open and worked out again as the values they read
 * change (objectstack#44589).
 *
 * Two halves. The HOST knows the object, the acting user and what a save would
 * send, so it answers "what would the server store for the fields left out"
 * ({@link ComputedDefaultsSource}). This renderer holds the live values and
 * sees every change of them, so it decides which fields take an answer. A
 * field belongs to one of three:
 *
 * - **the form** — it holds the value this module last wrote. It is written
 *   again whenever the answer changes, and emptied when there is none.
 * - **somebody** — a person, a lookup pick or a rule changed it. It is never
 *   written again, also when it was emptied.
 * - **nobody** — it is empty and was never changed. It takes the answer once
 *   the form draws it.
 *
 * Invariants:
 *
 * - One pass per change. The host's answer never reads a value this module
 *   wrote, so writing it cannot change it, and defaults that read each other
 *   cannot loop.
 * - A written value joins the dirty baseline first: a form nobody touched
 *   closes without the discard prompt.
 * - A bare `form.reset()` (cancel, `resetOnSubmit`) is a fresh record: every
 *   field is nobody's again. A `defaultValues` reset (a wizard step boundary)
 *   is not: what a person changed stays theirs.
 * - A REQUIRED field whose default the form works out stays required: it opens
 *   filled, as with a fixed default, so one left empty was emptied by somebody
 *   and the save is refused (objectstack#47129). One it cannot work out is
 *   still the server's to fill.
 */

import * as React from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { isMissingForRequired } from '@object-ui/core';
import { hasOwn, isEmptyish, valuesEqualForDirty } from './formValueEquality';

/** What a host answers for the `form` it renders. */
export interface ComputedDefaultsSource {
  /** The fields that declare a computed default. */
  readonly fieldNames: ReadonlySet<string>;
  /**
   * The value the server would store in each field of {@link fieldNames} that
   * `values` leaves out. `values` are the form's, without those the form
   * filled itself. `null` is an answer: the server stores nothing either. A
   * field with no answer, which the server may still fill, is absent.
   */
  resolve(values: Record<string, unknown>): Record<string, unknown>;
  /**
   * Handed the form this source answers for. A host that puts the submitted
   * values over a record of its own asks it why a field is missing from them.
   */
  connect?(form: ComputedDefaultsForm): void;
}

/** What a form tells its host about its fields with a computed default. */
export interface ComputedDefaultsForm {
  /** Did somebody empty this field? Not so for a field the form never showed. */
  isEmptied(name: string): boolean;
}

/** What the computed defaults come to for the values a form holds. */
export interface ComputedDefaultOutcome {
  /** The fields whose default has a value, whether they hold it, another one or none. */
  readonly workedOut: ReadonlySet<string>;
  /** The fields whose default comes to nothing: left empty, a save stores nothing in them (objectstack#47726). */
  readonly comeToNothing: ReadonlySet<string>;
}

/**
 * The computed defaults of the `form` rendered below. A host slot, never
 * metadata. `null` computes nothing: a host that renders an edit or view form
 * provides `null`, so the form does not read the source of a form around it.
 */
export const ComputedDefaultsContext = React.createContext<ComputedDefaultsSource | null>(null);

/** Whose value each field with a computed default holds, on one form. */
export class ComputedDefaultLedger {
  /** The form's own fields, with the value it last wrote. */
  private readonly own = new Map<string, unknown>();
  /** The fields somebody changed. */
  private readonly held = new Set<string>();
  /** The last value seen per field: a change is judged against it. */
  private readonly seen = new Map<string, unknown>();
  /** The fields only this module put into the dirty baseline. */
  private readonly joined = new Set<string>();
  private readonly masked = new WeakMap<object, Map<string, Record<string, unknown>>>();
  private writing: string | undefined;

  /** Does the form own this field's value? */
  owns(name: string): boolean {
    return this.own.has(name);
  }

  isHeld(name: string): boolean {
    return this.held.has(name);
  }

  /** Is this field in the dirty baseline only because the form filled it? */
  joinedBaseline(name: string): boolean {
    return this.joined.has(name);
  }

  /** From now on the field is somebody's, whatever it holds. */
  hold(name: string): void {
    this.own.delete(name);
    this.held.add(name);
  }

  /** A change of `name` the form was notified of. Its own write is no change. */
  observe(name: string, value: unknown): void {
    if (this.writing === name) return;
    const before = this.seen.get(name);
    this.seen.set(name, value);
    if (!valuesEqualForDirty(before, value)) this.hold(name);
  }

  /** Re-read the form after a `defaultValues` reset. */
  rebase(names: ReadonlySet<string>, values: Record<string, unknown>): void {
    this.joined.clear();
    for (const name of names) {
      const value = values[name];
      // A held value the reset withdrew is nobody's again.
      if (this.held.has(name) && isEmptyish(value) && !valuesEqualForDirty(this.seen.get(name), value)) {
        this.held.delete(name);
      }
      // A value the reset replaced is the caller's; one it dropped is filled anew.
      if (this.own.has(name) && !valuesEqualForDirty(this.own.get(name), value)) this.own.delete(name);
      this.seen.set(name, value);
    }
  }

  /** A fresh record: nothing was filled and nobody changed anything. */
  forget(): string[] {
    const joined = [...this.joined];
    this.own.clear();
    this.held.clear();
    this.seen.clear();
    this.joined.clear();
    return joined;
  }

  /** Write `value` as the form's own, through `write`. */
  fill(name: string, value: unknown, addsToBaseline: boolean, write: () => void): void {
    const outer = this.writing;
    this.writing = name;
    this.own.set(name, value);
    this.seen.set(name, value);
    if (addsToBaseline) this.joined.add(name);
    try {
      write();
    } finally {
      this.writing = outer;
    }
  }

  /**
   * `record` with the form's own values among `names` read as empty, for a
   * reader that fills only empty fields (a lookup pick). `record` itself when
   * there is none; otherwise one object per record and set of names, so a
   * widget's memo keyed on it holds.
   */
  withoutOwn(record: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
    const mine = names.filter((name) => this.own.has(name));
    if (mine.length === 0) return record;
    let perNames = this.masked.get(record);
    if (!perNames) this.masked.set(record, (perNames = new Map()));
    const key = JSON.stringify(mine);
    let out = perNames.get(key);
    if (!out) {
      out = { ...record };
      for (const name of mine) out[name] = null;
      perNames.set(key, out);
    }
    return out;
  }
}

const NO_OUTCOME: ComputedDefaultOutcome = { workedOut: new Set(), comeToNothing: new Set() };

const sameNames = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((name) => b.has(name));

/** The outcome of one form's defaults: read by its rules, written by {@link useComputedDefaults}. */
export function useComputedDefaultOutcome() {
  return React.useState(NO_OUTCOME);
}

/**
 * The outcome for the values `given`. A default is not answered for a field
 * that holds a value, so that field is asked for as if it were left out.
 */
function outcomeOf(
  source: ComputedDefaultsSource,
  given: Record<string, unknown>,
  answers: Record<string, unknown>,
): ComputedDefaultOutcome {
  const workedOut = new Set<string>();
  const comeToNothing = new Set<string>();
  for (const name of source.fieldNames) {
    let own = answers;
    if (!isEmptyish(given[name])) {
      const { [name]: _held, ...others } = given;
      own = source.resolve(others);
    }
    if (!hasOwn(own, name)) continue;
    (isMissingForRequired(own[name]) ? comeToNothing : workedOut).add(name);
  }
  return { workedOut, comeToNothing };
}

/** The ledger of one form instance. */
export function useComputedDefaultLedger(): ComputedDefaultLedger {
  const ref = React.useRef<ComputedDefaultLedger | null>(null);
  return (ref.current ??= new ComputedDefaultLedger());
}

/** The fields of the edited record that `lookupFilters` read, through `{ $record: 'path' }`. */
function recordFieldsRead(filters: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof filters !== 'object' || filters === null) return out;
  for (const [key, value] of Object.entries(filters)) {
    if (key === '$record' && typeof value === 'string') out.add(value.split('.')[0]);
    else recordFieldsRead(value, out);
  }
  return out;
}

/**
 * The fields a lookup's declared `lookupAutofill` may fill, except one that its
 * own `dependsOn` or `lookupFilters` read: that one scopes its candidates and
 * must stay visible.
 */
export function pickTargetsOf(
  field: { lookupAutofill?: unknown; dependsOn?: unknown; lookupFilters?: unknown } | null | undefined,
): string[] {
  const pairs = field?.lookupAutofill;
  if (!Array.isArray(pairs)) return [];
  const parents = JSON.stringify(field?.dependsOn ?? null);
  const filtersRead = recordFieldsRead(field?.lookupFilters);
  return pairs
    .map((pair) => (pair as { target?: unknown } | null)?.target)
    .filter(
      (target): target is string =>
        typeof target === 'string' && !parents.includes(JSON.stringify(target)) && !filtersRead.has(target),
    );
}

export interface UseComputedDefaultsArgs {
  form: UseFormReturn<FieldValues>;
  ledger: ComputedDefaultLedger;
  /** The live values, as the renderer watches them. */
  watched: Record<string, unknown>;
  /** The fields the form shows by their static config, and those a rule hides right now. */
  shownFieldNames: ReadonlySet<string>;
  hiddenFieldNames: ReadonlySet<string>;
  /** The renderer's `defaultValues`: a change of it is a reset. */
  defaultValues: Record<string, unknown> | undefined;
  baselineRef: React.RefObject<Record<string, unknown>>;
  resetInFlightRef: React.RefObject<boolean>;
  openingFillInFlightRef: React.RefObject<boolean>;
  setOutcome: React.Dispatch<React.SetStateAction<ComputedDefaultOutcome>>;
}

function keyOf(value: unknown): string {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return String(Date.now());
  }
}

/**
 * Show the host's computed defaults on this form. Call ONCE from the form
 * renderer, below its `defaultValues` reset effect, so a fill lands in the
 * same commit, after the reset, and above its dirty watcher, which must read
 * the baseline after this module put it right.
 */
export function useComputedDefaults({
  form,
  ledger,
  watched,
  shownFieldNames,
  hiddenFieldNames,
  defaultValues,
  baselineRef,
  resetInFlightRef,
  openingFillInFlightRef,
  setOutcome,
}: UseComputedDefaultsArgs): void {
  const source = React.useContext(ComputedDefaultsContext);
  const defaultValuesRef = React.useRef(defaultValues);
  defaultValuesRef.current = defaultValues;
  const defaultsKey = source ? keyOf(defaultValues) : '';
  const watchedKey = source ? keyOf(watched) : '';
  const rebasedKeyRef = React.useRef<string | undefined>(undefined);
  // Counts bare resets: the values may read the same after one, and the
  // fields are to be filled anew all the same.
  const [records, setRecords] = React.useState(0);

  React.useLayoutEffect(() => {
    source?.connect?.({ isEmptied: (name) => ledger.isHeld(name) && isEmptyish(form.getValues(name)) });
  }, [form, source, ledger]);

  React.useLayoutEffect(() => {
    if (!source) return;
    if (rebasedKeyRef.current === undefined) {
      rebasedKeyRef.current = defaultsKey;
      ledger.rebase(source.fieldNames, form.getValues() as Record<string, unknown>);
    }
    const subscription = form.watch((_values, info) => {
      // The host's own values landing; the effect below re-reads the form.
      if (resetInFlightRef.current) return;
      if (info?.name) {
        if (source.fieldNames.has(info.name)) ledger.observe(info.name, form.getValues(info.name));
        return;
      }
      const baseline = { ...baselineRef.current };
      const opening = (defaultValuesRef.current ?? {}) as Record<string, unknown>;
      for (const name of ledger.forget()) {
        if (hasOwn(opening, name)) baseline[name] = opening[name];
        else delete baseline[name];
      }
      baselineRef.current = baseline;
      ledger.rebase(source.fieldNames, form.getValues() as Record<string, unknown>);
      setRecords((n) => n + 1);
    });
    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, source, ledger]);

  React.useLayoutEffect(() => {
    if (!source) return;
    if (rebasedKeyRef.current !== defaultsKey) {
      rebasedKeyRef.current = defaultsKey;
      ledger.rebase(source.fieldNames, form.getValues() as Record<string, unknown>);
    }
    const values = form.getValues() as Record<string, unknown>;
    const given = { ...values };
    for (const name of source.fieldNames) if (ledger.owns(name)) delete given[name];
    const answers = source.resolve(given);
    const outcome = outcomeOf(source, given, answers);
    // The same outcome is kept, so an unchanged answer draws nothing again.
    setOutcome((was) =>
      sameNames(was.workedOut, outcome.workedOut) && sameNames(was.comeToNothing, outcome.comeToNothing) ? was : outcome,
    );

    for (const name of source.fieldNames) {
      if (ledger.isHeld(name)) continue;
      const own = ledger.owns(name);
      if (!own && (!shownFieldNames.has(name) || hiddenFieldNames.has(name) || !isEmptyish(form.getValues(name)))) continue;
      const next = hasOwn(answers, name) ? answers[name] : null;
      if (valuesEqualForDirty(form.getValues(name), next)) continue;
      const addsToBaseline = !hasOwn(baselineRef.current, name);
      baselineRef.current = { ...baselineRef.current, [name]: next };
      // The first fill of a field is part of the opening values: it moves no
      // dependent lookup's parent. A later one is a change like any other.
      const outerFill = openingFillInFlightRef.current;
      openingFillInFlightRef.current = outerFill || !own;
      try {
        ledger.fill(name, next, addsToBaseline, () =>
          form.setValue(name, next, { shouldDirty: false, shouldValidate: !!form.getFieldState(name).error }),
        );
      } finally {
        openingFillInFlightRef.current = outerFill;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, ledger, form, defaultsKey, watchedKey, shownFieldNames, hiddenFieldNames, records]);
}
