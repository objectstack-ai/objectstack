// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * OptionValueField — the one value control of a choice field in the inspectors.
 *
 * A choice field stores an option's `value`, never its `label`, so a value
 * typed as the label an author sees matches no record. These pieces let a host
 * pick the value from the field's declared options instead: the condition
 * builder's rows, an app menu entry's URL filter and a flow record node's field
 * values all draw them.
 *
 * ⛔ Nothing here rewrites a stored value. One that no option carries stays in
 * the control as its own item, and {@link OptionLiteralNotice} says so; only
 * the author's own pick changes it.
 */

import * as React from 'react';
import { AlertCircle, AlertTriangle, ChevronDown } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@object-ui/components';
import { MULTI_OPTION_TYPES, SINGLE_OPTION_TYPES } from '@objectstack/spec/browser-safe';
import { t, tFormat, useMetadataLocale } from '../i18n.js';

/** One declared choice, in the spec's `SelectOption` shape. */
export interface ChoiceOption { value: string; label: string }

/** The slice of a catalog field its choices are read from. */
export interface ChoiceField {
  /** The field's declared type. */
  type?: string;
  /** The field's declared choices (`declaredFieldOptions`, `{ value, label }`). */
  options?: ReadonlyArray<{ value?: unknown; label?: unknown }>;
}

/**
 * Whether a type stores codes picked from a closed list: the spec's single-
 * and multi-choice option types, less `tags`, whose values are free-form (a
 * literal outside its option list is a legitimate tag).
 */
function isChoiceFieldType(type: string | undefined): boolean {
  return typeof type === 'string' && type !== 'tags' && (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type));
}

/**
 * The options a choice field's value cell offers, or `undefined` when the cell
 * stays a text box: not a choice type, or a catalog row carrying no option
 * with a string value and label (a shared `picklist` the catalog does not
 * expand, a mount whose catalog does not read options).
 */
export function choiceOptionsOf(field: ChoiceField | undefined): readonly ChoiceOption[] | undefined {
  if (!field || !isChoiceFieldType(field.type) || !Array.isArray(field.options)) return undefined;
  const out: ChoiceOption[] = [];
  for (const o of field.options) {
    if (o && typeof o.value === 'string' && o.value !== '' && typeof o.label === 'string') out.push({ value: o.value, label: o.label });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * What a literal is against a choice field's options: `undefined` for an
 * option value or an empty cell, `label` for an option's label where the
 * record holds its value, `unknown` for anything else. A label that is also
 * some option's value is never reported, and a label two options share names
 * the first.
 */
export type OptionLiteralVerdict = { kind: 'label'; label: string; value: string } | { kind: 'unknown' } | undefined;

export function optionLiteralVerdict(literal: string, options: readonly ChoiceOption[]): OptionLiteralVerdict {
  if (literal === '' || options.some((o) => o.value === literal)) return undefined;
  const byLabel = options.find((o) => o.label === literal);
  return byLabel ? { kind: 'label', label: byLabel.label, value: byLabel.value } : { kind: 'unknown' };
}

/** An option's label, with the code it stores beside it when the two differ. */
function OptionText({ option }: { option: ChoiceOption }) {
  return (
    <>
      {option.label}
      {option.label !== option.value && <span className="ms-1.5 [unicode-bidi:isolate] font-mono text-3xs text-muted-foreground">{option.value}</span>}
    </>
  );
}

/**
 * Picks one option by label and commits its value. A stored value no option
 * carries stays visible as its own item (Radix shows only a value an item
 * carries), the shared `FilterBuilder`'s shape for the same case.
 */
export function OptionValueSelect({ value, options, onChange, disabled, ariaLabel, placeholder, className, testId, outsideTestId }: {
  value: string;
  options: readonly ChoiceOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** Said while nothing is picked. Omitted: the designer's own words. */
  placeholder?: string;
  className?: string;
  testId?: string;
  outsideTestId?: string;
}) {
  const locale = useMetadataLocale();
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className={className} aria-label={ariaLabel} data-testid={testId}>
        <SelectValue placeholder={placeholder ?? t('engine.inspector.condition.optionPlaceholder', locale)} />
      </SelectTrigger>
      <SelectContent>
        {value !== '' && !options.some((o) => o.value === value) && (
          <SelectItem value={value} data-testid={outsideTestId}>{value}</SelectItem>
        )}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}><OptionText option={o} /></SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * {@link OptionValueSelect} for a field that holds several options: the picked
 * ones by label on the trigger, a checked list behind it. A stored member no
 * option carries keeps its own row until the author unchecks it.
 */
export function OptionValuesSelect({ values, options, onChange, disabled, ariaLabel, className, testId }: {
  values: readonly string[];
  options: readonly ChoiceOption[];
  onChange: (values: string[]) => void;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
  testId?: string;
}) {
  const locale = useMetadataLocale();
  const rows = [
    ...options,
    ...values.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v })),
  ];
  const picked = rows.filter((o) => values.includes(o.value)).map((o) => o.label).join(', ');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={ariaLabel}
          data-testid={testId}
          className={cn('min-w-0 justify-between px-3 font-normal', className)}
        >
          <span className={cn('truncate', !picked && 'text-muted-foreground')}>
            {picked || t('engine.inspector.condition.optionPlaceholder', locale)}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        {rows.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={values.includes(o.value)}
            // Several are picked in one visit, so a pick keeps the list open.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => onChange(on ? [...values, o.value] : values.filter((v) => v !== o.value))}
          >
            <span><OptionText option={o} /></span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The line under a cell whose literal is not an option value, with one click
 * to the value when it is an option's label. Advisory, never a hold on the
 * save: rows written before an option change are something an author may mean.
 */
export function OptionLiteralNotice({ verdict, message, useValueText, onUseValue, disabled, refused, testId }: {
  verdict: NonNullable<OptionLiteralVerdict>;
  message: string;
  /** The words of the one-click fix. Omitted: the designer's own. */
  useValueText?: string;
  onUseValue: (value: string) => void;
  disabled?: boolean;
  /** The publish refuses this same literal, so it reads as a refusal, not as advice. */
  refused?: boolean;
  testId?: string;
}) {
  const locale = useMetadataLocale();
  const Icon = refused ? AlertCircle : AlertTriangle;
  return (
    <div className={cn('flex items-start gap-1.5 text-2xs', refused ? 'text-destructive' : 'text-warning')} role="status" data-testid={testId}>
      <Icon className="mt-[1px] h-3 w-3 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      {verdict.kind === 'label' && !disabled && (
        <button type="button" className="shrink-0 underline underline-offset-2 hover:no-underline" onClick={() => onUseValue(verdict.value)}>
          {useValueText ?? tFormat('engine.inspector.condition.optionUseValue', locale, { value: verdict.value })}
        </button>
      )}
    </div>
  );
}

/** What {@link OptionLiteralNotice} says where the value is stored or written as it is. */
export function optionLiteralMessage(verdict: NonNullable<OptionLiteralVerdict>, literal: string, locale: string | undefined): string {
  return verdict.kind === 'label'
    ? tFormat('engine.inspector.optionValue.labelLiteral', locale, { label: verdict.label, value: verdict.value })
    : tFormat('engine.inspector.optionValue.unknownLiteral', locale, { value: literal });
}
