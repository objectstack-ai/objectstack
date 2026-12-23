// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The picklist page's 「添加选项」 (ruling 7406020670, term 3): a customer adds
 * one value to an installed package's shared list. The form asks a label and
 * a value; the value must end in `__c`, asked here before anything is sent and
 * refused by the item's doors too. The write is `addPicklistExtensionOption`
 * (`picklistOptionSave.ts`): the base's paired `.custom` package, the list's
 * `picklist_extension` item, saved and published. A refusal the server sends
 * is shown as it was sent.
 */

import * as React from 'react';
import { Plus } from 'lucide-react';
import { formatMetadataError } from '@object-ui/data-objectstack';
import { EXTENSION_FIELD_SUFFIX } from '@objectstack/spec/browser-safe';
import { t as tr, tFormat } from '../i18n.js';
import { useMetadataClient } from '../useMetadata.js';
import { emitMetadataRefresh } from '../../../assistant/assistantBus.js';
import { ensureCustomizationPackage } from '../../studio-design/packages-io.js';
import {
  addOptionInputProblem,
  addPicklistExtensionOption,
  type AddedOption,
  type AddOptionInputProblem,
} from './picklistOptionSave.js';

const PROBLEM_KEY: Record<AddOptionInputProblem, string> = {
  labelRequired: 'engine.picklistPreview.addLabelRequired',
  valueRequired: 'engine.picklistPreview.addValueRequired',
  valueSuffix: 'engine.picklistPreview.addValueSuffix',
};

/** The value with the suffix appended once: the spelling the suffix sentence suggests. */
function suffixed(value: string): string {
  const v = value.trim();
  return v.endsWith(EXTENSION_FIELD_SUFFIX) ? v : `${v}${EXTENSION_FIELD_SUFFIX}`;
}

const INPUT =
  'h-7 w-full rounded border bg-background px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring';

export function PicklistAddOption({
  picklist,
  owner,
  locale,
  onAdded,
}: {
  picklist: string;
  /** The list's owning package: the base whose pair is written. */
  owner: string;
  locale?: string;
  onAdded: (added: AddedOption) => void;
}) {
  const client = useMetadataClient();
  const [open, setOpen] = React.useState(false);
  const [label, setLabel] = React.useState('');
  const [value, setValue] = React.useState('');
  const [touched, setTouched] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const labelId = React.useId();
  const valueId = React.useId();

  const problem = addOptionInputProblem({ label, value });
  // The suffix is said as soon as a value is typed; the two "required" lines wait for a submit.
  const shownProblem = problem === 'valueSuffix' || (touched && problem) ? problem : null;

  const reset = () => {
    setLabel('');
    setValue('');
    setTouched(false);
    setRefusal(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problem || saving) return;
    setSaving(true);
    setRefusal(null);
    try {
      const added = await addPicklistExtensionOption(
        { picklist, basePackageId: owner, option: { label, value } },
        {
          notWritable: tr('engine.picklistPreview.addNotWritable', locale),
          pendingDraft: tr('engine.picklistPreview.addPendingDraft', locale),
        },
        { ensureCustomization: ensureCustomizationPackage, client },
      );
      // objectstack#43258 — the pair's extension is live: the surface around
      // this page counts and marks it.
      emitMetadataRefresh();
      setDone(tFormat('engine.picklistPreview.added', locale, { label: label.trim(), value: value.trim() }));
      reset();
      setOpen(false);
      onAdded(added);
    } catch (err) {
      setRefusal(formatMetadataError(err));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setOpen(true);
          }}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:bg-muted"
        >
          <Plus className="h-3 w-3" /> {tr('engine.picklistPreview.addOption', locale)}
        </button>
        {done && (
          <p role="status" className="text-[11px] leading-snug text-emerald-700 dark:text-emerald-300">
            {done}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={tr('engine.picklistPreview.addOption', locale)}
      className="space-y-2 rounded border bg-muted/20 p-2"
      data-testid="picklist-add-option"
    >
      <p className="text-[11px] leading-snug text-muted-foreground">{tr('engine.picklistPreview.addOptionHint', locale)}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-0.5">
          <label htmlFor={labelId} className="text-[11px] font-medium">
            {tr('engine.picklistPreview.colLabel', locale)}
          </label>
          <input id={labelId} className={INPUT} value={label} onChange={(e) => setLabel(e.target.value)} disabled={saving} />
        </div>
        <div className="space-y-0.5">
          <label htmlFor={valueId} className="text-[11px] font-medium">
            {tr('engine.picklistPreview.colValue', locale)}
          </label>
          <input
            id={valueId}
            className={`${INPUT} font-mono`}
            value={value}
            placeholder={tr('engine.picklistPreview.addValuePlaceholder', locale)}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={shownProblem === 'valueSuffix' || shownProblem === 'valueRequired' ? true : undefined}
            disabled={saving}
          />
        </div>
      </div>
      {shownProblem && (
        <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-300" data-testid="picklist-add-option-problem">
          {tFormat(PROBLEM_KEY[shownProblem], locale, { example: suffixed(value) })}
        </p>
      )}
      {refusal && (
        <div role="alert" className="text-[11px] leading-snug text-destructive">
          <div>{tr('engine.picklistPreview.addFailed', locale)}</div>
          <div className="whitespace-pre-wrap break-words font-mono text-[10px]">{refusal}</div>
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={saving || (problem !== null && touched) || problem === 'valueSuffix'}
          className="inline-flex items-center rounded bg-primary px-2 py-0.5 text-[11px] text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {saving ? tr('engine.picklistPreview.addSaving', locale) : tr('engine.picklistPreview.addSubmit', locale)}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          disabled={saving}
          className="inline-flex items-center rounded border px-2 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50"
        >
          {tr('engine.picklistPreview.addCancel', locale)}
        </button>
      </div>
    </form>
  );
}
