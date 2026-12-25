// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's Work Queues, Assignment Rules and Sharing Rules lists: one line above
 * the rows when installed apps have items of that kind in force
 * (objectstack#44746).
 *
 * Each list shows the organization's own records. What a package declares is a
 * metadata item with no record behind it, and Setup carries no metadata catalog
 * (ADR-0146 D1), so a list could read empty while an app's queue and rules were
 * routing and sharing records. The line says how many there are and opens
 * Studio's list of that type; it lists none of them.
 *
 * ## Which items count
 *
 * The ones the platform's own readers act on (`ownership-queue-service.ts` and
 * `sharing-rule-service.ts` in plugin-sharing, `assignment-rules.ts` in
 * objectql):
 *
 * - served by `GET /meta/:type`, which leaves out a disabled package's items;
 * - declared by a package (`_packageId`);
 * - not declared `active: false`;
 * - not switched off in the activation ledger, `sys_metadata_activation`: a row
 *   of the type and name with `active` false (or a driver's 0). No row is on;
 * - for a sharing rule, not a name two packages declare: the platform serves
 *   neither of the two. Two queues of one name both count, because each
 *   package's own rules still route into its own queue.
 *
 * What only the server can tell still counts, and the server logs each case: a
 * declared sharing rule whose condition or recipient it cannot translate, or
 * whose name an organization's own rule holds, and an assignment rule on an
 * object without a `queue` column.
 *
 * ⛔ An answer that is not whole gives no number. While either read is in
 * flight, when either is refused, or when the ledger's answer is a partial
 * page, nothing is drawn.
 *
 * @module
 */

import * as React from 'react';
import { Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePermissions } from '@object-ui/permissions';
import { holderPackageOf } from './metadata-admin/permission-set-holder.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataTypePath } from './studio-design/studioAddress.js';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** The metadata type whose items an object's records stand beside. */
const DECLARED_TYPE_OF_OBJECT = {
  sys_queue: 'queue',
  sys_assignment_rule: 'assignment_rule',
  sys_sharing_rule: 'sharing_rule',
} as const;

export type InstalledItemType = (typeof DECLARED_TYPE_OF_OBJECT)[keyof typeof DECLARED_TYPE_OF_OBJECT];

/** The metadata type whose installed items the list of `objectName` tells of, or `undefined`. */
export function installedItemTypeOf(objectName: string): InstalledItemType | undefined {
  return Object.prototype.hasOwnProperty.call(DECLARED_TYPE_OF_OBJECT, objectName)
    ? DECLARED_TYPE_OF_OBJECT[objectName as keyof typeof DECLARED_TYPE_OF_OBJECT]
    : undefined;
}

/** The capability the console's `/studio` route admits its reader by (`studioEntry.ts`). */
const STUDIO_ENTRY_CAPABILITY = 'studio.access';

const ACTIVATION_LEDGER_OBJECT = 'sys_metadata_activation';
/** How many ledger rows of one type one read asks for; a longer answer gives no number. */
const LEDGER_PAGE_SIZE = 1000;

/** The slice of the metadata client the count reads. */
export interface InstalledItemsMetadataSource {
  list(type: string): Promise<unknown[]>;
}

/** The slice of a `DataSource` the count reads. */
export interface InstalledItemsDataSource {
  find(resource: string, params?: Record<string, unknown>): Promise<unknown>;
}

const isOff = (value: unknown): boolean => value === false || value === 0;

/** The names of `type` the ledger switches off. Rejects on an answer that may not hold every row. */
async function readSwitchedOffNames(source: InstalledItemsDataSource, type: InstalledItemType): Promise<Set<string>> {
  const answer = (await source.find(ACTIVATION_LEDGER_OBJECT, {
    $filter: { metadata_type: type },
    $top: LEDGER_PAGE_SIZE,
  })) as { data?: unknown; hasMore?: unknown; total?: unknown } | null | undefined;
  if (!Array.isArray(answer?.data)) throw new Error(`the ${ACTIVATION_LEDGER_OBJECT} read answered no rows array`);
  const rows = answer.data as Array<Record<string, unknown> | null>;
  if (answer.hasMore === true || (typeof answer.total === 'number' && answer.total > rows.length)) {
    throw new Error(`the ${ACTIVATION_LEDGER_OBJECT} read answered a partial page`);
  }
  const off = new Set<string>();
  for (const row of rows) {
    if (row?.metadata_type === type && typeof row.name === 'string' && isOff(row.active)) off.add(row.name);
  }
  return off;
}

/** How many items of `type` installed packages have in force. Rejects when either read fails. */
export async function countInstalledItemsInForce(
  type: InstalledItemType,
  metadata: InstalledItemsMetadataSource,
  data: InstalledItemsDataSource,
): Promise<number> {
  const [items, off] = await Promise.all([metadata.list(type), readSwitchedOffNames(data, type)]);
  const holders = new Map<string, unknown[]>();
  for (const item of items as Array<{ name?: unknown; active?: unknown; _packageId?: unknown } | null>) {
    if (typeof item?.name !== 'string' || item.name === '' || holderPackageOf(item._packageId) === null) continue;
    holders.set(item.name, [...(holders.get(item.name) ?? []), item.active]);
  }
  let count = 0;
  for (const [name, declared] of holders) {
    if (off.has(name) || (type === 'sharing_rule' && declared.length > 1)) continue;
    count += declared.filter((active) => !isOff(active)).length;
  }
  return count;
}

/** The line's sentence for one type: a count family per type, so each language agrees with its own noun. */
function sentence(t: Translate, type: InstalledItemType, count: number): string {
  switch (type) {
    case 'queue':
      return t('console.objectView.installedItems.queue', { count });
    case 'assignment_rule':
      return t('console.objectView.installedItems.assignmentRule', { count });
    case 'sharing_rule':
      return t('console.objectView.installedItems.sharingRule', { count });
  }
}

export interface InstalledItemsNoteProps {
  /** The object whose list the line stands above; any object but the three draws and reads nothing. */
  objectName: string;
  metadata: InstalledItemsMetadataSource | null | undefined;
  data: InstalledItemsDataSource | null | undefined;
  /** The list's refresh counter: the count is read again when it moves. */
  refreshKey: number;
  t: Translate;
}

/**
 * The line above the list. The link is drawn only for a reader whose loaded
 * permissions hold the capability the Studio route admits by; anyone else reads
 * the same sentence without it.
 */
export function InstalledItemsNote({ objectName, metadata, data, refreshKey, t }: InstalledItemsNoteProps) {
  const type = installedItemTypeOf(objectName);
  // Read through a ref: neither source's identity is a reason to count again.
  const sources = React.useRef({ metadata, data });
  sources.current = { metadata, data };
  const ready = !!metadata && !!data;
  const [counted, setCounted] = React.useState<{ type: InstalledItemType; count: number } | null>(null);

  React.useEffect(() => {
    const { metadata: metadataSource, data: dataSource } = sources.current;
    if (!type || !ready || !metadataSource || !dataSource) return undefined;
    let cancelled = false;
    countInstalledItemsInForce(type, metadataSource, dataSource).then(
      (count) => { if (!cancelled) setCounted({ type, count }); },
      () => { if (!cancelled) setCounted(null); },
    );
    return () => { cancelled = true; };
  }, [type, ready, refreshKey]);

  const { isLoaded, systemPermissions } = usePermissions();
  if (!type || counted?.type !== type || counted.count === 0) return null;
  const opensStudio = isLoaded && systemPermissions?.includes(STUDIO_ENTRY_CAPABILITY) === true;
  return (
    <div
      className="flex items-start gap-2 border-b bg-muted/30 px-3 sm:px-4 py-2 text-sm text-muted-foreground"
      data-testid="installed-items-note"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0">
        {sentence(t, type, counted.count)}
        {opensStudio && (
          <>
            {' '}
            <Link
              to={studioMetadataTypePath(STUDIO_ALL_PACKAGES_SEGMENT, type)}
              className="font-medium text-primary underline-offset-4 hover:underline"
              data-testid="installed-items-note-link"
            >
              {t('console.objectView.installedItems.viewInStudio')}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
