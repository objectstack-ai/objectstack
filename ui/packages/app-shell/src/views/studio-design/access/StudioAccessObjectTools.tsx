// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Studio's permission-set page adds to the object-permission table
 * (`ObjectTabTools`, objectstack#45242): set a whole row at once, set every
 * field of an object at once, find a row by name, a field entry's row
 * condition, and the object's default sharing under its name. Each writes the same definition the boxes write, so what it did
 * is undone the way a box's edit is.
 */

import * as React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  cn,
} from '@object-ui/components';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { t, useMetadataLocale } from '../../metadata-admin/i18n.js';
import { applyFieldBulk, type FieldBulkAction, type FieldPerm, type ObjectPerm } from '../../metadata-admin/permission-slice.js';
import type { ObjectTabTools } from '../../setup/permission-sets/objectTabTools.js';
import { withObjectBulk, type ObjectBulkAction, type SetDefinition } from '../../setup/permission-sets/permissionSetsModel.js';
import { studioOwdOverviewPath } from '../studioAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import type { StudioOverviewSharingModel } from './studioAccessOverviewModel.js';

const ROW_ACTIONS: ReadonlyArray<{ action: ObjectBulkAction; key: string }> = [
  { action: 'all', key: 'perm.bulk.all' },
  { action: 'read', key: 'perm.bulk.read' },
  { action: 'crud', key: 'perm.bulk.crud' },
  { action: 'none', key: 'perm.bulk.none' },
];

/** One row's shortcut menu. */
function ObjectRowBulkMenu({
  definition,
  object,
  label,
  onChange,
}: React.ComponentProps<ObjectTabTools['RowMenu']>): React.ReactElement {
  const locale = useMetadataLocale();
  const words = t('perm.col.bulk', locale);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label} ${words}`}
          className="ms-1.5 inline-flex h-6 items-center gap-0.5 whitespace-nowrap rounded px-1 text-xs font-normal text-primary hover:bg-muted"
          data-testid="permission-set-object-bulk"
        >
          {words}
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {ROW_ACTIONS.map(({ action, key }) => (
          <DropdownMenuItem
            key={action}
            title={action === 'all' ? t('perm.bulk.allTip', locale) : undefined}
            onSelect={() => onChange(withObjectBulk(definition, object, action))}
            data-testid={`permission-set-object-bulk-${action}`}
          >
            {t(key, locale)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const FIELD_ACTIONS: ReadonlyArray<{ action: FieldBulkAction; key: string }> = [
  { action: 'readable', key: 'perm.field.bulk.readable' },
  { action: 'writable', key: 'perm.field.bulk.writable' },
  { action: 'clear', key: 'perm.field.bulk.clear' },
];

/** The shortcuts over every field of one object. */
function FieldBulkButtons({
  definition,
  object,
  fields,
  onChange,
}: React.ComponentProps<ObjectTabTools['FieldShortcuts']>): React.ReactElement {
  const locale = useMetadataLocale();
  return (
    <div className="flex flex-wrap items-center gap-1">
      {FIELD_ACTIONS.map(({ action, key }) => (
        <Button
          key={action}
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-xs"
          disabled={fields.length === 0}
          onClick={() =>
            onChange({
              ...definition,
              fields: applyFieldBulk(
                (definition.fields ?? {}) as Record<string, FieldPerm>,
                object,
                definition.objects?.[object] as ObjectPerm | undefined,
                action,
                fields,
              ),
            } as SetDefinition)
          }
          data-testid={`permission-set-field-bulk-${action}`}
        >
          {t(key, locale)}
        </Button>
      ))}
    </div>
  );
}

/** Finds a row of the table by the object's label or name. */
function ObjectFilterInput({ value, onChange }: React.ComponentProps<ObjectTabTools['Filter']>): React.ReactElement {
  const locale = useMetadataLocale();
  const words = t('perm.filter.placeholder', locale);
  return (
    <Input
      type="search"
      value={value}
      placeholder={words}
      aria-label={words}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 w-56 max-w-full text-xs"
      data-testid="permission-set-object-filter"
    />
  );
}

/** Said in place of the rows when the filter leaves none. */
function NoObjectMatches(): React.ReactElement {
  const locale = useMetadataLocale();
  return (
    <p className="py-2 text-sm text-muted-foreground" data-testid="permission-set-object-filter-empty">
      {t('perm.filter.empty', locale)}
    </p>
  );
}

/**
 * Who sees an object's records before positions and sharing rules, under its name: the row's boxes
 * say what a holder may do, and this which records that reaches. An object of the package leads to
 * where its default is changed; another package's is only named.
 */
export function ObjectSharingNote({
  packageId,
  object,
  served,
}: {
  packageId: string;
  object: string;
  /** The served object, or `undefined` while it is unread: then there is nothing to say. */
  served: { packageId?: string; sharingModel: StudioOverviewSharingModel } | undefined;
}): React.ReactElement | null {
  const { c } = useStudioAccessCopy();
  if (!served) return null;
  const words = c('obj.sharing', { value: c(`owd.${served.sharingModel}`) });
  const className = 'block text-2xs font-normal text-muted-foreground';
  return served.packageId === packageId ? (
    <Link
      to={studioOwdOverviewPath(packageId, { object })}
      className={cn(className, 'hover:underline')}
      data-testid="studio-access-object-sharing"
    >
      {words}
    </Link>
  ) : (
    <span className={className} data-testid="studio-access-object-sharing">
      {words}
    </span>
  );
}

/** The heading over the row conditions. */
function FieldConditionHead(): React.ReactElement {
  const locale = useMetadataLocale();
  return (
    <th className="px-2 py-1 text-start font-normal" title={t('perm.field.when.tip', locale)}>
      {t('perm.field.when', locale)}
    </th>
  );
}

/** A field entry's row condition (`when`, objectstack#25866), or an offer to add one: it opens the editor under the row. */
function FieldConditionCell({
  condition,
  readable,
  fieldLabel,
  open,
  canEdit,
  onToggle,
}: React.ComponentProps<ObjectTabTools['ConditionCell']>): React.ReactElement {
  const locale = useMetadataLocale();
  if (!readable) {
    return (
      <span className="px-1.5 text-muted-foreground" title={t('perm.field.when.readOff', locale)}>
        —
      </span>
    );
  }
  const none = condition === '';
  return (
    <button
      type="button"
      // A condition is read by whoever sees the row; only adding one is a write.
      disabled={!canEdit && none}
      aria-expanded={open}
      aria-label={`${fieldLabel} ${t('perm.field.when', locale)}`}
      title={t(none ? 'perm.field.when.add' : 'perm.field.when.edit', locale)}
      onClick={onToggle}
      className={cn(
        'inline-flex max-w-60 items-center rounded px-1.5 py-0.5 text-start hover:bg-muted disabled:pointer-events-none disabled:opacity-50',
        none ? 'text-muted-foreground' : 'font-mono',
      )}
      data-testid="permission-set-field-condition"
    >
      <span className="truncate">{none ? t('perm.field.when.add', locale) : condition}</span>
    </button>
  );
}

/** The parts that hold no state of the page; the condition's editor and the row's note are the page's own. */
export const STUDIO_OBJECT_TOOLS: Omit<ObjectTabTools, 'conditionEditor' | 'rowNote'> = {
  Filter: ObjectFilterInput,
  NoMatches: NoObjectMatches,
  RowMenu: ObjectRowBulkMenu,
  FieldShortcuts: FieldBulkButtons,
  ConditionHead: FieldConditionHead,
  ConditionCell: FieldConditionCell,
};
