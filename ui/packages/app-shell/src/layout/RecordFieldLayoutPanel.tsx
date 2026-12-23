// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record page's field layout under the design mode (objectstack#39376):
 * the object's field groups and highlight fields, edited beside the record in
 * Studio's own editors (`ObjectFormDesigner`, `HighlightFieldsEditor`), and
 * staged as the `fieldGroups` and `highlights` parts of the object's one
 * change (`designModeObjectChange.ts`), so the bar's 「Save」 writes them with
 * the object's header buttons and tabs as one document, published once. The
 * panel has no save or discard of its own: the bar's are the only ones.
 *
 * What is arranged is the document the save writes to:
 *
 * - an own object (a writable package): the object as its author wrote it
 *   (`overlay ?? code` of its layered read, `authoredPublished`), as Studio's
 *   Data pillar edits it;
 * - an installed object: the object as served, every package's fields folded
 *   in and each arranged, as Studio arranges it into the paired `.custom`
 *   package's extension (ADR-0146 D10). Its highlight fields are no key the
 *   extension may write, so they are shown read-only, with the reason.
 *
 * Before anything can be staged the object is asked whether a change to it
 * could be saved at all (`objectPinsSelectionRefusal`, the same places the
 * write writes): refused, both editors are read-only and say why.
 *
 * Only the field groups are written: a drag that would only reorder the
 * object's field declarations (the ungrouped fields) changes nothing here,
 * since the order of the fields themselves is the object's definition,
 * edited in Studio.
 *
 * @module
 */

import * as React from 'react';
import { Lock } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useDesignModeRefusal } from './designMode.js';
import { objectChangeKey } from './designModeObjectChange.js';
import { objectPinsSelectionRefusal, type ObjectPinsSelectionDoors } from './designModeHeaderPinsSave.js';
import { useDesignModeObjectChange, withoutGroupMarks, type ObjectChangeSaveDoors } from './designModeObjectSave.js';
import { authoredPublished, type AuthoredLayers } from '../views/metadata-admin/authoredObjectBuffer.js';
import { groupArrangement, readFields, readGroups } from '../views/metadata-admin/previews/object-fields-io.js';
import { useMetadataLocale } from '../views/metadata-admin/i18n.js';
import { fetchListedPackageSummaries } from '../views/studio-design/packageSummaryRead.js';
import { useCustomizeDoorWalled } from '../views/studio-design/customizeOverride.js';
import { STUDIO_SYSTEM_FIELD_NAMES } from '../views/studio-design/DataPillarHelpers.js';
import { ObjectFormDesigner } from '../views/studio-design/ObjectFormDesigner.js';
import { HighlightFieldsEditor } from '../views/studio-design/HighlightFieldsEditor.js';

export interface RecordFieldLayoutPanelProps {
  /** The object as served. */
  readonly objectDef: Record<string, unknown>;
  readonly objectName: string;
  readonly packageId: string;
  /** Where the save lands: `own`, the object's writable package; `pair`, the installed base's `.custom` package. */
  readonly mode: 'own' | 'pair';
  readonly client: ObjectChangeSaveDoors['client'];
  /** The mode is saving: nothing is edited meanwhile. */
  readonly disabled?: boolean;
}

/** The arranged document's keys this panel reads. */
interface ArrangedDocument {
  readonly fields: unknown;
  readonly fieldGroups: unknown;
  readonly highlightFields: unknown;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [];

/** The document the save writes to, read once for an own object; the served object for an installed one. */
function useArrangedDocument(props: RecordFieldLayoutPanelProps): ArrangedDocument | 'failed' | null {
  const { objectDef, objectName, packageId, mode, client } = props;
  const [read, setRead] = React.useState<{ key: string; doc: ArrangedDocument | 'failed' } | null>(null);
  const key = `${packageId}/${objectName}`;
  React.useEffect(() => {
    if (mode !== 'own') return undefined;
    let current = true;
    client.layered('object', objectName, { packageId }).then(
      (layers) => {
        const doc = authoredPublished('object', layers as AuthoredLayers | null);
        if (current) setRead({ key, doc: { fields: doc.fields, fieldGroups: doc.fieldGroups, highlightFields: doc.highlightFields } });
      },
      () => current && setRead({ key, doc: 'failed' }),
    );
    return () => {
      current = false;
    };
  }, [mode, client, objectName, packageId, key]);
  const served = React.useMemo<ArrangedDocument>(
    () => ({ fields: objectDef.fields, fieldGroups: objectDef.fieldGroups, highlightFields: objectDef.highlightFields }),
    [objectDef],
  );
  if (mode === 'pair') return served;
  return read?.key === key ? read.doc : null;
}

export default function RecordFieldLayoutPanel(props: RecordFieldLayoutPanelProps) {
  const { objectName, packageId, mode, client, disabled = false } = props;
  const { t } = useObjectTranslation();
  const locale = useMetadataLocale();
  const walled = useCustomizeDoorWalled();
  const change = useDesignModeObjectChange(objectName);
  const doc = useArrangedDocument(props);

  const check = React.useCallback(
    () =>
      objectPinsSelectionRefusal(
        { objectName, packageId, walled },
        {
          notListed: t('designMode.object.refusedNotListed', {
            defaultValue: "This object's package is not listed, so its field layout cannot be changed here.",
          }),
          pendingDraft: t('designMode.object.refusedPendingDraft', {
            defaultValue:
              'This object has unpublished changes in App Studio. Publish or discard them there to change its field layout here.',
          }),
          walled: t('designMode.object.refusedWalled', {
            defaultValue: 'This object is installed and you may not customize its package, so its field layout cannot be changed here.',
          }),
          pairNotWritable: t('designMode.object.refusedNotWritable', {
            defaultValue: "This app's customization package cannot be written, so its field layout cannot be changed here.",
          }),
        },
        { listPackages: fetchListedPackageSummaries, client: client as unknown as ObjectPinsSelectionDoors['client'] },
      ),
    [objectName, packageId, walled, t, client],
  );
  // Asked again when the item or what the answer depends on changes.
  const refusal = useDesignModeRefusal(`${objectChangeKey(objectName)}@fields@${packageId}@${walled}`, check);
  const locked = disabled || refusal.checking || refusal.reason !== null || doc === null || doc === 'failed';

  const arranged = doc && doc !== 'failed' ? doc : null;
  /** The groups as the panel opened them: every group listing its members, as the save writes them. */
  const opened = React.useMemo(
    () => (arranged ? groupArrangement(readFields(arranged.fields), readGroups(arranged.fieldGroups)) : []),
    [arranged],
  );
  const stagedGroups = change.value?.fieldGroups?.fieldGroups;
  const groups = (stagedGroups as typeof opened | undefined) ?? opened;
  // The designer reads membership from the lists alone: a field's older
  // `group` is taken off where a group lists it, as the save takes it off.
  const draft = React.useMemo(() => {
    const keys = new Set(groups.map((group) => group.key));
    return { name: objectName, fields: withoutGroupMarks(arranged?.fields, keys), fieldGroups: groups };
  }, [groups, arranged, objectName]);

  const { stagePart } = change;
  const onLayout = React.useCallback(
    (patch: Record<string, unknown>) => {
      if (locked) return;
      const fieldsAfter = 'fields' in patch ? patch.fields : draft.fields;
      const groupsAfter = readGroups('fieldGroups' in patch ? patch.fieldGroups : draft.fieldGroups);
      const next = groupArrangement(readFields(fieldsAfter), groupsAfter);
      stagePart(packageId, 'fieldGroups', sameJson(next, opened) ? undefined : { fieldGroups: next, opened }, client);
    },
    [locked, draft, opened, stagePart, packageId, client],
  );

  const highlightsOpened = arranged ? stringList(arranged.highlightFields) : [];
  const highlightsHeld = arranged !== null && Array.isArray(arranged.highlightFields);
  const stagedHighlights = change.value?.highlights;
  const highlights = stagedHighlights ? [...(stagedHighlights.highlightFields ?? [])] : highlightsOpened;
  const highlightsInstalled = mode === 'pair';
  const onHighlights = (next: string[] | undefined) => {
    if (locked || highlightsInstalled) return;
    const unchanged = next === undefined ? !highlightsHeld : highlightsHeld && sameJson(next, highlightsOpened);
    stagePart(packageId, 'highlights', unchanged ? undefined : { highlightFields: next ?? null }, client);
  };
  const fieldEntries = React.useMemo(() => (arranged ? readFields(arranged.fields).entries : []), [arranged]);
  const candidates = fieldEntries.filter((entry) => entry.def.hidden !== true && !highlights.includes(entry.name));

  const [selectedField, setSelectedField] = React.useState<string | null>(null);

  if (doc === null && mode === 'own') {
    return (
      <p className="px-1 py-4 text-sm text-muted-foreground" data-testid="record-field-layout-loading">
        {t('designMode.fieldLayout.loading', { defaultValue: 'Reading the field layout…' })}
      </p>
    );
  }
  if (doc === 'failed') {
    return (
      <p className="px-1 py-4 text-sm text-destructive" role="alert" data-testid="record-field-layout-failed">
        {t('designMode.fieldLayout.loadFailed', { defaultValue: "This object's field layout could not be read." })}
      </p>
    );
  }

  return (
    <div className="mt-4 flex min-w-0 flex-col gap-6" data-testid="record-field-layout-editors">
      {refusal.reason && (
        <p className="flex gap-2 rounded-md border bg-muted/40 p-3 text-sm" role="status" data-testid="record-field-layout-refused">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{refusal.reason}</span>
        </p>
      )}
      <section className="min-w-0" aria-label={t('designMode.fieldLayout.groups', { defaultValue: 'Field groups' })}>
        <h3 className="mb-2 text-sm font-medium">{t('designMode.fieldLayout.groups', { defaultValue: 'Field groups' })}</h3>
        <ObjectFormDesigner
          draft={draft}
          objectName={objectName}
          systemFieldNames={STUDIO_SYSTEM_FIELD_NAMES}
          onChange={onLayout}
          selectedField={selectedField}
          onSelectField={setSelectedField}
          readOnly={locked}
          arrangeContributed={mode === 'pair'}
        />
      </section>
      <section className="min-w-0" aria-label={t('designMode.fieldLayout.highlights', { defaultValue: 'Highlight fields' })}>
        <h3 className="mb-1 text-sm font-medium">{t('designMode.fieldLayout.highlights', { defaultValue: 'Highlight fields' })}</h3>
        {highlightsInstalled && (
          <p className="mb-2 flex gap-2 text-xs text-muted-foreground" data-testid="record-highlights-installed">
            <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {t('designMode.object.highlightsInstalled', {
                defaultValue: 'This object is installed: its highlight fields are set by its package and cannot be changed here.',
              })}
            </span>
          </p>
        )}
        <HighlightFieldsEditor
          value={highlights}
          fields={fieldEntries}
          onChange={onHighlights}
          disabled={locked || highlightsInstalled}
          locale={locale}
          renderAdd={() =>
            candidates.length > 0 && (
              <Select value="" onValueChange={(name) => name && onHighlights([...highlights, name])}>
                <SelectTrigger className="h-7 w-56 text-xs" data-testid="record-highlight-add">
                  <SelectValue placeholder={t('designMode.fieldLayout.addHighlight', { defaultValue: 'Add a highlight field' })} />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((entry) => (
                    <SelectItem key={entry.name} value={entry.name}>
                      {typeof entry.def.label === 'string' && entry.def.label ? entry.def.label : entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )
          }
        />
      </section>
    </div>
  );
}
