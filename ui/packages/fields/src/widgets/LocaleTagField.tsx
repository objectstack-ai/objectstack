/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  EmptyValue,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import type { TextFieldMetadata } from '@object-ui/types';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';
import type { FieldWidgetComponentProps } from './types.js';
import { loadLocaleSuggestions, type LocaleSuggestion } from './localeSuggestions.js';
import { rankedMatches } from './fillableMatch.js';
import { toDomProps } from './toDomProps.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/**
 * LocaleTagField — `locale-tag`: a text field that stores a language tag
 * (BCP-47, `en` / `zh-CN`), picked from the deployment's languages or typed
 * (objectstack#39660, analysis 7408971705 (3), ruling E on #30527).
 *
 * The field stays `text`, and the widget narrows nothing: it SUGGESTS the
 * languages the deployment ships, the organization's language first
 * (`./localeSuggestions.ts`), and still commits any tag the person types, up
 * to the field's own `maxLength`. Never a closed select, and never a default
 * of its own: a create form shows the field's declared default, and the
 * widget fills nothing in.
 *
 *  - LOADING: the stored tag in a disabled box;
 *  - IDLE (no host fetch), FAILED (a reader the settings page refuses, among
 *    others) or an empty list: the plain text box, with no notice;
 *  - LOADED: a picker that lists each language by its own name beside its
 *    tag, the organization's first, and offers "Use «text»" for a typed tag
 *    the list does not hold, after every listed option (the
 *    `free-text-combobox-census-39560` order);
 *  - a stored tag the list does not hold is kept and shown as written: a tag
 *    outside the list is a value the field accepts, not a mistake to flag;
 *  - a field that is not required and holds a tag offers Clear below the
 *    list, which commits `null`, so the value can go back to unset (a user's
 *    language then follows the deployment default again; objectstack#40303).
 *    A required field, or an empty one, never offers it.
 */

type LocaleCatalog =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; items: LocaleSuggestion[] };

interface SettledLocales {
  origin: ApiFetch;
  state: LocaleCatalog;
}

/**
 * Load the suggestions through the host fetch. Keyed on that fetch, the one
 * input the request is made from; the arm is derived on every render, so an
 * answer to an older fetch is never shown as the current one.
 */
function useLocaleCatalog(origin: ApiFetch | undefined): LocaleCatalog {
  const [settled, setSettled] = React.useState<SettledLocales | null>(null);

  React.useEffect(() => {
    if (typeof origin !== 'function') return;
    let cancelled = false;
    loadLocaleSuggestions(origin).then(
      (items) => {
        if (!cancelled) setSettled({ origin, state: { status: 'loaded', items } });
      },
      () => {
        if (!cancelled) setSettled({ origin, state: { status: 'error' } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [origin]);

  if (typeof origin !== 'function') return { status: 'idle' };
  return settled && settled.origin === origin ? settled.state : { status: 'loading' };
}

/** What one language reads as: its name beside its tag, or the tag alone. */
function suggestionText(item: { value: string; label: string }): string {
  return item.label && item.label !== item.value ? `${item.label} (${item.value})` : item.value;
}

export function LocaleTagField({
  value,
  onChange,
  readonly,
  className,
  error,
  ...props
}: FieldWidgetComponentProps<string>) {
  const ctx = React.useContext(SchemaRendererContext);
  const { t } = useFieldTranslation();
  const catalog = useLocaleCatalog(ctx?.apiFetch);
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const current = typeof value === 'string' ? value : '';
  const testId = 'locale-tag';
  // The field's declared ceiling (`maxLength`, 16 on a notification template),
  // put on whichever element takes the typed text, as `TextField` does.
  const maxLength = (props.field as TextFieldMetadata | undefined)?.maxLength;
  const required = (props.field as TextFieldMetadata | undefined)?.required === true;

  const listed = catalog.status === 'loaded' ? catalog.items : null;
  const entry = listed?.find((item) => item.value === current);

  if (readonly) {
    if (!current) return <EmptyValue />;
    return (
      <span className={cn('text-sm', className)} data-testid={testId}>
        {entry ? suggestionText(entry) : current}
      </span>
    );
  }

  const domProps = toDomProps(props);
  const disabled = props.disabled;

  if (catalog.status === 'loading') {
    return (
      <Input
        {...domProps}
        data-testid={`${testId}-input`}
        value={current}
        disabled
        readOnly
        placeholder={t('common.loading')}
        className={className}
        aria-invalid={!!error}
      />
    );
  }

  if (!listed || listed.length === 0) {
    return (
      <Input
        {...domProps}
        data-testid={`${testId}-input`}
        value={current}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        maxLength={maxLength}
        className={className}
        aria-invalid={!!error}
      />
    );
  }

  const options = listed.map((item) => ({
    value: item.value,
    label: suggestionText(item),
    organization: item.organization,
  }));
  // A stored tag the list does not hold stays its own option, as written.
  if (current !== '' && !entry) options.unshift({ value: current, label: current, organization: false });

  const typed = search.trim();
  const filtered = rankedMatches(options, typed);
  // The typed tag is offered as written whenever it is not already a value.
  const offerTyped = typed !== '' && !options.some((option) => option.value === typed);
  const commit = (next: string | null) => {
    // `null` (Clear) is a real write here: the shared widget contract types
    // `onChange` as `(val: T)`, and other widgets send `null` the same way.
    onChange(next as string);
    setOpen(false);
    setSearch('');
  };
  // Back to unset: only for an optional field that holds a value.
  const offerClear = !required && current !== '';

  // DOM pass-through onto the trigger, the widget's focusable control
  // (objectui#3318). `name` is withheld: the trigger is a button, not a
  // submission control (the `ObjectRefField` reasoning).
  const { name: _domName, ...triggerDomProps } = domProps;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          {...triggerDomProps}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={!!error}
          data-testid={testId}
          disabled={disabled}
          className={cn('w-full min-w-0 justify-between font-normal', className)}
        >
          <span className={cn('truncate', !current && 'text-muted-foreground')}>
            {current ? (options.find((option) => option.value === current)?.label ?? current) : t('common.select')}
          </span>
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[200px] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t('table.search')}
            maxLength={maxLength}
            data-testid={`${testId}-search`}
          />
          <CommandList>
            {!offerTyped && filtered.length === 0 ? <CommandEmpty>{t('common.noResults')}</CommandEmpty> : null}
            {filtered.length > 0 ? (
              <CommandGroup>
                {filtered.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={`listed:${option.value}`}
                    onSelect={() => commit(option.value)}
                    data-organization={option.organization || undefined}
                  >
                    <Check className={cn('me-2 h-4 w-4', current === option.value ? 'opacity-100' : 'opacity-0')} />
                    {option.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {/* Last, after every listed option: a real match is the row Enter commits. */}
            {offerTyped ? (
              <CommandGroup>
                <CommandItem value={`typed:${typed}`} onSelect={() => commit(typed)} data-testid={`${testId}-use-typed`}>
                  {t('fields.preferenceOption.useTyped', { value: typed })}
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
          {/* Below the list, not a row of it, as the lookup picker's footer
              Clear: the typed row stays the list's last. */}
          {offerClear ? (
            <button
              type="button"
              className="flex w-full items-center justify-center gap-1.5 border-t px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-destructive"
              onClick={() => commit(null)}
              data-testid={`${testId}-clear`}
            >
              <X className="size-3.5" />
              {t('lookup.clear', { defaultValue: 'Clear' })}
            </button>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default LocaleTagField;
