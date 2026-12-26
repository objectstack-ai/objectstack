// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41806 (ADR-0168 R8, scenarios S30 and S46) — what disabling or
 * deleting a package does to access, said in its confirmation BEFORE the
 * administrator confirms.
 *
 * The customer's access adjustments live in an app's paired `.custom`
 * package. Disabling the pair withholds every one of them and deleting it
 * removes them: each adjusted cell returns to the app's value. A tightening
 * that stops applying WIDENS access back to the app's default, silently,
 * which is the fail-open risk R8; this block is its whole mitigation. So:
 *
 *  - each tightening is named, and each object whose default visibility
 *    returns to the app's (the #42040 ruling), with its direction;
 *  - widenings taken back are counted;
 *  - on Delete, every place outside the app that names one of its permission
 *    sets is named too (S30): after the app is uninstalled they grant nothing;
 *  - any tightening or default-visibility change listed asks for an explicit
 *    acknowledgement before the confirm is armed
 *    ({@link censusNeedsAcknowledgement}).
 *
 * The facts are the server's (`GET /security/package-access-census`,
 * `packages/runtime/src/domains/package-access-census.ts`); this module only
 * reads and words them. The census carries each item's declared label; the
 * names are said as the served lists say them in the reader's language
 * ({@link relabelCensus}, objectstack#44017), as every other Setup page does. While the read runs, or when it fails, one line says
 * so, so "nothing listed" never reads as "nothing changes".
 */

import * as React from 'react';
import { Checkbox, Label } from '@object-ui/components';
import { consoleApiFetch } from './metadataClientFactory.js';
import { t, tFormat, type SupportedLocale } from './i18n.js';

/** One adjusted cell in force, as the census door serves it. */
export interface CensusAdjustment {
  direction: 'tightening' | 'widening';
  type: 'object_extension' | 'position_extension' | 'permission_extension';
  name: string;
  label?: string;
  cell?: string;
  object?: string;
  objectLabel?: string;
  /** The field a `fields.` cell is about, as the served object labels it (set in the page, objectstack#44017). */
  fieldLabel?: string;
  set?: string;
  setLabel?: string;
  value?: unknown;
  appValue?: unknown;
}

/** A place outside the app that names one of its permission sets. */
export interface CensusReference {
  via: 'position_extension' | 'position';
  position: string;
  positionLabel?: string;
  package?: string;
  set: string;
  setLabel?: string;
}

/** The census door's answer. */
export interface PackageAccessCensus {
  package: string;
  kind: 'pair' | 'package';
  app: string;
  appLabel?: string;
  packageDisabled?: true;
  adjustments: CensusAdjustment[];
  counts: { tightenings: number; widenings: number; otherAdjustments: number; customFields: number };
  references: CensusReference[];
}

export type PackageAccessCensusState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; census: PackageAccessCensus };

/** `GET /api/v1/security/package-access-census?package=ID`. */
export async function readPackageAccessCensus(packageId: string): Promise<PackageAccessCensus> {
  const res = await consoleApiFetch()(
    `/api/v1/security/package-access-census?package=${encodeURIComponent(packageId)}`,
    { credentials: 'include', headers: { Accept: 'application/json' } },
  );
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok || payload?.success === false) throw new Error(`Request failed (${res.status})`);
  return (payload?.data ?? payload) as PackageAccessCensus;
}

/** The served lists the census names are said from: each item's `name`, `label` and, for objects, `fields`. */
export interface CensusLabelSource {
  objects?: readonly unknown[];
  permissions?: readonly unknown[];
  positions?: readonly unknown[];
}

/** The slice of the metadata store the census labels are read from. */
export interface CensusMetadataSource {
  ensureType(type: string): Promise<unknown[]>;
}

type Labelled = { name?: unknown; label?: unknown; fields?: unknown };

function labelIndex(items: readonly unknown[] | undefined): Map<string, Labelled> {
  const out = new Map<string, Labelled>();
  for (const raw of items ?? []) {
    const item = raw as Labelled | null;
    if (typeof item?.name === 'string' && item.name && !out.has(item.name)) out.set(item.name, item);
  }
  return out;
}

const labelOf = (item: Labelled | undefined): string | undefined =>
  typeof item?.label === 'string' && item.label.trim() ? item.label : undefined;

function fieldLabelOf(object: Labelled | undefined, field: string): string | undefined {
  const fields = object?.fields;
  if (!field || !fields || typeof fields !== 'object') return undefined;
  const def = Array.isArray(fields)
    ? (fields as Labelled[]).find((f) => f?.name === field)
    : ((fields as Record<string, Labelled>)[field] ?? undefined);
  return labelOf(def ?? undefined);
}

/**
 * objectstack#44017 — the census with every object, field, permission set and
 * position named as the served lists name it: those lists are translated for
 * the reader, the census answers the declared labels. A name the lists do not
 * hold keeps the census's label.
 */
export function relabelCensus(census: PackageAccessCensus, served: CensusLabelSource): PackageAccessCensus {
  const objects = labelIndex(served.objects);
  const sets = labelIndex(served.permissions);
  const positions = labelIndex(served.positions);
  const pick = (index: Map<string, Labelled>, name: string | undefined, fallback: string | undefined) =>
    (name ? labelOf(index.get(name)) : undefined) ?? fallback;
  const adjustments = census.adjustments.map((a): CensusAdjustment => {
    const own = a.type === 'object_extension' ? objects : a.type === 'position_extension' ? positions : sets;
    const next: CensusAdjustment = { ...a, label: pick(own, a.name, a.label) };
    if (a.object !== undefined) next.objectLabel = pick(objects, a.object, a.objectLabel);
    if (a.set !== undefined) next.setLabel = pick(sets, a.set, a.setLabel);
    const parts = (a.cell ?? '').split('.');
    if (parts[0] === 'fields' && a.object) {
      const field = fieldLabelOf(objects.get(a.object), parts[2] ?? '');
      if (field) next.fieldLabel = field;
    }
    return next;
  });
  const references = census.references.map((r): CensusReference => ({
    ...r,
    positionLabel: pick(positions, r.position, r.positionLabel),
    setLabel: pick(sets, r.set, r.setLabel),
  }));
  return { ...census, adjustments, references };
}

/** The served lists, each as far as it could be read: a list that fails names nothing. */
async function readCensusLabels(metadata: CensusMetadataSource | null | undefined): Promise<CensusLabelSource> {
  if (!metadata) return {};
  const [objects, permissions, positions] = await Promise.all(
    ['object', 'permission', 'position'].map((type) => metadata.ensureType(type).catch(() => [] as unknown[])),
  );
  return { objects, permissions, positions };
}

/**
 * The census of `packageId`, read again each time the confirmation mounts,
 * its names said from `metadata`'s served lists (objectstack#44017). The store
 * is read through a ref, so the read keys on the package id alone
 * (ui/AGENTS.md #10).
 */
export function usePackageAccessCensus(packageId: string, metadata?: CensusMetadataSource | null): PackageAccessCensusState {
  const [state, setState] = React.useState<PackageAccessCensusState>({ status: 'loading' });
  const metadataRef = React.useRef(metadata);
  React.useEffect(() => {
    metadataRef.current = metadata;
  });
  React.useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    Promise.all([readPackageAccessCensus(packageId), readCensusLabels(metadataRef.current)])
      .then(([census, served]) => {
        if (cancelled) return;
        const ok = census && Array.isArray(census.adjustments) && Array.isArray(census.references) && census.counts;
        setState(ok ? { status: 'ready', census: relabelCensus(census, served) } : { status: 'failed' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [packageId]);
  return state;
}

const isDefaultVisibility = (a: CensusAdjustment) => a.type === 'object_extension';

/**
 * Does the confirmation need the explicit acknowledgement (#41806 scope 4,
 * the #42040 addition)? Yes when a tightening stops applying or an object's
 * default visibility returns to the app's. Never while the census is read or
 * when it fails: those say so in a line, and the door itself is unchanged.
 */
export function censusNeedsAcknowledgement(state: PackageAccessCensusState): boolean {
  if (state.status !== 'ready') return false;
  return state.census.adjustments.some((a) => a.direction === 'tightening' || isDefaultVisibility(a));
}

const CELL_KEYS: Record<string, string> = {
  allowRead: 'cellRead',
  allowCreate: 'cellCreate',
  allowEdit: 'cellEdit',
  allowDelete: 'cellDelete',
  allowDeleteOwn: 'cellDeleteOwn',
  allowRestoreOwnDeleted: 'cellRestoreOwnDeleted',
  allowExport: 'cellExport',
  viewAllRecords: 'cellViewAll',
  modifyAllRecords: 'cellModifyAll',
  readScope: 'cellReadScope',
  writeScope: 'cellWriteScope',
  readable: 'cellReadable',
  editable: 'cellEditable',
};

const K = 'engine.packages.detail.census';

/** A default-visibility value in words (the permission editor's `perm.owd.*` copy), else as served. */
function visibilityWords(value: unknown, locale: SupportedLocale): string {
  const key = `perm.owd.${String(value ?? '')}`;
  const words = t(key, locale);
  return words && words !== key ? words : String(value ?? '');
}

/** One tightening (or default-visibility change), worded from the cell. */
export function describeCensusAdjustment(a: CensusAdjustment, locale: SupportedLocale): string {
  const target = a.label ?? a.name;
  const cell = a.cell ?? '';
  const parts = cell.split('.');
  const section = parts[0];
  if (isDefaultVisibility(a)) {
    return tFormat(`${K}.defaultVisibility`, locale, {
      object: a.label ?? a.name,
      value: visibilityWords(a.value, locale),
      appValue: visibilityWords(a.appValue, locale),
      direction: t(a.direction === 'tightening' ? `${K}.directionWider` : `${K}.directionNarrower`, locale),
    });
  }
  if (section === 'removeSets') {
    return tFormat(`${K}.removedSet`, locale, { position: target, set: a.setLabel ?? a.set ?? parts.slice(1).join('.') });
  }
  if (section === 'addSets') {
    return tFormat(`${K}.addedSet`, locale, { position: target, set: a.setLabel ?? a.set ?? parts.slice(1).join('.') });
  }
  if (section === 'objects' || section === 'fields') {
    const leaf = parts[parts.length - 1] ?? '';
    const cellKey = CELL_KEYS[leaf];
    const what = section === 'fields' ? `${a.objectLabel ?? a.object ?? ''}.${a.fieldLabel ?? parts[2] ?? ''}` : a.objectLabel ?? a.object ?? '';
    return tFormat(`${K}.cell`, locale, {
      set: target,
      object: what,
      cell: cellKey ? t(`${K}.${cellKey}`, locale) : leaf,
      value: typeof a.value === 'boolean' ? t(a.value ? `${K}.valueOn` : `${K}.valueOff`, locale) : String(a.value ?? ''),
      appValue: typeof a.appValue === 'boolean' ? t(a.appValue ? `${K}.valueOn` : `${K}.valueOff`, locale) : String(a.appValue ?? ''),
    });
  }
  if (section === 'systemPermissions') {
    return tFormat(`${K}.systemPermission`, locale, { set: target, permission: parts.slice(1).join('.') });
  }
  if (section === 'tabPermissions') {
    return tFormat(`${K}.tab`, locale, { set: target, tab: parts.slice(1).join('.'), value: String(a.value ?? '') });
  }
  return tFormat(`${K}.generic`, locale, { target, cell });
}

/** One outside reference (S30), worded. */
function describeReference(r: CensusReference, locale: SupportedLocale): string {
  return tFormat(r.via === 'position_extension' ? `${K}.referenceAdded` : `${K}.referencePosition`, locale, {
    position: r.positionLabel ?? r.position,
    set: r.setLabel ?? r.set,
  });
}

/**
 * The census block of the Disable (`mode: 'disable'`) and Delete
 * (`mode: 'delete'`) confirmations. Draws nothing for a package with no
 * access adjustment and no outside reference.
 */
export function PackageAccessCensusSummary({
  state,
  mode,
  locale,
  acknowledged,
  onAcknowledgedChange,
}: {
  state: PackageAccessCensusState;
  mode: 'disable' | 'delete';
  locale: SupportedLocale;
  acknowledged: boolean;
  onAcknowledgedChange: (v: boolean) => void;
}) {
  const ackId = React.useId();
  if (state.status === 'loading') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-census-loading">
        {t(`${K}.loading`, locale)}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-census-failed">
        {t(mode === 'disable' ? `${K}.failedDisable` : `${K}.failedDelete`, locale)}
      </p>
    );
  }
  const { census } = state;
  const app = census.appLabel ?? census.app;
  const references = mode === 'delete' ? census.references : [];
  const tightenings = census.adjustments.filter((a) => a.direction === 'tightening' && !isDefaultVisibility(a));
  const visibility = census.adjustments.filter(isDefaultVisibility);
  const widenings = census.adjustments.filter((a) => a.direction === 'widening' && !isDefaultVisibility(a));
  const accessCount = census.counts.tightenings + census.counts.widenings + census.counts.otherAdjustments - visibility.length;
  const hasAdjustments = census.adjustments.length > 0;
  if (!hasAdjustments && references.length === 0 && !census.packageDisabled) return null;
  const needsAck = censusNeedsAcknowledgement(state);

  return (
    <div className="grid gap-2 text-sm" data-testid="pkg-census">
      {census.packageDisabled && census.kind === 'pair' && (
        <p className="text-xs text-muted-foreground" data-testid="pkg-census-disabled">
          {t(mode === 'disable' ? `${K}.alreadyDisabled` : `${K}.alreadyDisabledDelete`, locale)}
        </p>
      )}
      {mode === 'delete' && census.kind === 'pair' && hasAdjustments && (
        <p data-testid="pkg-census-holds">
          {tFormat(`${K}.holds`, locale, {
            app,
            access: Math.max(accessCount, 0),
            visibility: visibility.length,
            fields: census.counts.customFields,
          })}
        </p>
      )}
      {hasAdjustments && (
        <div
          role="alert"
          className="grid gap-1 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive"
          data-testid="pkg-census-adjustments"
        >
          <p className="font-medium">{t(mode === 'disable' ? `${K}.headlineDisable` : `${K}.headlineDelete`, locale)}</p>
          {tightenings.length > 0 && (
            <div data-testid="pkg-census-tightenings">
              <p>{tFormat(`${K}.tightenings`, locale, { count: tightenings.length })}</p>
              <ul className="ms-4 grid max-h-32 list-disc gap-0.5 overflow-y-auto">
                {tightenings.map((a, i) => (
                  <li key={`${a.type}:${a.name}:${a.cell ?? ''}:${i}`} className="break-words" data-testid="pkg-census-tightening">
                    {describeCensusAdjustment(a, locale)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {visibility.length > 0 && (
            <div data-testid="pkg-census-visibility">
              <p>{tFormat(`${K}.visibility`, locale, { count: visibility.length })}</p>
              <ul className="ms-4 grid max-h-24 list-disc gap-0.5 overflow-y-auto">
                {visibility.map((a) => (
                  <li key={`vis:${a.name}`} className="break-words" data-testid="pkg-census-visibility-item">
                    {describeCensusAdjustment(a, locale)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {widenings.length > 0 && (
            <p data-testid="pkg-census-widenings">{tFormat(`${K}.widenings`, locale, { count: widenings.length })}</p>
          )}
          <p data-testid="pkg-census-after">{t(mode === 'disable' ? `${K}.afterDisable` : `${K}.afterDelete`, locale)}</p>
        </div>
      )}
      {references.length > 0 && (
        <div className="grid gap-1 rounded-md border p-2 text-xs" data-testid="pkg-census-references">
          <p>{tFormat(`${K}.references`, locale, { count: references.length, app })}</p>
          <ul className="ms-4 grid max-h-24 list-disc gap-0.5 overflow-y-auto">
            {references.map((r, i) => (
              <li key={`${r.via}:${r.position}:${r.set}:${i}`} className="break-words" data-testid="pkg-census-reference">
                {describeReference(r, locale)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {needsAck && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={ackId}
            checked={acknowledged}
            onCheckedChange={(v) => onAcknowledgedChange(v === true)}
            data-testid="pkg-census-acknowledge"
            className="mt-0.5"
          />
          <Label htmlFor={ackId} className="text-sm font-normal">
            {t(mode === 'disable' ? `${K}.acknowledgeDisable` : `${K}.acknowledgeDelete`, locale)}
          </Label>
        </div>
      )}
    </div>
  );
}
