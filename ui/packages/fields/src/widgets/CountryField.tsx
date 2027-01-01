/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A country chosen from the ISO 3166-1 list, under the reader's own names
 * (objectstack#47108). Two fields draw it: the country of an address
 * ({@link CountryPicker}, which also takes a country the list does not have)
 * and a text field whose value domain is the country code ({@link CountryField}).
 */

import React from 'react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  EmptyValue,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import { useDisplayLocale } from '@object-ui/i18n';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { useFieldTranslation } from './useFieldTranslation.js';
import { COUNTRY_CODE_VALUE_DOMAIN, countryCodes, countryName, isCountryCode } from './address-format.js';

/** Whether `field` is a text field the `iso_3166_alpha2` domain governs. */
export function isCountryCodeField(field: unknown): boolean {
  return (field as { valueDomain?: unknown } | null | undefined)?.valueDomain === COUNTRY_CODE_VALUE_DOMAIN;
}

/** Lower case, no accents: "cote d'ivoire" finds "Côte d’Ivoire". */
function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'").trim().toLowerCase();
}

interface CountryOption {
  code: string;
  label: string;
  /** The reader's name and the English one, so either finds the country. */
  names: string[];
}

function countryOptions(locale: string): CountryOption[] {
  return countryCodes()
    .map((code) => {
      const label = countryName(code, locale);
      return { code, label, names: [searchable(label), searchable(countryName(code, 'en'))] };
    })
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}

/** The best match first: the code or a whole name, then a name's start, then any part of one. */
function matching(options: CountryOption[], query: string): { found: CountryOption[]; exact: boolean } {
  const wanted = searchable(query);
  if (!wanted) return { found: options, exact: false };
  const ranked: CountryOption[][] = [[], [], []];
  for (const option of options) {
    if (option.code.toLowerCase() === wanted || option.names.includes(wanted)) ranked[0].push(option);
    else if (option.names.some((name) => name.startsWith(wanted))) ranked[1].push(option);
    else if (option.names.some((name) => name.includes(wanted))) ranked[2].push(option);
  }
  return { found: ranked.flat(), exact: ranked[0].length > 0 };
}

export interface CountryPickerProps
  extends Omit<React.ComponentProps<typeof Button>, 'onChange' | 'children'> {
  /** The chosen country's code, when the value is one of the list's. */
  code?: string;
  /** What the closed control shows; blank shows the placeholder. */
  text: string;
  placeholder?: string;
  locale: string;
  onPick: (code: string) => void;
  /** Take a country the list does not have, as typed. Absent, only the list is offered. */
  onTyped?: (text: string) => void;
  /** Empty the value. Absent, no Clear is offered. */
  onClear?: () => void;
}

export function CountryPicker({
  code,
  text,
  placeholder,
  locale,
  onPick,
  onTyped,
  onClear,
  className,
  ...triggerProps
}: CountryPickerProps) {
  const { t } = useFieldTranslation();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  // Named once per reader's language, and only once the list is opened.
  const options = React.useMemo(() => (open ? countryOptions(locale) : []), [open, locale]);
  const { found, exact } = matching(options, search);
  const typed = search.trim();
  const offerTyped = !!onTyped && typed !== '' && !exact;

  const end = (write: () => void) => {
    write();
    setOpen(false);
    setSearch('');
  };

  // `modal`: the popover is its own scroll-lock layer. Portalled out of a modal
  // form's DOM, a non-modal popover's list sits outside that dialog's scroll
  // lock, which cancels every wheel and touch move on it; as the topmost lock
  // its list scrolls. The same treatment as the lookup popover (objectstack#36825).
  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          {...triggerProps}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn('w-full min-w-0 justify-between px-3 text-base font-normal md:text-sm', className)}
        >
          <span className={cn('truncate', !text && 'text-muted-foreground')}>
            {text || placeholder || t('common.select')}
          </span>
          <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[240px] p-0"
        // A key pressed in the list is the list's: React would hand it on to the
        // panel or cell this field is drawn in, whose Enter and Tab end the edit.
        onKeyDown={(e) => e.stopPropagation()}
        // The list opens on the chosen country, in the middle of its box.
        onOpenAutoFocus={(e) => {
          const list = (e.currentTarget as HTMLElement).querySelector('[cmdk-list]');
          const row = code && list?.querySelector(`[data-value="${code}"]`);
          if (!list || !row) return;
          const [box, at] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
          list.scrollTop += at.top - box.top - (box.height - at.height) / 2;
        }}
      >
        <Command shouldFilter={false} defaultValue={code}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={t('fields.options.search')} />
          <CommandList>
            {found.length === 0 && !offerTyped ? <CommandEmpty>{t('fields.options.noMatches')}</CommandEmpty> : null}
            {found.length > 0 ? (
              <CommandGroup>
                {found.map((option) => (
                  <CommandItem key={option.code} value={option.code} onSelect={() => end(() => onPick(option.code))}>
                    <Check className={cn('me-2 h-4 w-4 shrink-0', code === option.code ? 'opacity-100' : 'opacity-0')} />
                    <span className="min-w-0 flex-1">{option.label}</span>
                    <span className="ms-2 text-xs text-muted-foreground">{option.code}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {/* Last, after every listed country: a real match is the row Enter commits. */}
            {offerTyped ? (
              <CommandGroup>
                <CommandItem value={`typed:${typed}`} onSelect={() => end(() => onTyped(typed))}>
                  {t('fields.preferenceOption.useTyped', { value: typed })}
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
          {onClear && text ? (
            <button
              type="button"
              className="flex w-full items-center justify-center gap-1.5 border-t px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-destructive"
              onClick={() => end(onClear)}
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

/**
 * The control of a text field whose value is a country code. It stores the code
 * and offers the list only: the server refuses any other value. A stored value
 * outside the list is shown as it is.
 */
export function CountryField({ value, onChange, field, readonly, error, className, ...props }: FieldWidgetComponentProps<string>) {
  const locale = useDisplayLocale();
  const stored = typeof value === 'string' ? value : '';
  const code = isCountryCode(stored) ? stored : undefined;
  const text = code ? `${countryName(code, locale)} (${code})` : stored;

  if (readonly) return text ? <span className="text-sm">{text}</span> : <EmptyValue />;

  const domProps = toDomProps(props);
  return (
    <CountryPicker
      {...domProps}
      // A form host may read the value off the named control, as off an input.
      value={stored}
      code={code}
      text={text}
      placeholder={field?.placeholder}
      locale={locale}
      onPick={onChange}
      onClear={field?.required ? undefined : () => onChange(null as unknown as string)}
      aria-invalid={!!error}
      className={className}
    />
  );
}

export default CountryField;
