/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The values of one quick-filter condition, drawn by the field's type: a
 * coloured multi-pick of an option field, a record pick of a lookup, a text or
 * number box, relative date windows, yes / no. The operator sits on top and
 * can be changed at any point; nothing has to be chosen before the values.
 *
 * Every pick and keystroke hands the row back at once (`onChange`): there is
 * no Apply. A text box waits a beat after the last keystroke so a word is one
 * query, not one per letter.
 */

import * as React from 'react';
import {
  cn,
  Button,
  Checkbox,
  Input,
  LookupValuePicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  isFilterValueComplete,
  type FilterBuilderRow,
} from '@object-ui/components';
import { fromDateTimeInputValue, toDateTimeInputValue, zonelessDateTimeAsUtc } from '@object-ui/core';
import { countryChoices, getBadgeColorClasses, getBadgeHexAppearance, isCountryCodeField } from '@object-ui/fields';
import { useDisplayLocale } from '@object-ui/i18n';
import { ChevronLeft } from 'lucide-react';
import { DATE_RANGE_PRESET_MACRO_WINDOWS, isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import type { DateRangePreset } from '@objectstack/spec/data';
import {
  comparedFieldLabel,
  isValuelessOperator,
  leavesOutEmptyLookup,
  quickRowFamily,
  quickOperatorsForRow,
  seedValueFor,
  valueForOperator,
  type ConditionField,
} from './conditionModel';
import { quickDateWindowLabel, quickOperatorLabel, useListConditionTranslation } from './conditionTranslations';

/** The relative windows the date quick filter offers: four of the spec's presets. */
export const QUICK_DATE_WINDOWS = ['today', 'this_week', 'this_month', 'last_30_days'] as const satisfies readonly DateRangePreset[];
type QuickDateWindow = (typeof QUICK_DATE_WINDOWS)[number];

/**
 * The panel's controls: 32 px, and 44 px below `sm` (WCAG 2.5.5), the height of
 * the buttons around the panel on a phone (objectstack#43935).
 */
const INPUT_CLASS = 'h-8 text-sm max-sm:h-11';
const CHOICE_CLASS = 'flex h-8 items-center rounded-sm px-2 text-start text-sm hover:bg-accent max-sm:h-11';

export interface FilterValuePanelProps {
  field: ConditionField;
  /** The list's fields, for the label of a second field the row compares with. */
  fields?: ReadonlyArray<ConditionField>;
  row: FilterBuilderRow;
  onChange: (row: FilterBuilderRow) => void;
  /** Shown as a back arrow beside the field name: return to the field list. */
  onBack?: () => void;
  testId?: string;
}

/** Is this row a filter the list applies (an operator that needs no value, or a finished value)? */
export function isQuickRowApplied(row: Pick<FilterBuilderRow, 'operator' | 'value'>): boolean {
  return isValuelessOperator(row.operator) || isFilterValueComplete(row.operator, row.value);
}

function useDebounced(callback: (value: string) => void, delay: number) {
  const ref = React.useRef(callback);
  ref.current = callback;
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return React.useCallback(
    (value: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => ref.current(value), delay);
    },
    [delay],
  );
}

export function FilterValuePanel({ field, fields = [], row, onChange, onBack, testId = 'filter-values' }: FilterValuePanelProps) {
  const { t } = useListConditionTranslation();
  const family = quickRowFamily(field, row);
  const operators = quickOperatorsForRow(field, row);
  const operatorLabel = (op: string) => quickOperatorLabel(op, t);

  // Nothing to edit in a condition no field answers for: it can only be removed.
  if (field.related?.gone) {
    return (
      <div className="flex w-72 max-w-full flex-col gap-1 p-3" role="status" data-testid={testId} data-field={field.value}>
        <p className="text-sm font-medium">{field.label}</p>
        <p className="text-xs text-muted-foreground">{t('listConditions.related.goneHint')}</p>
      </div>
    );
  }

  const setOperator = (operator: string) =>
    onChange({ ...row, operator: operator as FilterBuilderRow['operator'], value: valueForOperator(field, row, operator) });
  const setValue = (value: FilterBuilderRow['value']) => onChange({ ...row, value });

  return (
    <div className="flex w-72 max-w-full flex-col" data-testid={testId} data-field={field.value}>
      <div className="flex items-center gap-1.5 border-b px-2 py-1.5">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 shrink-0 p-0 max-sm:h-11 max-sm:w-11"
            onClick={onBack}
            aria-label={t('listConditions.filter.back')}
            data-testid={`${testId}-back`}
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
        {/* The operator takes the width its words need, and a long field name
            gives way, with its full text as `title`. The name keeps its first
            letters: only then is the operator cut (objectstack#39768). */}
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(2rem,1fr)_auto] items-center">
          <span className="truncate text-sm font-medium" title={field.label}>{field.label}</span>
          <Select value={row.operator} onValueChange={setOperator}>
            <SelectTrigger
              className="ms-1.5 h-7 w-auto min-w-0 gap-1 border-0 px-2 text-sm text-muted-foreground shadow-none max-sm:h-11"
              aria-label={t('listConditions.filter.operator')}
              data-testid={`${testId}-operator`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {operators.map((op) => (
                <SelectItem key={op} value={op}>
                  {operatorLabel(op)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {!isValuelessOperator(row.operator) && (
        <div className="p-1.5">
          {isViewFilterFieldReference(row.value) ? (
            // Another field of the record is shown, or given up for a value: no control here can pick one (objectstack#45477).
            <div className="space-y-1 px-2 py-1" data-testid={`${testId}-compared-field`}>
              <p className="text-sm">{comparedFieldLabel(field, row.value.$field, fields)}</p>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs max-sm:min-h-11"
                onClick={() => setValue(seedValueFor(row.operator, undefined))}
                data-testid={`${testId}-compare-with-value`}
              >
                {t('filterBuilder.compareWithValue')}
              </Button>
            </div>
          ) : (
            <ValueBody family={family} field={field} row={row} setValue={setValue} testId={testId} />
          )}
        </div>
      )}
      {field.related && leavesOutEmptyLookup(row.operator) && (
        <div className="space-y-1.5 border-t px-2 py-2 text-xs text-muted-foreground" data-testid={`${testId}-no-related`}>
          <p>{t('listConditions.related.leavesOutEmpty', { lookup: field.related.lookupLabel })}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-7 w-full whitespace-normal px-2 py-1 text-xs max-sm:min-h-11"
            onClick={() => onChange({ ...row, field: field.related!.lookup, operator: 'is_empty', value: undefined })}
            data-testid={`${testId}-only-no-related`}
          >
            {t('listConditions.related.onlyEmpty', { lookup: field.related.lookupLabel })}
          </Button>
        </div>
      )}
    </div>
  );
}

function ValueBody({
  family,
  field,
  row,
  setValue,
  testId,
}: {
  family: ReturnType<typeof quickRowFamily>;
  field: ConditionField;
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  switch (family) {
    case 'option':
      return <OptionValues field={field} row={row} setValue={setValue} testId={testId} />;
    case 'lookup':
      return (
        <LookupValuePicker
          field={field}
          value={row.value ?? []}
          multiple={row.operator === 'in' || row.operator === 'not_in'}
          onChange={setValue}
        />
      );
    case 'number':
      return <NumberValues row={row} setValue={setValue} testId={testId} />;
    case 'date':
      return <DateValues field={field} row={row} setValue={setValue} testId={testId} />;
    case 'boolean':
      return <BooleanValues row={row} setValue={setValue} testId={testId} />;
    default:
      return <TextValue row={row} setValue={setValue} testId={testId} />;
  }
}

function asList(value: FilterBuilderRow['value']): Array<string | number> {
  if (Array.isArray(value)) return value;
  // Another field of the record is no value to pick (objectstack#45477).
  if (value === undefined || value === null || value === '' || isViewFilterFieldReference(value)) return [];
  return [typeof value === 'boolean' ? String(value) : value];
}

function OptionValues({
  field,
  row,
  setValue,
  testId,
}: {
  field: ConditionField;
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  const { t } = useListConditionTranslation();
  const [query, setQuery] = React.useState('');
  const options = field.options ?? [];
  const picked = asList(row.value).map(String);
  const locale = useDisplayLocale();
  // A country is plain text, found as the form's picker finds it: by its code,
  // or its name in the reader's language or in English.
  const country = isCountryCodeField(field);
  const shown: NonNullable<ConditionField['options']> = country ? countryChoices(locale, query) : query.trim()
    ? options.filter((o) => o.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    : options;
  const multi = row.operator === 'in' || row.operator === 'not_in';

  const toggle = (key: string, raw: string | number | boolean) => {
    const value = typeof raw === 'number' ? raw : String(raw);
    if (!multi) {
      setValue(picked.includes(key) ? '' : value);
      return;
    }
    const current = asList(row.value);
    setValue(
      picked.includes(key)
        ? current.filter((entry) => String(entry) !== key)
        : [...current, value],
    );
  };

  return (
    <div className="flex flex-col gap-1">
      {options.length > 8 && (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('listConditions.filter.searchOptions')}
          aria-label={t('listConditions.filter.searchOptions')}
          className={INPUT_CLASS}
          data-testid={`${testId}-option-search`}
        />
      )}
      <ul className="max-h-64 overflow-y-auto" role="listbox" aria-multiselectable={multi || undefined}>
        {shown.map((option) => {
          const key = String(option.value);
          const checked = picked.includes(key);
          const hex = getBadgeHexAppearance(option.color);
          return (
            <li key={key}>
              <label
                className={cn(CHOICE_CLASS, 'cursor-pointer gap-2')}
                data-testid={`${testId}-option-${key}`}
                data-checked={checked || undefined}
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={() => toggle(key, option.value)}
                  aria-label={option.label}
                />
                <span
                  className={country ? 'truncate' : cn(
                    'inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 text-xs',
                    hex ? hex.className : getBadgeColorClasses(option.color, option.value),
                  )}
                  style={hex?.style}
                >
                  {option.label}
                </span>
              </label>
            </li>
          );
        })}
        {shown.length === 0 && (
          <li className="px-2 py-2 text-xs text-muted-foreground">{t('listConditions.filter.noOptions')}</li>
        )}
      </ul>
    </div>
  );
}

function TextValue({
  row,
  setValue,
  testId,
}: {
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  const { t } = useListConditionTranslation();
  const [text, setText] = React.useState(() => (typeof row.value === 'string' ? row.value : ''));
  const emit = useDebounced(setValue, 250);
  return (
    <Input
      autoFocus
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        emit(e.target.value);
      }}
      placeholder={t('listConditions.filter.textPlaceholder')}
      aria-label={t('listConditions.filter.textPlaceholder')}
      className={INPUT_CLASS}
      data-testid={`${testId}-text`}
    />
  );
}

function toNumber(raw: string): number | '' {
  if (raw.trim() === '') return '';
  const n = Number(raw);
  return Number.isFinite(n) ? n : '';
}

function NumberValues({
  row,
  setValue,
  testId,
}: {
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  const { t } = useListConditionTranslation();
  if (row.operator === 'between') {
    const [from, to] = Array.isArray(row.value) ? row.value : [];
    const set = (index: 0 | 1, raw: string) => {
      const next: Array<string | number> = [from ?? '', to ?? ''];
      next[index] = toNumber(raw);
      setValue(next);
    };
    return (
      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          value={from ?? ''}
          onChange={(e) => set(0, e.target.value)}
          aria-label={t('listConditions.filter.from')}
          placeholder={t('listConditions.filter.from')}
          className={INPUT_CLASS}
          data-testid={`${testId}-number-from`}
        />
        <Input
          type="number"
          value={to ?? ''}
          onChange={(e) => set(1, e.target.value)}
          aria-label={t('listConditions.filter.to')}
          placeholder={t('listConditions.filter.to')}
          className={INPUT_CLASS}
          data-testid={`${testId}-number-to`}
        />
      </div>
    );
  }
  return (
    <Input
      autoFocus
      type="number"
      value={typeof row.value === 'number' || typeof row.value === 'string' ? row.value : ''}
      onChange={(e) => setValue(toNumber(e.target.value))}
      placeholder={t('listConditions.filter.numberPlaceholder')}
      aria-label={t('listConditions.filter.numberPlaceholder')}
      className={INPUT_CLASS}
      data-testid={`${testId}-number`}
    />
  );
}

/** The quick window a stored pair is, if it is one of the four. */
export function quickDateWindowOf(value: FilterBuilderRow['value']): QuickDateWindow | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  return QUICK_DATE_WINDOWS.find((w) => {
    const [start, end] = DATE_RANGE_PRESET_MACRO_WINDOWS[w];
    return value[0] === start && value[1] === end;
  });
}

export function quickDateWindowValue(window: QuickDateWindow): string[] {
  const [start, end] = DATE_RANGE_PRESET_MACRO_WINDOWS[window];
  return [start, end];
}

function DateValues({
  field,
  row,
  setValue,
  testId,
}: {
  field: ConditionField;
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  const { t } = useListConditionTranslation();
  const inputType = field.type === 'datetime' ? 'datetime-local' : field.type === 'time' ? 'time' : 'date';
  // A datetime bound is an instant, and the input a clock with no zone: it is
  // shown and read on the display zone's clock (objectstack#43017). The clock
  // itself used to be stored, and the server read it as UTC.
  const toInput = (value: unknown): string =>
    field.type === 'datetime' ? toDateTimeInputValue(zonelessDateTimeAsUtc(value)) : String(value ?? '');
  const fromInput = (text: string): string => (field.type === 'datetime' ? fromDateTimeInputValue(text) : text);
  if (row.operator !== 'between') {
    return (
      <Input
        type={inputType}
        value={typeof row.value === 'string' ? toInput(row.value) : ''}
        onChange={(e) => setValue(fromInput(e.target.value))}
        className={INPUT_CLASS}
        aria-label={field.label}
        data-testid={`${testId}-date`}
      />
    );
  }
  const current = quickDateWindowOf(row.value);
  const pair = Array.isArray(row.value) && !current ? row.value : [];
  const custom = !current;
  // A window is a span of days, and a time-of-day field holds none, so it is
  // offered no window (objectstack#43615). One a saved filter already holds is
  // still drawn, so the reader sees what filters the list.
  const windows = field.type === 'time' ? QUICK_DATE_WINDOWS.filter((w) => w === current) : QUICK_DATE_WINDOWS;
  const offersWindow = windows.length > 0;
  return (
    <div className="flex flex-col gap-0.5" role={offersWindow ? 'radiogroup' : 'group'} aria-label={field.label}>
      {windows.map((w) => (
        <button
          key={w}
          type="button"
          role="radio"
          aria-checked={current === w}
          onClick={() => setValue(quickDateWindowValue(w))}
          className={cn(
            CHOICE_CLASS,
            current === w && 'bg-accent font-medium',
          )}
          data-testid={`${testId}-window-${w}`}
        >
          {quickDateWindowLabel(w, t)}
        </button>
      ))}
      <div className={cn(offersWindow && 'mt-1 border-t pt-1.5')} data-testid={`${testId}-custom`}>
        {offersWindow && (
          <div className="px-2 pb-1 text-xs text-muted-foreground">{t('listConditions.filter.customRange')}</div>
        )}
        {/* A native date input does not shrink below the text it shows, so the
            two bounds share a line only when both fit; else each takes its own
            (objectstack#43465). */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            type={inputType}
            value={custom ? toInput(pair[0]) : ''}
            onChange={(e) => setValue([fromInput(e.target.value), String(pair[1] ?? '')])}
            aria-label={t('listConditions.filter.from')}
            className={cn(INPUT_CLASS, 'w-auto min-w-0 flex-auto')}
            data-testid={`${testId}-date-from`}
          />
          <Input
            type={inputType}
            value={custom ? toInput(pair[1]) : ''}
            onChange={(e) => setValue([String(pair[0] ?? ''), fromInput(e.target.value)])}
            aria-label={t('listConditions.filter.to')}
            className={cn(INPUT_CLASS, 'w-auto min-w-0 flex-auto')}
            data-testid={`${testId}-date-to`}
          />
        </div>
      </div>
    </div>
  );
}

function BooleanValues({
  row,
  setValue,
  testId,
}: {
  row: FilterBuilderRow;
  setValue: (value: FilterBuilderRow['value']) => void;
  testId: string;
}) {
  const { t } = useListConditionTranslation();
  const choices: Array<{ value: boolean; label: string }> = [
    { value: true, label: t('listConditions.filter.yes') },
    { value: false, label: t('listConditions.filter.no') },
  ];
  return (
    <div className="flex flex-col gap-0.5" role="radiogroup">
      {choices.map((choice) => (
        <button
          key={String(choice.value)}
          type="button"
          role="radio"
          aria-checked={row.value === choice.value}
          onClick={() => setValue(choice.value)}
          className={cn(
            CHOICE_CLASS,
            row.value === choice.value && 'bg-accent font-medium',
          )}
          data-testid={`${testId}-boolean-${choice.value}`}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
