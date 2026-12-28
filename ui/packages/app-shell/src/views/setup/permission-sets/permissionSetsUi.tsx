// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: what the list and the set page share — the page's
 * data and write capability (one context, provided by
 * `SetupPermissionSetsPage`), a set's source, and the words for a
 * high-privilege bit (the spec predicate's code, worded here).
 */

import * as React from 'react';
import { Badge, cn } from '@object-ui/components';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { sourceOf, type PositionSource, type ServedPosition } from '../positions/positionsModel.js';
import type { AnchorForbiddenBit } from '@objectstack/spec/security';
import type { PermissionSetsC } from './permissionSetsCopy.js';
import { usePermissionSetsCopy } from './permissionSetsCopy.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';
import type { SetupPermissionSetsData } from './useSetupPermissionSets.js';

export interface PermissionSetsContextValue {
  data: SetupPermissionSetsData;
  /** Whether this caller holds the authoring capability; the server decides each write. */
  canWrite: boolean;
}

export const PermissionSetsContext = React.createContext<PermissionSetsContextValue | null>(null);

export function usePermissionSetsContext(): PermissionSetsContextValue {
  const value = React.useContext(PermissionSetsContext);
  if (!value) throw new Error('usePermissionSetsContext: no SetupPermissionSetsPage above this component');
  return value;
}

/** The source of a set or a position, read against the page's package list. */
export function useSourceOf(): {
  set: (s: ServedPermissionSetUsage) => PositionSource;
  position: (p: ServedPosition) => PositionSource;
  capability: (c: { name: string; _packageId?: unknown }) => PositionSource;
} {
  const { data } = usePermissionSetsContext();
  return React.useMemo(
    () => ({
      set: (s: ServedPermissionSetUsage) => sourceOf(s, data.packages, { position: false }),
      position: (p: ServedPosition) => sourceOf(p, data.packages, { position: true }),
      capability: (cap: { name: string; _packageId?: unknown }) =>
        sourceOf(
          { name: cap.name, _packageId: typeof cap._packageId === 'string' ? cap._packageId : null },
          data.packages,
          { position: false },
        ),
    }),
    [data.packages],
  );
}

/** A position's display label: its served label, else its name. */
export function positionLabel(positionsByName: ReadonlyMap<string, ServedPosition>, name: string): string {
  const p = positionsByName.get(name);
  return typeof p?.label === 'string' && p.label ? p.label : name;
}

/** The words for one bit the predicate names: what the set "holds" (含…). */
export function bitWords(bit: AnchorForbiddenBit, c: PermissionSetsC, objectLabel: (name: string) => string): string {
  switch (bit.kind) {
    case 'system_permissions':
      return c('bit.system');
    case 'view_modify_all':
      return c('bit.viewModifyAll', { obj: objectLabel(bit.object) });
    case 'view_all_fields':
      return c('bit.viewAllFields', { obj: objectLabel(bit.object) });
    case 'delete_transfer':
      return c('bit.deleteTransfer', { obj: objectLabel(bit.object) });
    case 'export':
      return c('bit.export', { obj: objectLabel(bit.object) });
    case 'guest_wildcard':
      return c('bit.guestWildcard');
    case 'guest_edit':
      return c('bit.guestEdit', { obj: objectLabel(bit.object) });
    case 'guest_delete_own':
      return c('bit.guestDeleteOwn', { obj: objectLabel(bit.object) });
    case 'guest_company_scope':
      return c('bit.guestCompanyScope', { obj: objectLabel(bit.object) });
  }
}

/** The 高权限 tag of the list and the header. */
export function HighPrivilegeTag({ className }: { className?: string }): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  return (
    <Badge
      variant="outline"
      title={c('list.highTitle')}
      className={cn(
        'whitespace-nowrap border-transparent bg-red-50 text-[11px] font-normal text-red-700 dark:bg-red-950 dark:text-red-300',
        className,
      )}
      data-testid="permission-set-high"
    >
      {c('list.high')}
    </Badge>
  );
}

/**
 * Pending object drafts a host lays over the object registry. Studio passes the ones of the package it
 * edits, whose sets are drafts too; Setup, whose save takes effect at once, passes none.
 */
export const ObjectDraftsContext = React.createContext<readonly Record<string, any>[]>([]);

/** The object registry's rows with the host's drafts laid over them, by name; `unpublished` names those only a draft holds. */
export function useObjectRows(): { rows: readonly Record<string, any>[]; unpublished: ReadonlySet<string> } {
  const { items } = useMetadataType('object');
  const drafts = React.useContext(ObjectDraftsContext);
  return React.useMemo(() => {
    const served = (Array.isArray(items) ? items : []).filter((o) => o && typeof o.name === 'string');
    const drafted = new Map(drafts.map((d) => [d.name as string, d]));
    const names = new Set(served.map((o) => o.name as string));
    const added = drafts.filter((d) => !names.has(d.name));
    return {
      rows: [...served.map((o) => drafted.get(o.name) ?? o), ...added],
      unpublished: new Set(added.map((d) => d.name as string)),
    };
  }, [items, drafts]);
}

/** Object labels, by name (`*` is every object), with the served `isSystem` mark and whether only a draft holds the object. */
export function useObjectLabels(): {
  label: (name: string) => string;
  objects: Array<{ name: string; label: string; isSystem: boolean; unpublished: boolean }>;
} {
  const { c } = usePermissionSetsCopy();
  const { rows, unpublished } = useObjectRows();
  return React.useMemo(() => {
    const objects = rows.map((o) => ({
      name: o.name as string,
      label: typeof o.label === 'string' && o.label ? o.label : (o.name as string),
      isSystem: o.isSystem === true,
      unpublished: unpublished.has(o.name),
    }));
    const byName = new Map(objects.map((o) => [o.name, o.label]));
    return {
      objects,
      label: (name: string) => (name === '*' ? c('obj.wildcard') : byName.get(name) ?? name),
    };
  }, [rows, unpublished, c]);
}
