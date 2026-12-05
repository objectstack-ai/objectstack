// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The new-report builder's data source for an app whose objects no dataset
 * reads yet (objectstack#39413, ruling record 7408596103).
 *
 * A report reads one dataset (ADR-0021 D2), and a just-built app has none:
 * the source picker offered only other packages' datasets, with nothing to
 * say why or what to do. Here the app's own datasets lead the picker, and
 * while no dataset reads one of the app's objects the builder explains that
 * a report reads a dataset and offers New dataset on each of the app's
 * objects, in place. The dataset is the one Studio's New dataset writes
 * (`NewDatasetDialog`): the author names it and picks its object and fields,
 * so nothing is derived behind the author's back (ADR-0084). It is saved and
 * published in the same act into the report's package, then picked for the
 * report: the report the author saves reads a published dataset, as every
 * member who opens it does.
 *
 * Only the new-report page hands in the door ({@link ReportNewDatasetDoor}):
 * the package pick is that page's, shared with the report's own Save.
 *
 * @module
 */

import * as React from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@object-ui/components';
import type { DatasetCatalogEntry, UseDatasetCatalogResult } from './metadata-admin/previews/useDatasetCatalog.js';
import { readsAnyObject } from './metadata-admin/inspectors/dataset-picker-options.js';
import { usePickerLoad } from './metadata-admin/loadState.js';
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import { t, tFormat, type SupportedLocale } from './metadata-admin/i18n.js';
import { NewDatasetDialog } from './studio-design/datasetCreate.js';

/** What the new-report page hands the builder host for New dataset. */
export interface ReportNewDatasetDoor {
  /** The app's package: its objects are the app's objects, its datasets lead. `null` outside any app. */
  appPackageId: string | null;
  /**
   * The package the report is saved in, picked once for the page and shared
   * with the report's Save. `null`: the author cancelled the ask. A refusal
   * rejects with the sentence to show.
   */
  pickPackage: () => Promise<string | null>;
}

/** One served object, as the builder reads it. */
export interface ServedObject {
  name: string;
  label?: string;
  packageId?: string;
  isSystem?: boolean;
}

/** A served object row of `GET /meta/object`, or `null` when it names none. */
function readServedObject(raw: unknown): ServedObject | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== 'string' || !r.name) return null;
  return {
    name: r.name,
    ...(typeof r.label === 'string' && r.label.trim() ? { label: r.label } : {}),
    ...(typeof r._packageId === 'string' && r._packageId ? { packageId: r._packageId } : {}),
    isSystem: r.isSystem === true,
  };
}

/**
 * The app's own objects: the published objects its package holds, the
 * platform's system objects left out.
 */
export function appObjectsOf(objects: ReadonlyArray<ServedObject>, appPackageId: string | null): ServedObject[] {
  if (!appPackageId) return [];
  return objects.filter((o) => o.packageId === appPackageId && !o.isSystem);
}

/**
 * The catalog with the app's datasets first: those its package holds and
 * those that read one of its objects, each group in the order served.
 */
export function appDatasetsFirst(
  datasets: DatasetCatalogEntry[],
  appPackageId: string | null,
  appObjects: ReadonlySet<string>,
): DatasetCatalogEntry[] {
  const isApps = (d: DatasetCatalogEntry) =>
    (!!appPackageId && d.packageId === appPackageId) || (d.object !== undefined && appObjects.has(d.object));
  const own = datasets.filter(isApps);
  return own.length === 0 ? datasets : [...own, ...datasets.filter((d) => !isApps(d))];
}

/** The builder's data source as the host hands it in. */
export interface ReportSource {
  /** The catalog, the app's datasets first. */
  datasets: DatasetCatalogEntry[];
  /** True while the app's objects are still being read. */
  loading: boolean;
  /** The block under the source picker: drawn only while no dataset reads one of the app's objects. */
  emptySource?: (pickSource: (dataset: string) => void) => React.ReactNode;
}

/**
 * The builder's data source. With a door (the new-report page), the app's
 * datasets lead and, while no dataset reads one of the app's objects, the
 * block offers New dataset on each of them. With none (an existing report's
 * Edit), the catalog as served: the objects are never read.
 */
export function useReportSource(
  catalog: UseDatasetCatalogResult,
  door: ReportNewDatasetDoor | undefined,
  locale: SupportedLocale,
): ReportSource {
  const client = useMetadataClient();
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  // The published objects, read once per mount and only for the new-report
  // page; the loader is state, so its identity never moves.
  const [load] = React.useState(() =>
    door
      ? () =>
          clientRef.current
            .list<unknown>('object')
            .then((rows) => (rows ?? []).map(readServedObject).filter((o): o is ServedObject => o !== null))
      : null,
  );
  const objects = usePickerLoad(load);
  const appPackageId = door?.appPackageId ?? null;
  const served = objects.status === 'loaded' ? objects.data : null;
  const appObjects = React.useMemo(() => appObjectsOf(served ?? [], appPackageId), [served, appPackageId]);
  const appObjectNames = React.useMemo(() => new Set(appObjects.map((o) => o.name)), [appObjects]);
  const hasDoor = !!door;
  const datasets = React.useMemo(
    () => (hasDoor ? appDatasetsFirst(catalog.datasets, appPackageId, appObjectNames) : catalog.datasets),
    [hasDoor, catalog.datasets, appPackageId, appObjectNames],
  );
  const knownObjects = React.useMemo(() => new Set((served ?? []).map((o) => o.name)), [served]);
  const unread =
    !!door && served !== null && !catalog.loading && appObjects.length > 0 && !readsAnyObject(catalog.datasets, appObjectNames);
  const reload = catalog.reload;
  return {
    datasets,
    loading: objects.status === 'loading',
    ...(unread && door
      ? {
          emptySource: (pickSource: (dataset: string) => void) => (
            <ReportSourceNewDataset
              objects={appObjects}
              knownObjects={knownObjects}
              door={door}
              locale={locale}
              onCreated={(name) => {
                reload?.();
                pickSource(name);
              }}
            />
          ),
        }
      : {}),
  };
}

/**
 * The block itself: one plain sentence, and New dataset on each of the app's
 * objects. A button opens the dialog on its object; the dialog's Create saves
 * and publishes the dataset into the report's package and hands its name on.
 */
export function ReportSourceNewDataset({
  objects,
  knownObjects,
  door,
  locale,
  onCreated,
}: {
  objects: ServedObject[];
  knownObjects: ReadonlySet<string>;
  door: ReportNewDatasetDoor;
  locale: SupportedLocale;
  onCreated: (name: string) => void;
}): React.ReactElement {
  const [openOn, setOpenOn] = React.useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2 pt-1">
      <p className="text-xs text-muted-foreground" data-testid="report-source-new-dataset-hint">
        {t('engine.studio.interfaces.newDataset.reportSourceHint', locale)}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {objects.map((o) => (
          <Button
            key={o.name}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setOpenOn(o.name)}
            data-testid={`report-source-new-dataset-${o.name}`}
          >
            <Plus className="h-3.5 w-3.5" />
            {tFormat('engine.studio.interfaces.newDataset.openOn', locale, { object: o.label ?? o.name })}
          </Button>
        ))}
      </div>
      <NewDatasetDialog
        open={openOn !== null}
        onOpenChange={(open) => {
          if (!open) setOpenOn(null);
        }}
        publishTo={{ pickPackage: door.pickPackage }}
        initialObject={openOn ?? undefined}
        knownObjects={knownObjects}
        locale={locale}
        onCreated={onCreated}
      />
    </div>
  );
}
