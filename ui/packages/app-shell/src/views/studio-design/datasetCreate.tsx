// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#27518 — Studio's *New dataset*: how an author who has just
 * built a package's objects gets a report or a chart over them.
 *
 * A report and a dashboard widget are dataset-bound (ADR-0021), and Studio's
 * pickers offered only the datasets that already existed, the platform's own
 * included, with no way to make one. The entry here sits beside the widget
 * inspector's dataset combo and creates a `dataset` the way every other Studio item is
 * created: a draft of the existing metadata type, saved in this package
 * through the draft door, published with the package. The picker then binds
 * the new dataset. No second report data source, and nothing is derived
 * behind the author's back (ADR-0084: no implicit datasets): the author names
 * the dataset, picks its object and the fields it groups and totals, and the
 * document written is the one Setup › Datasets edits afterwards.
 *
 * What the dialog writes ({@link buildDatasetSkeleton}): the spec's dataset
 * create seed for the structure (its label-less `count` measure included),
 * the author's name, label and object, one dimension per picked group-by
 * field (a date by month) and one `sum` measure per picked number field.
 *
 * Where the entry is: Studio's All-metadata area (`StudioMetadataArea`)
 * provides {@link StudioDatasetAuthoringContext} on a writable package (a
 * draft, published with the package), and the app's design mode
 * (`DashboardInPageEditor`, objectstack#39630) provides
 * {@link DatasetPublishAuthoringContext} where the dashboard's own package is
 * writable (saved and published at once, as the dashboard's own Save is). A
 * picker under neither (Setup's editors, a read-only package, an installed
 * app's dashboard in the design mode) has no entry.
 *
 * Internal to app-shell: not exported from the package root.
 */

import * as React from 'react';
import { Plus } from 'lucide-react';
import { customizationBasePackageId, getMetadataCreateSeed } from '@objectstack/spec/browser-safe';
import type { Dataset } from '@objectstack/spec/ui';
import { Button } from '@object-ui/components';
import { errorCodeIs } from '@object-ui/types';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { seedStructuralDefaults } from '../metadata-admin/createBody.js';
import { fieldTypeToDimensionType } from '../metadata-admin/inspectors/useDatasetFields.js';
import { ObjectPicker, useObjectCatalog } from '../metadata-admin/inspectors/ObjectPicker.js';
import { readsAnyObject } from '../metadata-admin/inspectors/dataset-picker-options.js';
import { useObjectFields, type ObjectFieldInfo } from '../metadata-admin/previews/useObjectFields.js';
import type { UseDatasetCatalogResult } from '../metadata-admin/previews/useDatasetCatalog.js';
import { CreateItemDialog } from './CreateItemDialog.js';
import { plainRefusal } from './metadataError.js';
import { isStudioHiddenSystemField } from './studioHiddenSystemField.js';
import { draftReceiptVersion } from '../metadata-admin/draftVersionGuard.js';
import { takeBackOwnDraft } from '../inPlacePublishPin.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';

/** What a dataset create needs from the Studio: where to save, and whom to tell. */
export interface StudioDatasetAuthoring {
  /** The package the new dataset's draft is saved in. */
  packageId: string;
  /** The pillar's draft-saved signal (the pending-changes count). */
  onDraftSaved?: (saved?: { type: string; name: string }) => void;
}

/**
 * Provided by Studio's All-metadata area (`StudioMetadataArea`) on a writable
 * package. Its presence is also what makes a dataset
 * picker read the draft-overlaid catalog: an item created in the Studio is a
 * draft until the package publishes.
 */
export const StudioDatasetAuthoringContext = React.createContext<StudioDatasetAuthoring | null>(null);

export function useStudioDatasetAuthoring(): StudioDatasetAuthoring | null {
  return React.useContext(StudioDatasetAuthoringContext);
}

/** The date field types the dialog offers to group by: bucketed by month ({@link buildDatasetSkeleton}). */
const DATE_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime']);

/**
 * The field types the dialog offers to group by: the single-valued categorical
 * ones, where each value names one bar or slice of a chart, and the dates,
 * where each month does. Another granularity is set in the dataset designer. A
 * text field holds a value per record, so it is left to the designer too.
 */
const GROUP_BY_FIELD_TYPES: ReadonlySet<string> = new Set([
  ...DATE_FIELD_TYPES,
  'select',
  'radio',
  'boolean',
  'toggle',
  'lookup',
  'master_detail',
]);

/** The field types the dialog offers to total: summed. */
const TOTAL_FIELD_TYPES: ReadonlySet<string> = new Set(['number', 'currency', 'percent']);

/**
 * The object's fields the dialog offers, split by what a pick writes. The
 * platform's own bookkeeping columns (`system` AND `hidden`) are left out, as
 * the Data rail leaves them out (`isStudioHiddenSystemField`).
 */
export function datasetCandidateFields(fields: ObjectFieldInfo[]): {
  groupBy: ObjectFieldInfo[];
  totals: ObjectFieldInfo[];
} {
  const shown = fields.filter((f) => !isStudioHiddenSystemField({ system: f.system, hidden: f.hidden }));
  return {
    groupBy: shown.filter((f) => GROUP_BY_FIELD_TYPES.has(f.type)),
    totals: shown.filter((f) => TOTAL_FIELD_TYPES.has(f.type)),
  };
}

/** The field's own label, when it declares one: the author's text. */
function authoredLabel(f: ObjectFieldInfo): { label?: string } {
  return f.label && f.label !== f.name ? { label: f.label } : {};
}

/**
 * The new dataset's draft body: the spec's create seed for its structure, the
 * author's identity and object, a dimension per group-by field (its type
 * inferred as the dataset designer infers it; a date bucketed by month, since
 * ungrouped it draws one bar per day or instant) and a `sum` measure per total
 * field. A measure name the seed already holds gets a `_sum` suffix, since
 * measure names are unique (`DatasetSchema`).
 */
export function buildDatasetSkeleton(
  name: string,
  label: string,
  object: string,
  groupBy: ObjectFieldInfo[],
  totals: ObjectFieldInfo[],
): Dataset {
  const seed = seedStructuralDefaults(getMetadataCreateSeed('dataset') as Record<string, unknown> | undefined);
  const seedMeasures = (Array.isArray(seed.measures) ? seed.measures : []) as Dataset['measures'];
  const taken = new Set(seedMeasures.map((m) => m.name));
  return {
    ...seed,
    name,
    label,
    object,
    dimensions: groupBy.map((f) => ({
      name: f.name,
      ...authoredLabel(f),
      field: f.name,
      type: fieldTypeToDimensionType(f.type) as NonNullable<Dataset['dimensions'][number]['type']>,
      ...(DATE_FIELD_TYPES.has(f.type) ? { dateGranularity: 'month' as const } : {}),
    })),
    measures: [
      ...seedMeasures,
      ...totals.map((f) => ({
        name: taken.has(f.name) ? `${f.name}_sum` : f.name,
        ...authoredLabel(f),
        aggregate: 'sum' as const,
        field: f.name,
      })),
    ],
  };
}

/**
 * objectstack#39413 — where the report builder's New dataset writes: the
 * package the new report is saved in, asked when the author presses Create
 * (the report page's own pick, `pickRuntimeCreatePackage`, shared with the
 * report's Save so both land in one package). `null`: the author cancelled
 * the package ask, and nothing is written. A refusal rejects with the
 * sentence to show.
 */
export interface DatasetPublishTarget {
  pickPackage: () => Promise<string | null>;
}

/**
 * objectstack#39630 — the app's design mode's New dataset, beside a dashboard
 * widget's dataset picker: saved and published at once in the dashboard's own
 * writable package ({@link DatasetPublishTarget}), so the dashboard the author
 * then saves reads a published dataset.
 */
export interface DatasetPublishAuthoring extends DatasetPublishTarget {
  /**
   * The dashboard's package: its datasets lead the picker, and its objects
   * are the app's objects the dialog opens on and the hint reads (with its
   * base's, when it is an app's customization pair).
   */
  packageId: string;
}

/**
 * Provided by the design mode's dashboard panel where the dashboard has a
 * package to save in. Unlike {@link StudioDatasetAuthoringContext} it changes
 * no picker's world: a dataset made here is published, so the catalog stays
 * the published one.
 */
export const DatasetPublishAuthoringContext = React.createContext<DatasetPublishAuthoring | null>(null);

export function useDatasetPublishAuthoring(): DatasetPublishAuthoring | null {
  return React.useContext(DatasetPublishAuthoringContext);
}

/** The three metadata doors {@link saveAndPublishDataset} writes through. */
export interface DatasetPublishClient {
  save(type: string, name: string, body: unknown, options: Record<string, unknown>): Promise<unknown>;
  publish(type: string, name: string, options: Record<string, unknown>): Promise<unknown>;
  reset(type: string, name: string, options: Record<string, unknown>): Promise<unknown>;
}

/**
 * objectstack#40125 — a dataset create refused because its package already
 * holds the name, published or as a pending draft: the create's own save
 * answered `409 METADATA_CONFLICT` and wrote nothing. Told apart from the
 * publish's `409` (its draft pin), which means something else and is thrown
 * as the server sent it.
 */
export class DatasetNameTaken extends Error {
  constructor(
    readonly datasetName: string,
    readonly refusal: unknown,
  ) {
    super(`dataset/${datasetName}: the package already holds this name`);
    this.name = 'DatasetNameTaken';
  }
}

/**
 * The create's draft save, the one write both of the dialog's paths make
 * first: the first-write pin (`ifNoneMatch: '*'`) and the create intent
 * (`createOnly: true`). The pin alone asks only about the draft lifecycle, so
 * over a dataset published under the name with no pending draft it would
 * write this one as that dataset's draft; `createOnly` asks about both, and
 * the door's refusal comes back as {@link DatasetNameTaken}.
 */
async function saveDatasetCreate(
  client: Pick<DatasetPublishClient, 'save'>,
  name: string,
  body: Dataset,
  packageId: string,
): Promise<unknown> {
  try {
    return await client.save('dataset', name, body, {
      mode: 'draft',
      packageId,
      ifNoneMatch: '*',
      createOnly: true,
      surface: 'studio',
    });
  } catch (err) {
    const e = err as { status?: unknown } | null;
    if (e?.status === 409 && errorCodeIs(err, 'METADATA_CONFLICT')) throw new DatasetNameTaken(name, err);
    throw err;
  }
}

/**
 * objectstack#39413 — the report builder's write of a new dataset: saved as a
 * draft in `packageId` and published from it in the same act, the rule the
 * new report itself follows (a confirmed save is published at once, ruling
 * record 7058616478), so the report the author is building can bind it and
 * every member who opens that report can read it.
 *
 * The draft carries the first-write pin (`ifNoneMatch: '*'`), so nothing is
 * written over a draft somebody left at that name, and states it is a create
 * (`createOnly`, objectstack#40125), so nothing is written over a dataset the
 * package holds published either ({@link DatasetNameTaken}); the publish is pinned to
 * the draft this call wrote (its receipt's version). A refused publish takes
 * that draft back, pinned to the same version, and the refusal is rethrown as
 * the server sent it: a refusal leaves nothing behind.
 */
export async function saveAndPublishDataset(
  client: DatasetPublishClient,
  name: string,
  body: Dataset,
  packageId: string,
): Promise<void> {
  const draftVersion = draftReceiptVersion(await saveDatasetCreate(client, name, body, packageId));
  try {
    await client.publish('dataset', name, { packageId, ...(draftVersion ? { draftVersion } : {}) });
  } catch (err) {
    await takeBackOwnDraft(
      { reset: (type, item, options) => client.reset(type, item, { ...options, packageId }) },
      'dataset',
      name,
      draftVersion,
    );
    throw err;
  } finally {
    // The pending-drafts ledger reads again: a draft was written, then promoted or taken back.
    try {
      emitMetadataRefresh();
    } catch (announceErr) {
      console.warn('[studio] metadata refresh announcement failed:', announceErr);
    }
  }
}

/** One checklist of the dialog: the fields a pick adds to the dataset. */
function FieldChecklist({
  title,
  hint,
  fields,
  picked,
  onToggle,
  testId,
}: {
  title: string;
  hint: string;
  fields: ObjectFieldInfo[];
  picked: ReadonlySet<string>;
  onToggle: (name: string, on: boolean) => void;
  testId: string;
}): React.ReactElement | null {
  if (fields.length === 0) return null;
  return (
    <fieldset className="space-y-1.5" data-testid={testId}>
      <legend className="text-sm font-medium">{title}</legend>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
      <div className="max-h-40 space-y-1 overflow-auto">
        {fields.map((f) => (
          <label key={f.name} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={picked.has(f.name)}
              onChange={(e) => onToggle(f.name, e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            <span>{f.label}</span>
            {f.label !== f.name && <span className="font-mono text-[11px] text-muted-foreground">{f.name}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A set with `name` added or removed. */
function toggled(set: ReadonlySet<string>, name: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(name);
  else next.delete(name);
  return next;
}

/**
 * How the dialog writes: the Studio's draft in `authoring`'s package,
 * published with the package, or (objectstack#39413, the report builder;
 * objectstack#39630, a dashboard widget in the design mode) saved and
 * published at once in the package `publishTo` picks.
 */
export type NewDatasetWrite =
  | { authoring: StudioDatasetAuthoring; publishTo?: undefined }
  | { authoring?: undefined; publishTo: DatasetPublishTarget };

/**
 * The New dataset dialog: the shared create form (name and identifier), the
 * object the dataset reads and the fields it groups and totals. `onCreated`
 * receives the saved name once the draft has landed, or, with `publishTo`,
 * once the dataset is published. Nothing is written before the author names
 * the dataset and presses Create.
 */
export function NewDatasetDialog({
  open,
  onOpenChange,
  authoring,
  publishTo,
  initialObject,
  knownObjects,
  locale,
  onCreated,
  readBy = 'report',
}: NewDatasetWrite & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What will read the published dataset, as its description says: a report, or a dashboard widget's chart. */
  readBy?: 'report' | 'widget';
  /** The object the dialog opens on, when the picker knows it. */
  initialObject?: string;
  /** The objects the server serves: a name outside them is refused here. */
  knownObjects: ReadonlySet<string>;
  locale: SupportedLocale;
  onCreated: (name: string) => void;
}): React.ReactElement {
  const client = useMetadataClient();
  const [object, setObject] = React.useState('');
  const [groupBy, setGroupBy] = React.useState<ReadonlySet<string>>(new Set());
  const [totals, setTotals] = React.useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Each opening starts over, on the object the picker knows.
  React.useEffect(() => {
    if (!open) return;
    setObject(initialObject ?? '');
    setGroupBy(new Set());
    setTotals(new Set());
    setError(null);
  }, [open, initialObject]);

  // The draft-overlaid object, so a draft-only object offers its fields.
  const objectFields = useObjectFields(object || undefined);
  const candidates = React.useMemo(() => datasetCandidateFields(objectFields.fields), [objectFields.fields]);

  const pickObject = (next: string) => {
    setObject(next);
    setGroupBy(new Set());
    setTotals(new Set());
    setError(null);
  };

  const create = async (label: string, name: string) => {
    if (!object || !knownObjects.has(object)) {
      setError(t('engine.studio.interfaces.newDataset.needsObject', locale));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // A name a dataset already holds, in this package or any other, is
      // refused and nothing is written: the draft door is a PUT by name.
      const [published, drafts] = await Promise.all([
        client.list<Record<string, unknown>>('dataset'),
        client.listDrafts({ type: 'dataset' }),
      ]);
      if ([...(published ?? []), ...(drafts ?? [])].some((row) => row?.name === name)) {
        setError(tFormat('engine.studio.interfaces.newDataset.taken', locale, { name }));
        return;
      }
      const body = buildDatasetSkeleton(
        name,
        label,
        object,
        candidates.groupBy.filter((f) => groupBy.has(f.name)),
        candidates.totals.filter((f) => totals.has(f.name)),
      );
      if (publishTo) {
        // The report's package, asked only now that the author has named the dataset.
        const packageId = await publishTo.pickPackage();
        if (!packageId) return;
        await saveAndPublishDataset(client, name, body, packageId);
      } else {
        // The first-write pin refuses a draft that lands between the check
        // above and this save; `createOnly` a published dataset too.
        await saveDatasetCreate(client, name, body, authoring.packageId);
        authoring.onDraftSaved?.({ type: 'dataset', name });
      }
      onOpenChange(false);
      onCreated(name);
    } catch (e) {
      // objectstack#40125 — the door's create refusal, in the dialog's own
      // taken-name sentence (the check above says it for a name it can see).
      setError(
        e instanceof DatasetNameTaken
          ? tFormat('engine.studio.interfaces.newDataset.taken', locale, { name: e.datasetName })
          : plainRefusal(e).message,
      );
    } finally {
      setBusy(false);
    }
  };

  const noFields = !objectFields.loading && candidates.groupBy.length === 0 && candidates.totals.length === 0;
  // The fields the dialog asks for, and the props both of its writes share.
  const fieldsForm = (
    <div className="space-y-3">
      <ObjectPicker
        label={t('engine.studio.interfaces.newDataset.object', locale)}
        value={object}
        onCommit={pickObject}
        locale={locale}
      />
      {object &&
        (objectFields.loading ? (
          <p className="text-xs text-muted-foreground">{t('engine.studio.loading', locale)}</p>
        ) : noFields ? (
          <p className="text-xs text-muted-foreground" data-testid="new-dataset-no-fields">
            {t('engine.studio.interfaces.newDataset.noFields', locale)}
          </p>
        ) : (
          <>
            <FieldChecklist
              title={t('engine.studio.interfaces.newDataset.groupBy', locale)}
              hint={t('engine.studio.interfaces.newDataset.groupByHint', locale)}
              fields={candidates.groupBy}
              picked={groupBy}
              onToggle={(name, on) => setGroupBy((s) => toggled(s, name, on))}
              testId="new-dataset-group-by"
            />
            <FieldChecklist
              title={t('engine.studio.interfaces.newDataset.totals', locale)}
              hint={t('engine.studio.interfaces.newDataset.totalsHint', locale)}
              fields={candidates.totals}
              picked={totals}
              onToggle={(name, on) => setTotals((s) => toggled(s, name, on))}
              testId="new-dataset-totals"
            />
          </>
        ))}
    </div>
  );
  const shared = {
    open,
    onOpenChange,
    labelFieldLabel: t('engine.studio.interfaces.newDataset.nameLabel', locale),
    labelPlaceholder: t('engine.studio.interfaces.newDataset.namePlaceholder', locale),
    idFieldLabel: t('engine.studio.interfaces.create.idLabel', locale),
    idPlaceholder: t('engine.studio.interfaces.newDataset.idPlaceholder', locale),
    submittingLabel: t('engine.studio.creating', locale),
    busy,
    error,
    locale,
    onSubmit: ({ label, name }: { label: string; name: string }) => void create(label, name),
    extra: fieldsForm,
  };
  // One dialog per write, each saying what its Create does (objectui#11787):
  // the report builder's and the design mode's are published at once and say
  // Create; the Studio's is a draft and says Save as draft.
  return publishTo ? (
    <CreateItemDialog
      {...shared}
      title={t('engine.studio.interfaces.newDataset.publishTitle', locale)}
      description={t(
        readBy === 'widget'
          ? 'engine.studio.interfaces.newDataset.publishWidgetDescription'
          : 'engine.studio.interfaces.newDataset.publishDescription',
        locale,
      )}
      submitLabel={t('engine.studio.createLive', locale)}
    />
  ) : (
    <CreateItemDialog
      {...shared}
      title={t('engine.studio.interfaces.newDataset.title', locale)}
      description={t('engine.studio.interfaces.newDataset.description', locale)}
      submitLabel={t('engine.studio.createDraft', locale)}
    />
  );
}

/**
 * How a picker's entry writes: the Studio's draft (`authoring`), or saved and
 * published at once in the design mode's target (`publishTo`, objectstack#39630).
 */
export type DatasetCreateEntryWrite =
  | { authoring: StudioDatasetAuthoring; publishTo?: undefined }
  | { authoring?: undefined; publishTo: DatasetPublishAuthoring };

/**
 * The entry a dataset picker shows in the Studio, or in the app's design
 * mode: a line saying no dataset reads this package's (the app's) objects
 * yet, while that is so (whatever else the catalog holds), and the New
 * dataset button with its dialog. The dialog opens on the package's object
 * when it has exactly one. A create reloads the picker's catalog, then hands
 * the new name to `onCreated` for the picker to bind.
 */
export function DatasetCreateEntry({
  authoring,
  publishTo,
  catalog,
  onCreated,
  locale,
  testId,
}: DatasetCreateEntryWrite & {
  catalog: UseDatasetCatalogResult;
  onCreated: (name: string) => void;
  locale: SupportedLocale;
  testId: string;
}): React.ReactElement {
  const objects = useObjectCatalog();
  const [open, setOpen] = React.useState(false);
  const packageId = authoring ? authoring.packageId : publishTo.packageId;
  const served = objects.status === 'loaded' ? objects.data : null;
  const knownObjects = React.useMemo(() => new Set((served ?? []).map((o) => o.name)), [served]);
  // In the design mode a dashboard may be owned by an app's customization
  // pair (`<base>.custom`): the app's objects are its base's, and the pair's
  // own. The Studio reads the package it is in, as before.
  const basePackageId = publishTo ? customizationBasePackageId(packageId) : null;
  const packageObjects = React.useMemo(
    () =>
      (served ?? [])
        .filter((o) => (o.packageId === packageId || (basePackageId !== null && o.packageId === basePackageId)) && !o.isSystem)
        .map((o) => o.name),
    [served, packageId, basePackageId],
  );
  const unread =
    served !== null && !catalog.loading && !readsAnyObject(catalog.datasets, new Set(packageObjects));
  // The Studio says "this package"; the app's design mode, where a package is not named, says "this app".
  const hint = authoring
    ? 'engine.studio.interfaces.newDataset.noPackageDatasets'
    : 'engine.studio.interfaces.newDataset.noAppDatasets';
  return (
    <div className="space-y-1.5">
      {unread && (
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-hint`}>
          {t(hint, locale)}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1 px-2 text-xs"
        onClick={() => setOpen(true)}
        data-testid={`${testId}-open`}
      >
        <Plus className="h-3.5 w-3.5" />
        {t('engine.studio.interfaces.newDataset.open', locale)}
      </Button>
      <NewDatasetDialog
        open={open}
        onOpenChange={setOpen}
        {...(authoring ? { authoring } : { publishTo, readBy: 'widget' as const })}
        initialObject={packageObjects.length === 1 ? packageObjects[0] : undefined}
        knownObjects={knownObjects}
        locale={locale}
        onCreated={(name) => {
          catalog.reload?.();
          onCreated(name);
        }}
      />
    </div>
  );
}
