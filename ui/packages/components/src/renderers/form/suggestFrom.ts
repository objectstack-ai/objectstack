/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `suggestFrom` — a field's value suggested on a record CREATE form from
 * another field of the same object, until the person edits it
 * (`@objectstack/spec`'s `FieldSchema.suggestFrom`; ruling A on
 * objectstack#39156, record 7382065140).
 *
 * Honoured HERE, inside the form renderer, the way `lookupAutofill` is
 * (renderer fork ruled B, record 7878869573): the renderer owns every value of
 * the form, sees every keystroke and holds the create/edit verdict, so the
 * suggestion is written with `form.setValue` as an edit of the record, and
 * "has the person edited it" is judged once, by the layer that sees the edits.
 * No host writes into the form and no `defaultValues` reset carries it, so
 * every create form this renderer draws honours the key, whatever host or
 * layout drew it (a page, a dialog or a drawer; simple, tabbed or wizard).
 *
 * The rules, each pinned by `suggestFrom.test.tsx`:
 *
 *  - CREATE forms only. A form the host handed `previousValues` (an edit) has
 *    no plan at all, so nothing is ever written there.
 *  - The declaration is read off the field's own metadata carrier
 *    (`field.field.suggestFrom`), the object field definition every
 *    object-bound host forwards; a target the form does not draw, or draws
 *    hidden, read-only or disabled, takes no suggestion.
 *  - The transform is the closed spec set: `slugify`, a Chinese source
 *    romanised first (`slugify(romanizeHan(text))`, the one implementation
 *    in `@object-ui/react` that Studio's create doors share, ruling Q1 = A,
 *    record 7865388791). A Chinese source waiting on the pinyin dictionary is
 *    derived again once it lands.
 *  - It stops at the person's first edit of the target: any change of the
 *    target's value this module did not write, outside a `defaultValues`
 *    reset and a lookup's opening fill, ends the suggestion for that target
 *    for the life of the form — clearing it included.
 *  - A value the form OPENED with (or a reset carried in) that is not the
 *    suggestion is the caller's, and is never overwritten.
 *  - It survives a wizard step boundary: the wizard reuses this one form and
 *    resets it to the answers so far at every boundary, so the edit record is
 *    kept on the form, not re-derived from the reset; a target drawn only on
 *    a later step is suggested from the source answered on an earlier one.
 *  - A bare `form.reset()` (cancel, `resetOnSubmit`) is a fresh record: the
 *    edit record starts over.
 */

import * as React from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import type { Field as SpecField } from '@objectstack/spec/data';
import type { FormField as FormFieldConfig } from '@object-ui/types';
import { romanizeHan, slugify, useHanRomanizer } from '@object-ui/react';

/** One target field of the form, suggested from one source field. */
export interface SuggestFromPlan {
  readonly target: string;
  readonly source: string;
}

type SuggestFromDeclaration = NonNullable<SpecField['suggestFrom']>;

/** The declaration on a form field's metadata carrier, or `undefined`. */
function declarationOf(f: FormFieldConfig): SuggestFromDeclaration | undefined {
  const carrier = (f as { field?: unknown }).field;
  if (carrier === null || typeof carrier !== 'object') return undefined;
  const decl = (carrier as { suggestFrom?: unknown }).suggestFrom;
  if (decl === null || typeof decl !== 'object') return undefined;
  const { field, transform } = decl as Partial<SuggestFromDeclaration>;
  if (typeof field !== 'string' || field === '' || transform !== 'slugify') return undefined;
  return decl as SuggestFromDeclaration;
}

/**
 * The plans a form draws: one per field that declares `suggestFrom` and that
 * the person can write on this form — drawn, not hidden, not read-only, not
 * disabled. The spec already refuses the key on a field that is not a
 * person-written `text` field (`refuseSuggestFromOnUnwritableField`); what is
 * judged here is this FORM's config, which the spec cannot see.
 */
export function suggestFromPlans(fields: readonly FormFieldConfig[]): SuggestFromPlan[] {
  const plans: SuggestFromPlan[] = [];
  for (const f of fields) {
    const name = (f as { name?: unknown })?.name;
    if (typeof name !== 'string' || name === '') continue;
    if (f.type === 'section-divider' || f.type === 'form-slot') continue;
    if (f.hidden || (f as { readonly?: unknown }).readonly === true || f.disabled === true) continue;
    const decl = declarationOf(f);
    if (!decl || decl.field === name) continue;
    plans.push({ target: name, source: decl.field });
  }
  return plans;
}

/** The suggestion for a source value: the `slugify` transform, Chinese romanised first. */
export function suggestionFor(source: unknown): string {
  if (typeof source !== 'string') return '';
  return slugify(romanizeHan(source));
}

const isEmptyText = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Equal as the person sees them: every empty spelling is one value. */
const sameValue = (a: unknown, b: unknown): boolean =>
  (isEmptyText(a) && isEmptyText(b)) || Object.is(a, b);

export interface UseSuggestFromArgs {
  /** The renderer's react-hook-form instance. */
  form: UseFormReturn<FieldValues>;
  /** The fields the renderer draws. */
  fields: readonly FormFieldConfig[];
  /** The renderer's create verdict: no `previousValues` from the host. */
  isCreateForm: boolean;
  /** The renderer's `defaultValues`: a change of it is a reset the edit record is re-read after. */
  defaultValues: unknown;
  /** The renderer's `defaultValues` reset window: the host's data landing, never an edit. */
  resetInFlightRef: React.RefObject<boolean>;
  /** The window of a lookup's opening fill (objectstack#37289): part of the opening values, never an edit. */
  openingFillInFlightRef: React.RefObject<boolean>;
}

/**
 * Honour every `suggestFrom` the form draws. Call ONCE from the form
 * renderer, below its `defaultValues` reset effect, so the re-read after a
 * reset runs in the same commit, after the reset.
 */
export function useSuggestFrom({
  form,
  fields,
  isCreateForm,
  defaultValues,
  resetInFlightRef,
  openingFillInFlightRef,
}: UseSuggestFromArgs): void {
  // Keyed on a primitive, not on the memoised `fields`, so a parent re-render
  // that rebuilds an equal field list does not re-subscribe.
  const plansKey = React.useMemo(() => {
    if (!isCreateForm) return '';
    const plans = suggestFromPlans(fields);
    return plans.length > 0 ? JSON.stringify(plans) : '';
  }, [fields, isCreateForm]);

  // The targets the person has edited: never suggested again on this form.
  // On the form, not on the subscription, so a wizard step boundary (a reset,
  // a different set of drawn fields) keeps it.
  const editedRef = React.useRef<Set<string>>(new Set());
  // The value this module last wrote per target.
  const suggestedRef = React.useRef<Map<string, string>>(new Map());
  // The window of this module's own write: its notification is not an edit.
  const writingRef = React.useRef(false);

  const plans = React.useMemo<SuggestFromPlan[]>(() => (plansKey ? JSON.parse(plansKey) : []), [plansKey]);

  /**
   * A target holding a value that is neither empty, nor what this module
   * wrote, nor the suggestion for its source's value is the caller's or the
   * person's: it is never overwritten.
   */
  const rebase = React.useCallback(() => {
    const values = form.getValues() as Record<string, unknown>;
    for (const { target, source } of plans) {
      if (editedRef.current.has(target)) continue;
      const current = values[target];
      if (isEmptyText(current)) continue;
      if (current === suggestedRef.current.get(target)) continue;
      if (current === suggestionFor(values[source])) continue;
      editedRef.current.add(target);
    }
  }, [form, plans]);

  /** Write each target not yet edited to the suggestion for its source's value. */
  const suggest = React.useCallback(() => {
    for (const { target, source } of plans) {
      if (editedRef.current.has(target)) continue;
      const next = suggestionFor(form.getValues(source));
      if (sameValue(form.getValues(target), next)) {
        suggestedRef.current.set(target, next);
        continue;
      }
      writingRef.current = true;
      try {
        // An edit of the record, exactly as the person's own: dirty, and a
        // target already showing an error is re-validated, so a filled
        // required field clears (the `onAutofill` writer's rule).
        form.setValue(target, next, {
          shouldDirty: true,
          shouldValidate: !!form.getFieldState(target).error,
        });
      } finally {
        writingRef.current = false;
      }
      suggestedRef.current.set(target, next);
    }
  }, [form, plans]);

  // The source's Chinese text loads the pinyin dictionary; when it lands,
  // every target not yet edited is derived again.
  const sourceTexts = plans
    .map(({ source }) => form.getValues(source) as unknown)
    .filter((v): v is string => typeof v === 'string');
  const romanizerVersion = useHanRomanizer(...sourceTexts);
  const seenRomanizerRef = React.useRef(romanizerVersion);
  React.useLayoutEffect(() => {
    if (seenRomanizerRef.current === romanizerVersion) return;
    seenRomanizerRef.current = romanizerVersion;
    suggest();
  }, [romanizerVersion, suggest]);

  // After a `defaultValues` reset (a wizard step boundary, a seeded create
  // form opening): keep the edit record, mark a value the reset carried that
  // is not the suggestion, then suggest for every target still followed —
  // a target first drawn on this step included.
  React.useLayoutEffect(() => {
    if (plans.length === 0) return;
    rebase();
    suggest();
  }, [defaultValues, plans, rebase, suggest]);

  React.useLayoutEffect(() => {
    if (plans.length === 0) return;
    const snapshot = (): Record<string, unknown> => {
      const values = form.getValues() as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const { target, source } of plans) {
        out[`t:${target}`] = values[target];
        out[`s:${source}`] = values[source];
      }
      return out;
    };
    let seen = snapshot();
    const subscription = form.watch((_values, info) => {
      const before = seen;
      const now = snapshot();
      seen = now;
      if (writingRef.current) return;
      // The host's data landing, or a lookup's opening fill, is no edit; the
      // effect above re-reads the form after a reset.
      if (resetInFlightRef.current || openingFillInFlightRef.current) return;
      // A whole-record replacement outside the reset window — the bare
      // `form.reset()` of cancel or `resetOnSubmit` — is a fresh record.
      if (!info?.name) {
        editedRef.current.clear();
        suggestedRef.current.clear();
        rebase();
        return;
      }
      // Any other change of a target is the person's edit of it.
      for (const { target } of plans) {
        if (!sameValue(before[`t:${target}`], now[`t:${target}`])) editedRef.current.add(target);
      }
      // A source moved: suggest again for every target still followed.
      const sourceMoved = plans.some(
        ({ target, source }) =>
          !editedRef.current.has(target) && !sameValue(before[`s:${source}`], now[`s:${source}`]),
      );
      if (!sourceMoved) return;
      suggest();
      seen = snapshot();
    });
    return () => subscription.unsubscribe();
  }, [form, plans, rebase, suggest, resetInFlightRef, openingFillInFlightRef]);
}
