/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A dashboard filter's option list when its source holds more distinct values
 * than one read brings back (objectstack#42822): the first page, and a search
 * box that asks the server for the rest. A list that fits in one read keeps the
 * bar's plain `Select`.
 */

import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import { createSafeTranslation, useSafeTranslate } from '@object-ui/i18n';
import { Check, ChevronDown, Loader2, RotateCcw } from 'lucide-react';

export interface FilterOption {
  value: string;
  label: string;
}

const useCutNoteT = createSafeTranslation(
  { 'list.dataLimitReached': 'Showing first {{limit}} records. More data may be available.' },
  'list.dataLimitReached',
);

/** The record pickers' search debounce (`useRecordQuery`). */
const SEARCH_DEBOUNCE_MS = 300;

/** The clear row's value. An option's value is never empty (`pairOptionRows`). */
const ALL_ROW = '';

export interface FilterOptionSearchProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The filter's name: the trigger's accessible name. */
  label: string;
  /** The trigger's visible text. */
  text: string;
  testId: string;
  value: string | undefined;
  /** The first page of options, as read (not localized). */
  options: FilterOption[];
  /** The options whose text matches the term, as read; `null` when the read failed. */
  search: (term: string) => Promise<FilterOption[] | null>;
  /** Changes when the same term may have another answer. */
  searchKey: string;
  /** Set when the search covers `options` only: the limit that read stopped at, which the list then states. */
  cutAt: number | undefined;
  localize: (options: FilterOption[]) => FilterOption[];
  /** Hands back the option as read; `undefined` clears the filter. */
  onPick: (option: FilterOption | undefined) => void;
  /** The bar's phone touch-target classes. */
  targetClassName: string;
}

export function FilterOptionSearch({
  open, onOpenChange, label, text, testId, value, options, search, searchKey, cutAt, localize, onPick, targetClassName,
}: FilterOptionSearchProps) {
  const tt = useSafeTranslate();
  const { t } = useCutNoteT();
  const [term, setTerm] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; options: FilterOption[] | null } | null>(null);
  const searchRef = useRef(search);
  useEffect(() => { searchRef.current = search; });

  const wanted = open ? term.trim() : '';
  const key = `${searchKey}\n${attempt}\n${wanted}`;
  // Each term is its own run: the cleanup drops both a term still in the
  // debounce and an answer still on its way, so an older answer never lands
  // over a newer one.
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = setTimeout(() => {
      void searchRef.current(wanted).then((found) => {
        if (current) setAnswer({ key, options: found });
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted, key]);

  // Rows are drawn only when they answer the term in the box, so Enter can
  // never take a row of the term before it.
  const settled = !wanted || answer?.key === key;
  const asRead = !wanted ? options : settled ? answer?.options ?? [] : [];
  const failed = !!wanted && settled && !answer?.options;
  const shown = localize(asRead);
  const setOpen = (next: boolean) => {
    if (!next) setTerm('');
    onOpenChange(next);
  };
  const pick = (option: FilterOption | undefined) => {
    onPick(option);
    setOpen(false);
  };

  const row = (option: FilterOption, choose: () => void) => (
    <CommandItem key={option.value} value={option.value} onSelect={choose} className={targetClassName}>
      <Check className={cn((value ?? ALL_ROW) === option.value ? 'opacity-100' : 'opacity-0')} />
      <span className="min-w-0 break-words">{option.label}</span>
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* Drawn as the bar's other filters draw their `SelectTrigger`. */}
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          data-testid={testId}
          className={cn(
            'h-8 w-auto min-w-32 justify-between gap-0 border-input px-3 py-2 font-normal hover:bg-background hover:text-foreground',
            targetClassName,
          )}
        >
          <span className="line-clamp-1">{text}</span>
          <ChevronDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      {/* The plain `Select` keeps its list 10 px off the window's edge; so does this one. */}
      <PopoverContent align="start" collisionPadding={10} className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter={false} defaultValue={value ?? ALL_ROW}>
          <CommandInput value={term} onValueChange={setTerm} placeholder={tt('table.search', 'Search…')} />
          <CommandList>
            {failed && (
              <div role="alert" className="flex justify-center py-4">
                <Button variant="ghost" size="sm" className={targetClassName} onClick={() => setAttempt((n) => n + 1)}>
                  <RotateCcw />
                  {tt('common.retry', 'Retry')}
                </Button>
              </div>
            )}
            {settled
              ? !failed && <CommandEmpty>{tt('table.noResults', 'No results found')}</CommandEmpty>
              : (
                <div role="status" aria-label={tt('common.loading', 'Loading…')} className="flex justify-center py-6">
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                </div>
              )}
            <CommandGroup>
              {!wanted && row({ value: ALL_ROW, label: tt('dashboard.filters.all', 'All') }, () => pick(undefined))}
              {shown.map((option, index) => row(option, () => pick(asRead[index])))}
            </CommandGroup>
          </CommandList>
          {cutAt !== undefined && (
            <p role="note" className="border-t px-3 py-2 text-xs text-muted-foreground">
              {t('list.dataLimitReached', { limit: cutAt })}
            </p>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
