/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The console's faces for the widget-hinted reference keys of
 * `@object-ui/fields` (objectui#12613). A textual field declaring
 * `widget: 'object-ref'`, `widget: 'recipient-picker'`, `widget: 'recipient-kind'`, `widget: 'queue-ref'`,
 * `widget: 'sharing-rule-ref'`, `widget: 'setting-ref'` or `widget: 'job-ref'`
 * resolves to that key
 * (`resolveCellRendererType`), and these name what the
 * stored value references instead of printing the api name — the Sharing Rules
 * list read `crm_account` and `sales_manager` where the edit form reads
 * "Account" and "Sales Manager".
 *
 * Loaded lazily by `./widget-ref-cell-renderers.tsx`; see `./refLabelDirectory.ts`
 * for where the labels come from and why the faces live in this package.
 */

import * as React from 'react';
import {
  FIELD_RECIPIENT_TYPE,
  QUEUE_RECIPIENT_TYPE,
  SelectCellRenderer,
  TextCellRenderer,
  UnresolvedReferenceMark,
  coerceToSafeValue,
  type CellRendererProps,
} from '@object-ui/fields';
import { EmptyValue, LazyIcon, cn } from '@object-ui/components';
import { isEmptyValue } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { ShieldAlert } from 'lucide-react';
import { servedObjectLabel } from '../../hooks/servedObjectLabel.js';
import { useFieldRefLabel, useJobRefLabel, useObjectRefLabel, useRecipientLabel, useSettingRefLabel, useSharingRuleLabel } from './refLabelDirectory.js';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../setup/positions/setupAccessWords.js';
import { choiceOfRow, isRecordUnitChoice, type RecordUnitChoice } from '../setup/sharing-rule-form/recipientChoice.js';
import { useRecipientObjectDenied } from './recipientObjectAccess.js';

/**
 * The stored value the directory could NOT name: raw and muted, never a blank,
 * in the shipped unresolved-reference presentation, so this state looks the
 * same here as on a lookup cell. Its tooltip is the stored value itself: the
 * lookup family's sentence names a RECORD, which an object or a position is not.
 */
function Unresolved({ text }: { text: string }) {
  return <UnresolvedReferenceMark raw={text} hint={text} />;
}

/**
 * `object-ref`: the object's icon and label, the label as the metadata store
 * serves it (already translated), the app bundle only when none is served,
 * with the same label as its tooltip, for a cut one: the api name is not on
 * screen beside a label (objectstack#45396).
 * The icon is drawn the way the console's navigation draws an object's —
 * `LazyIcon`, which falls back to the database glyph for an object that names
 * no icon (or one Lucide does not have).
 */
export function ObjectRefCellFace({ value, field }: CellRendererProps) {
  const ref = useObjectRefLabel(value);
  const { objectLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  if (ref.state === 'resolved' && typeof value === 'string') {
    const label = servedObjectLabel({ name: value, label: ref.label }, language, objectLabel, value);
    return (
      <span className="inline-flex max-w-full items-center gap-1.5" title={label}>
        <LazyIcon name={ref.icon} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" data-slot="object-ref-icon" />
        <span className="truncate">{label}</span>
      </span>
    );
  }
  if (ref.state === 'unresolved') return <Unresolved text={String(safe)} />;
  return <TextCellRenderer value={value} field={field} />;
}

/**
 * `recipient-picker`: the label of the user, team, business unit, position,
 * queue or user column the stored value names — the label the picker shows for
 * it.
 * Which of those it names is the row's `recipient_type`, so the face reads
 * `dependentValues`; without them it draws the stored text as the text cell
 * does.
 *
 * On a sharing grant to a named user (a record share, or a sharing rule) whose
 * user the access-explain door positively denies read on the shared object,
 * the face draws {@link RecipientNoObjectAccessMark} beside the name
 * (`./recipientObjectAccess.ts` says which rows ask and what counts). Any other
 * answer, or none, draws the face exactly as without it.
 *
 * A sharing rule by position that shares each record only within its company
 * says so after the name ({@link WithinRecordCompanyNote}): the name alone reads
 * as every holder of the position. Where the two do not fit side by side the
 * note goes on a line of its own, so it never costs the name.
 */
export function RecipientCellFace({ value, field, dependentValues }: CellRendererProps) {
  const ref = useRecipientLabel(value, dependentValues);
  const denied = useRecipientObjectDenied(value, dependentValues);
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  const face = ref.state === 'resolved'
    ? dependentValues?.recipient_type === 'unit_and_subordinates'
      ? <UnitAndBelow unit={ref.label} />
      : <NamedText text={ref.label} />
    : ref.state === 'unresolved'
      ? <Unresolved text={String(safe)} />
      : <TextCellRenderer value={value} field={field} />;
  const withinCompany = dependentValues?.recipient_type === 'position'
    && (dependentValues.within_record_company === true || dependentValues.within_record_company === 1);
  if (!denied && !withinCompany) return face;
  return (
    <span className={cn('inline-flex max-w-full items-center gap-x-1.5', withinCompany && 'flex-wrap')}>
      <span className="min-w-0 max-w-full truncate">{face}</span>
      {withinCompany && <WithinRecordCompanyNote />}
      {denied && <RecipientNoObjectAccessMark objectName={String(dependentValues?.object_name ?? '')} />}
    </span>
  );
}

const SHARING_RULE_OBJECT = 'sys_sharing_rule';
const WITHIN_RECORD_COMPANY = 'within_record_company';

/**
 * What a sharing rule's option adds to its recipient (objectstack#46271), in the
 * words of the option itself, so the list and the rule's form say the same.
 * Where those words cannot be read it draws nothing, never the column's name.
 */
function WithinRecordCompanyNote() {
  const ref = useFieldRefLabel(SHARING_RULE_OBJECT, WITHIN_RECORD_COMPANY);
  const { fieldLabel } = useObjectLabel();
  if (ref.state === 'pending') return null;
  const label = fieldLabel(SHARING_RULE_OBJECT, WITHIN_RECORD_COMPANY, ref.state === 'resolved' ? ref.label : '');
  if (!label) return null;
  return (
    <span className="min-w-0 max-w-full truncate text-xs text-muted-foreground" title={label} data-slot="recipient-within-company">
      {label}
    </span>
  );
}

const NamedText = ({ text }: { text: string }) => (
  <span className="block max-w-full truncate" title={text}>
    {text}
  </span>
);

/** A business unit that stands for itself and every unit below it: its name says so, as nothing else on a share's row need. */
function UnitAndBelow({ unit }: { unit: string }) {
  return (
    <SetupAccessInlineFrame fallback={<NamedText text={unit} />}>
      <UnitAndBelowText unit={unit} />
    </SetupAccessInlineFrame>
  );
}

function UnitAndBelowText({ unit }: { unit: string }) {
  const { say } = useSetupAccessWords('sharingRule');
  return <NamedText text={say('withBelow', { unit })} />;
}

/**
 * `recipient-kind`: a sharing rule's recipient type, under the name its form's list
 * gives it. The stored `field` is three of that list's choices, told apart by the
 * width beside it (`recipientChoice.ts`), so the face reads `dependentValues`. A row
 * that came without the width says what holds for all three, never "user" for a rule
 * that shares with a business unit.
 */
export function RecipientKindCellFace(props: CellRendererProps) {
  const { value, dependentValues } = props;
  const stored = coerceToSafeValue(value);
  if (stored !== FIELD_RECIPIENT_TYPE) return <SelectCellRenderer {...props} />;
  const known = dependentValues !== undefined && 'recipient_expand_as' in dependentValues;
  const choice = choiceOfRow({ ...dependentValues, recipient_type: stored });
  if (known && choice === stored) return <SelectCellRenderer {...props} />;
  return (
    <SetupAccessInlineFrame fallback={<EmptyValue />}>
      <OnRecordKind {...props} choice={isRecordUnitChoice(choice) ? choice : 'onRecord'} />
    </SetupAccessInlineFrame>
  );
}

function OnRecordKind({ choice, ...props }: CellRendererProps & { choice: RecordUnitChoice | 'onRecord' }) {
  const { say } = useSetupAccessWords('sharingRule');
  // The column's own badge, over an option that carries this name.
  const field = { ...props.field, options: [{ value: choice, label: say(choice) }] } as CellRendererProps['field'];
  return <SelectCellRenderer {...props} field={field} value={choice} />;
}

/**
 * The kind the `queue-ref` face asks the directory for: a queue, fixed, as the
 * edit widget fixes it (`QueueRefField`). Frozen and module-level, so every
 * render hands the directory the same siblings.
 */
const QUEUE_REF_SIBLINGS: Readonly<Record<string, unknown>> = Object.freeze({ recipient_type: QUEUE_RECIPIENT_TYPE });

/**
 * `queue-ref`: the label of the queue the stored machine name names — a
 * package's declared queue or the organization's own `sys_queue` row, the two
 * lists the edit picker offers — with the same label as its tooltip. A name
 * neither list holds draws the raw
 * name, muted; while the lists load, or where they cannot be read, the stored
 * text is drawn as the text cell draws it.
 */
export function QueueRefCellFace({ value, field }: CellRendererProps) {
  const ref = useRecipientLabel(value, QUEUE_REF_SIBLINGS);
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  if (ref.state === 'resolved') {
    return (
      <span className="block max-w-full truncate" title={ref.label}>
        {ref.label}
      </span>
    );
  }
  if (ref.state === 'unresolved') return <Unresolved text={String(safe)} />;
  return <TextCellRenderer value={value} field={field} />;
}

/**
 * `sharing-rule-ref`: the label of the sharing rule a grant's `source_id`
 * names (objectstack#39706): a package's declared rule (stored by name) or the
 * organization's own `sys_sharing_rule` row (stored by id). Its tooltip is
 * the same label, as the queue face's is.
 *
 * A rule neither list holds was deleted: the face says so in words, muted,
 * with the stored value as its tooltip, never the bare id. A row that is not a
 * rule grant, a read that failed, or a list still loading draws the stored
 * text as the text cell does.
 */
export function SharingRuleRefCellFace({ value, field, dependentValues }: CellRendererProps) {
  const ref = useSharingRuleLabel(value, dependentValues);
  const { t } = useObjectTranslation();
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  const stored = String(safe);
  if (ref.state === 'resolved') {
    return (
      <span className="block max-w-full truncate" title={ref.label}>
        {ref.label}
      </span>
    );
  }
  if (ref.state === 'unresolved') {
    return (
      <span
        className="block max-w-full truncate italic text-muted-foreground"
        title={t('sharingRuleRef.deletedHint', { value: stored })}
        data-slot="sharing-rule-deleted"
      >
        {t('sharingRuleRef.deleted')}
      </span>
    );
  }
  return <TextCellRenderer value={value} field={field} />;
}

/**
 * `setting-ref`: the label of the setting a stored key names within the row's
 * `namespace` (objectstack#41947), as its settings page names it and in the
 * reader's language, with the same label as its tooltip. A key no readable manifest declares draws the key,
 * muted; a row without its namespace, or a list that could not be read, draws
 * the stored key as the text cell does.
 */
export function SettingRefCellFace({ value, field, dependentValues }: CellRendererProps) {
  const ref = useSettingRefLabel(value, dependentValues);
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) return <EmptyValue />;
  const stored = String(safe);
  if (ref.state === 'resolved') {
    return (
      <span className="block max-w-full truncate" title={ref.label}>
        {ref.label}
      </span>
    );
  }
  if (ref.state === 'unresolved') return <Unresolved text={stored} />;
  return <TextCellRenderer value={value} field={field} />;
}

/**
 * `job-ref`: the name of the job a stored job name names, in the reader's
 * language, with the same name as its tooltip: a platform job's own
 * (objectstack#45905), the label of the flow a flow's job belongs to, or the
 * label an app gives its job (objectstack#46018). A job nothing names, such as
 * one whose flow is gone, draws the stored text as the text cell does.
 */
export function JobRefCellFace({ value, field }: CellRendererProps) {
  const label = useJobRefLabel(value);
  if (label === undefined) return <TextCellRenderer value={value} field={field} />;
  return (
    <span className="block max-w-full truncate" title={label}>
      {label}
    </span>
  );
}

/**
 * The mark beside a share recipient who cannot open the shared object at all:
 * the object by its label (never the door's prose, which names the api name),
 * and the remedy, a permission set that grants read on it.
 */
function RecipientNoObjectAccessMark({ objectName }: { objectName: string }) {
  const ref = useObjectRefLabel(objectName);
  const { objectLabel } = useObjectLabel();
  const { t, language } = useObjectTranslation();
  const label = servedObjectLabel(
    { name: objectName, label: ref.state === 'resolved' ? ref.label : undefined },
    language,
    objectLabel,
    objectName,
  );
  const sentence = t('shareRecipientAccess.remedy', { object: label });
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive"
      title={sentence}
      aria-label={sentence}
      role="img"
      data-slot="recipient-no-object-access"
    >
      <ShieldAlert className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate" aria-hidden="true">{t('shareRecipientAccess.cannotOpen', { object: label })}</span>
    </span>
  );
}
