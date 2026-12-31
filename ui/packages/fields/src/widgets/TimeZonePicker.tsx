/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import { useFieldTranslation } from './useFieldTranslation.js';
import {
  loadTimeZoneCities,
  loadedTimeZoneCities,
  timeZoneKey,
  timeZoneLabel,
  timeZoneMatches,
  timeZoneOptions,
  type TimeZoneOption,
} from './timeZones.js';

const NO_OPTIONS: readonly TimeZoneOption[] = [];

export interface TimeZonePickerProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'children'> {
  /** The stored IANA zone id; empty when none is stored. */
  value?: string | null;
  /** Called with the zone id the person picked, never with free text or a blank. */
  onChange: (zone: string) => void;
  /** Zones to list first, under the labels given here. Every other zone follows. */
  commonZones?: readonly TimeZoneOption[];
}

/** The city names of `language`; `undefined` until they are loaded. */
function useTimeZoneCities(language: string) {
  const [, setLoads] = useState(0);
  useEffect(() => {
    let live = true;
    // English is loaded beside the reader's language: a city is found by either.
    // A table that cannot be fetched leaves the names the zone ids spell.
    void Promise.allSettled([loadTimeZoneCities(language), loadTimeZoneCities('en')]).then(() => {
      if (live) setLoads((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [language]);
  return loadedTimeZoneCities(language);
}

/**
 * TimeZonePicker: a searchable list of every IANA time zone, named by its city
 * in the reader's language and found by that name, the English one or the zone
 * id (`上海`, `Shanghai`, `Asia/Shanghai`).
 *
 * It stores what is picked and nothing else, so it cannot hold a value that is
 * no time zone. A stored value the list does not hold is shown as stored.
 */
export function TimeZonePicker({
  value,
  onChange,
  commonZones = NO_OPTIONS,
  className,
  ...triggerProps
}: TimeZonePickerProps) {
  const { t, language } = useFieldTranslation();
  const cities = useTimeZoneCities(language || 'en');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  // Naming every zone reads each one's offset, so it waits for the list to open.
  const options = useMemo(
    () => (open ? timeZoneOptions(commonZones, cities) : { common: NO_OPTIONS, rest: [] }),
    [open, commonZones, cities],
  );
  const matching = (list: readonly TimeZoneOption[]) => list.filter((option) => timeZoneMatches(option, search, cities));
  const common = matching(options.common);
  const rest = matching(options.rest);

  const current = value ? timeZoneKey(value) : undefined;
  const currentLabel = value
    ? commonZones.find((option) => timeZoneKey(option.value) === current)?.label ?? timeZoneLabel(value, cities)
    : t('common.select');

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };
  const item = (option: TimeZoneOption) => {
    const selected = timeZoneKey(option.value) === current;
    return (
      <CommandItem
        key={option.value}
        value={option.value}
        onSelect={() => {
          close(false);
          if (!selected) onChange(option.value);
        }}
      >
        <Check className={cn('me-2 h-4 w-4 shrink-0', selected ? 'opacity-100' : 'opacity-0')} />
        <span className="min-w-0 flex-1 truncate">{option.label}</span>
        {option.label === option.value ? null : (
          <span dir="ltr" className="ms-2 max-w-[50%] truncate text-xs text-muted-foreground">
            {option.value}
          </span>
        )}
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={close}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          {...triggerProps}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn('w-full min-w-0 justify-between px-3 font-normal', className)}
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={t('table.search')} />
          <CommandList>
            {common.length + rest.length === 0 ? <CommandEmpty>{t('common.noResults')}</CommandEmpty> : null}
            {common.length > 0 ? <CommandGroup>{common.map(item)}</CommandGroup> : null}
            {common.length > 0 && rest.length > 0 ? <CommandSeparator /> : null}
            {rest.length > 0 ? <CommandGroup>{rest.map(item)}</CommandGroup> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
