/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The cross-object picker that sets an empty `referenceVia` pointer pair
 * (`RecordPointerField` draws it; `recordPointerPair.ts` holds the pair rules).
 *
 * Invariants:
 * - One search box over the records of every searchable object, each hit
 *   labelled with its object. The hits are global search's: the same
 *   `useRecordSearch` read the command palette, the search page and the
 *   `global:search` block mount, over the same object scope as that block
 *   (the whole registry, read once the user types). No second search path.
 * - Only what that read answers is offered. The platform's search door
 *   (`GET /api/v1/search`, `searchAll`) asks the caller's object read and runs
 *   each object's query under the caller's row access, so a record the user
 *   cannot read is never a hit; a hit's label is gated by the user's field
 *   read policy, as in global search.
 * - A pick hands back the hit's object and id together (`onPick`): the caller
 *   writes both halves in one change.
 * - Strings come from existing pack keys, byte-identical to the `en` pack
 *   (`pnpm check:i18n-keys`).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  ObjectIconTile,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@object-ui/components';
import { createSafeTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { useMetadata, useRecordSearch, type RecordSearchHit } from '@object-ui/react';

const usePickerTranslation = createSafeTranslation(
  {
    'lookup.selectRecord': 'Select record',
    'table.search': 'Search…',
    'console.commandPalette.searching': 'Searching…',
    'lookup.noRecords': 'No records found',
  },
  'lookup.selectRecord',
);

/** Nothing to search until the picker is open and the user types. */
const NO_OBJECTS: unknown[] = [];

export interface RecordPointerPickerProps {
  /** The field's label, for the trigger's accessible name. */
  label: string;
  /** The form's data source: global search reads through it. */
  dataSource: unknown;
  /** Called with the picked record's object and id, together. */
  onPick: (picked: { objectName: string; recordId: string }) => void;
}

/**
 * Hits grouped by object, in the order the search ranked their first hit. A
 * group is headed by its object's plural label, or the hit's object label.
 */
function groupByObject(
  hits: RecordSearchHit[],
  objects: readonly unknown[],
): Array<{ objectName: string; heading: string; hits: RecordSearchHit[] }> {
  const pluralOf = (name: string): string | undefined => {
    const def = objects.find((o) => (o as { name?: unknown } | null)?.name === name) as { pluralLabel?: unknown } | undefined;
    return typeof def?.pluralLabel === 'string' && def.pluralLabel.trim() !== '' ? def.pluralLabel : undefined;
  };
  const groups = new Map<string, { objectName: string; heading: string; hits: RecordSearchHit[] }>();
  for (const hit of hits) {
    let group = groups.get(hit.objectName);
    if (!group) {
      group = { objectName: hit.objectName, heading: pluralOf(hit.objectName) ?? hit.objectLabel, hits: [] };
      groups.set(hit.objectName, group);
    }
    group.hits.push(hit);
  }
  return [...groups.values()];
}

export function RecordPointerPicker({ label, dataSource, onPick }: RecordPointerPickerProps) {
  const { t } = usePickerTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const metadata = useMetadata();
  const { ensureType } = metadata;

  // The object registry is read once the user types, as the `global:search`
  // block reads it: opening a form does not load it.
  const searching = open && query.trim() !== '';
  useEffect(() => {
    if (searching) void ensureType('object');
  }, [searching, ensureType]);
  const metadataObjects = searching ? metadata.objects : NO_OBJECTS;
  const objects = useMemo(() => metadataObjects || NO_OBJECTS, [metadataObjects]);

  const perms = usePermissions();
  const { results, isSearching } = useRecordSearch({
    query: open ? query : '',
    objects,
    dataSource,
    enabled: Boolean(dataSource),
    fieldReadPolicy: perms,
  });
  const groups = useMemo(() => groupByObject(results, objects), [results, objects]);
  const placeholder = String(t('lookup.selectRecord'));

  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label ? `${label}: ${placeholder}` : placeholder}
          data-record-pointer-picker=""
          className="min-h-[44px] w-full max-w-md justify-between px-3 font-normal text-muted-foreground sm:min-h-9"
        >
          <span className="truncate">{placeholder}</span>
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-(--radix-popover-content-available-height) min-h-[min(18rem,var(--radix-popover-content-available-height,100dvh))] w-[var(--radix-popover-trigger-width)] min-w-[min(18rem,var(--radix-popover-content-available-width,100vw))] max-w-(--radix-popover-content-available-width) flex-col p-0"
        data-record-pointer-picker-panel=""
      >
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={String(t('table.search'))} />
          <CommandList className="max-h-[min(360px,60dvh)]">
            {isSearching && (
              <div className="px-3 py-2 text-xs text-muted-foreground" role="status">
                {String(t('console.commandPalette.searching'))}
              </div>
            )}
            {!isSearching && query.trim().length >= 2 && results.length === 0 && (
              <CommandEmpty>{String(t('lookup.noRecords'))}</CommandEmpty>
            )}
            {groups.map((group) => (
              <CommandGroup key={group.objectName} heading={group.heading}>
                {group.hits.map((hit) => (
                  <CommandItem
                    key={`${hit.objectName}:${hit.recordId}`}
                    value={`${hit.objectName}:${hit.recordId}`}
                    data-record-pointer-hit={`${hit.objectName}:${hit.recordId}`}
                    className="min-h-[44px] gap-3 sm:min-h-0"
                    onSelect={() => {
                      onPick({ objectName: hit.objectName, recordId: hit.recordId });
                      setOpen(false);
                      setQuery('');
                    }}
                  >
                    <ObjectIconTile icon={hit.icon} color={hit.color} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{hit.display}</p>
                      {hit.subtitle && <p className="truncate text-xs text-muted-foreground">{hit.subtitle}</p>}
                    </div>
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {hit.objectLabel}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
