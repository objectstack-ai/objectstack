// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ReportBuilderHost — the console's host for the report builder
 * (`@object-ui/plugin-report`'s `ReportBuilder`, objectstack#36374).
 *
 * One host for both doors into the builder: the report page's 「Edit」
 * (`ReportView`) and the new-report page (`ReportNewPage`). It holds the edit
 * buffer, reads the dataset catalog and the bound dataset's members through
 * the metadata client (the same hooks the Studio report inspector reads), and
 * owns the name and description boxes, whose text depends on the served
 * translation of the report (`servedLabel.ts`, objectstack#35008 / #36373 /
 * #36481). Writing the report is the caller's: `onSave` resolves `true` when
 * the report was saved, and the builder closes only then.
 *
 * It also draws the report filter under the data source (「+ Filter」,
 * objectstack#36645): the report's `runtimeFilter`, edited with the console's
 * one `FilterCondition` editor (`FilterConditionField`, the dataset
 * designer's) over the dataset object's fields (`useReportFilterFields`).
 *
 * And it says which of the dataset's dimensions the report's reader may be
 * given a filter on (`userFilters`, objectstack#46552): the ones the report
 * inspector panel offers, by the same function (`readerFilterDimensions`).
 *
 * The builder replaces the page, so its header is the page's top bar: the
 * shell's button group (help, 「Ask AI」, objectstack#37858) ends it.
 *
 * Under the shell's design mode (objectstack#39374) the buffer is not the
 * host's: the report page hands in the report as staged with the mode
 * (`staged`), every edit goes to the staging area, and the builder draws no
 * Save, Discard or Close of its own, since the mode's bar is the one
 * Save/Cancel. The new-report page keeps its own buffer and its own buttons.
 *
 * The new-report page also hands in New dataset (`reportSourceNewDataset.tsx`,
 * objectstack#39413): its data source leads with the app's datasets and, while
 * none reads one of the app's objects, explains and offers to create one.
 *
 * @module
 */

import * as React from 'react';
import { ReportBuilder, type ReportDraft, type DatasetDrillArgs } from '@object-ui/plugin-report';
import type { DataSource } from '@object-ui/types';
import { useSafeTranslate } from '@object-ui/i18n';
import { useDatasetCatalog, useDatasetSemantics } from './metadata-admin/previews/useDatasetCatalog.js';
import { FilterConditionField } from './metadata-admin/inspectors/FilterConditionField.js';
import { readerFilterDimensions } from './metadata-admin/inspectors/readerFilterDimensions.js';
import type { FilterCondition } from './metadata-admin/inspectors/datasetFilterCondition.js';
import { useReportFilterFields } from './reportFilterFields.js';
import { shownLabel, writtenLabel, servedLabelNote, useLabelLanguage } from './metadata-admin/inspectors/servedLabel.js';
import { tFormat, useMetadataLocale } from './metadata-admin/i18n.js';
import type { ServedReportText } from './studio-design/servedReportText.js';
import { useShellPageActionsSlot } from '../layout/shellPageActionsSlot.js';
import { useReportSource, type ReportNewDatasetDoor } from './reportSourceNewDataset.js';

export interface ReportBuilderHostProps {
  /** The report as the builder opens on it: the authored buffer, or a new report's seed. */
  initial: ReportDraft;
  /** The served text of the report's name and description; `null` for a new report. */
  servedText?: ServedReportText | null;
  /** Write the report. `true` when it was saved; the host then closes the builder. Not used with `staged`. */
  onSave?: (report: ReportDraft) => Promise<boolean>;
  /** Leave the builder without saving. `dirty`: the builder holds edits that leaving drops. Not used with `staged`. */
  onClose?: (left: { dirty: boolean }) => void;
  /** objectstack#43802 — in which language a name or description typed here shows, said once, under the two boxes. */
  languageNote?: string | null;
  /**
   * The report as staged with the design mode, and the way to change it
   * (objectstack#39374): the builder edits it in place of a buffer of its own,
   * and draws no Save, Discard or Close.
   */
  staged?: {
    draft: ReportDraft;
    update: (fn: (draft: ReportDraft) => ReportDraft) => void;
  };
  /** The host's controls at the header's end, before the shell's group (the way back to a Studio list). */
  headerActions?: React.ReactNode;
  /** A notice above the preview (the pending-draft bar). */
  banner?: React.ReactNode;
  dataSource?: DataSource;
  onDrill?: (args: DatasetDrillArgs) => void;
  /**
   * The new-report page's New dataset (objectstack#39413): the app's datasets
   * lead the data source, and while none reads one of the app's objects the
   * builder explains and offers New dataset on them. Absent, the catalog as served.
   */
  newDataset?: ReportNewDatasetDoor;
}

function Note({
  note,
  languageNote,
  locale,
  testId,
}: {
  note: ReturnType<typeof servedLabelNote>;
  /** Said where there is no `note`: in which language the box's text shows. */
  languageNote?: string | null;
  locale: string;
  testId: string;
}) {
  if (!note) {
    if (!languageNote) return null;
    return (
      <p role="note" data-testid={testId} data-note-kind="language" className="px-1 text-2xs leading-snug text-muted-foreground">
        {languageNote}
      </p>
    );
  }
  return (
    <p role="note" data-testid={testId} data-note-kind={note.kind} className="px-1 text-[11px] leading-snug text-muted-foreground">
      {tFormat(
        note.kind === 'kept' ? 'engine.inspector.servedLabel.kept' : 'engine.inspector.servedLabel.ifKept',
        locale,
        { served: note.served },
      )}
    </p>
  );
}

export function ReportBuilderHost({
  initial,
  servedText,
  languageNote,
  onSave,
  onClose,
  staged,
  headerActions,
  banner,
  dataSource,
  onDrill,
  newDataset,
}: ReportBuilderHostProps) {
  const [ownDraft, setOwnDraft] = React.useState<ReportDraft>(initial);
  const draft = staged ? staged.draft : ownDraft;
  const stagedUpdate = staged?.update;
  const setDraft = React.useCallback(
    (next: React.SetStateAction<ReportDraft>) => {
      if (stagedUpdate) stagedUpdate((d) => (typeof next === 'function' ? next(d) : next));
      else setOwnDraft(next);
    },
    [stagedUpdate],
  );
  const [saving, setSaving] = React.useState(false);
  const locale = useMetadataLocale();
  const language = useLabelLanguage(locale);

  const catalog = useDatasetCatalog();
  const source = useReportSource(catalog, newDataset, locale);
  const dataset = typeof draft.dataset === 'string' ? draft.dataset : '';
  const semantics = useDatasetSemantics(dataset || undefined, catalog);
  const members = React.useMemo(
    () => (dataset && !semantics.loading ? { measures: semantics.measures, dimensions: semantics.dimensions } : undefined),
    [dataset, semantics.loading, semantics.measures, semantics.dimensions],
  );

  const readerFilters = React.useMemo(() => readerFilterDimensions(semantics.dimensions), [semantics.dimensions]);

  const tt = useSafeTranslate();
  // objectstack#37858 — the builder replaces the page, header and all, and
  // keeps its Save at the top end corner: the shell's group (help, Ask AI)
  // goes at the end of the builder's own header, so the shell's corner
  // fallback, which counts the group, never draws over Save.
  const renderShellGroup = useShellPageActionsSlot();
  const object = catalog.datasets.find((d) => d.name === dataset)?.object;
  const filterFields = useReportFilterFields(object, dataSource);
  const runtimeFilter =
    draft.runtimeFilter && typeof draft.runtimeFilter === 'object' && !Array.isArray(draft.runtimeFilter)
      ? (draft.runtimeFilter as FilterCondition)
      : undefined;
  // The last row removed (or Clear all) commits `undefined`: the key goes, so
  // a report with no filter is stored without one rather than with `{}`.
  const commitFilter = (fc: FilterCondition | undefined) =>
    setDraft((d) => {
      const next: ReportDraft = { ...d };
      if (fc === undefined) delete next.runtimeFilter;
      else next.runtimeFilter = fc;
      return next;
    });

  const dirty = React.useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);

  const handleSave = React.useCallback(async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }, [draft, onSave]);

  return (
    <ReportBuilder
      headerEnd={
        headerActions || renderShellGroup ? (
          <>
            {headerActions}
            {renderShellGroup && (
              <>
                <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" data-testid="report-builder-shell-divider" />
                {renderShellGroup({})}
              </>
            )}
          </>
        ) : undefined
      }
      report={draft}
      onChange={setDraft}
      name={{
        value: shownLabel(draft.label, servedText?.label, language),
        onChange: (v) => setDraft((d) => ({ ...d, label: writtenLabel(d.label, servedText?.label, language, v, '') })),
        note: (
          <Note
            note={servedLabelNote(draft.label, servedText?.label, language)}
            locale={locale}
            testId="report-builder-name-note"
          />
        ),
      }}
      description={{
        value: shownLabel(draft.description, servedText?.description, language),
        onChange: (v) =>
          setDraft((d) => {
            const next = { ...d, description: writtenLabel(d.description, servedText?.description, language, v, undefined) };
            if (next.description === undefined) delete next.description;
            return next;
          }),
        note: (
          <Note
            note={servedLabelNote(draft.description, servedText?.description, language)}
            languageNote={languageNote}
            locale={locale}
            testId="report-builder-description-note"
          />
        ),
      }}
      datasets={source.datasets}
      datasetsLoading={catalog.loading || source.loading}
      emptySource={source.emptySource}
      members={members}
      membersLoading={!!dataset && semantics.loading}
      catalogError={catalog.error ?? semantics.error ?? undefined}
      filter={
        dataset ? (
          <FilterConditionField
            value={runtimeFilter}
            onCommit={commitFilter}
            fields={filterFields.fields}
            locale={locale}
            addLabel={tt('report.builder.source.addFilter', 'Filter')}
            advancedNote={tt('report.builder.source.filterAdvanced', 'This filter cannot be changed here. It is kept as saved.')}
            noFieldsNote={
              filterFields.loading
                ? tt('report.builder.source.filterLoading', 'Loading fields…')
                : tt('report.builder.source.filterNoFields', 'This data source has no fields to filter on.')
            }
            testId="report-builder-filter-field"
          />
        ) : undefined
      }
      readerFilterDimensions={readerFilters}
      readerFilterDimensionsLoading={semantics.fieldTypesLoading}
      // Under the design mode the bar saves, cancels and ends the edit.
      onSave={staged ? undefined : handleSave}
      onDiscard={staged ? undefined : () => setDraft(initial)}
      onClose={staged || !onClose ? undefined : () => onClose({ dirty })}
      dirty={dirty}
      saving={saving}
      banner={banner}
      dataSource={dataSource}
      onDrill={onDrill}
    />
  );
}
