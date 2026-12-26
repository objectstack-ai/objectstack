import React from 'react';
import { EmptyValue } from '@object-ui/components';
import { useDisplayLocale, useLocalization } from '@object-ui/i18n';
import { isEmptyValue, nullLabelOf } from '@object-ui/core';
import { FieldWidgetComponentProps } from './types.js';
import { formatNumberFieldValue, formatCurrency } from './number-format.js';
import { resolveFieldCurrency, summaryDeclaresCurrency } from '../currency.js';
import { coerceToSafeValue } from '../coerceToSafeValue.js';

/**
 * SummaryField - Read-only aggregation field
 * Values are aggregated from related records and cannot be edited
 *
 * ## One value, one reading (objectui#11752)
 *
 * This is the read-only FORM face of a roll-up; its TABLE face is the formula
 * cell, `FormulaCellRenderer` in this package's barrel, which `summary` is
 * registered to. The two used to format the value each by itself, so one
 * stored value read two ways: this face picked a format by the roll-up's
 * aggregation `function` (`count` as it arrived, the other four at two fixed
 * decimals), so a `sum` over `15750.5` read `15750.50`, ungrouped and in every
 * locale, beside the cell's `15,750.5`.
 *
 * This face now reads the value the way the cell reads a summary's value,
 * whatever the function:
 *
 *   - the emptiness FLOOR (`isEmptyValue`) on the coerced value, as the cell
 *     takes it, so `''` and `[]` read the shared affordance in both faces;
 *   - a JS number: `formatNumberFieldValue`, the one call every number face
 *     makes (the display locale's grouping, the width `resolveFieldScale`
 *     answers for a declared `scale`, the value's natural precision when none
 *     is declared). A `count` is a whole number, so it reads whole; an author
 *     who wants a fixed width on a `sum` or an `avg` declares `scale`, and both
 *     faces honour it.
 *   - anything else: the coerced value as text, as the cell prints it. A
 *     summary declares no `returnType`, so a string of digits is not a number.
 *
 * The rule is spelled here and in the cell, because the barrel and this lazily
 * loaded widget may not import each other (the reason `number-format.ts`
 * gives). `__tests__/summaryFaces.numberFace-11752.test.tsx` draws every
 * aggregation function in both faces and compares the two texts, so neither
 * can move alone.
 */
export function SummaryField({ value, field, dependentValues, ...props }: FieldWidgetComponentProps<any>) {
  // Before the empty-value early return: the hook count must not change when a
  // value flips between null and set.
  const locale = useDisplayLocale();
  const { currency: tenantCurrency } = useLocalization();

  // The floor, on the coerced value, exactly as the formula cell takes it.
  // This read `value == null`, so `''` and `[]` drew a blank span with no
  // accessible name here and the shared affordance in the table.
  const safe = coerceToSafeValue(value);
  if (isEmptyValue(safe)) {
    return <EmptyValue className={props.className} nullLabel={nullLabelOf(value, field)} />;
  }

  // Only a JS number is a number, the cell's rule for a field with no
  // `returnType` (objectui#11683); the aggregation `function` decides nothing
  // here, so `summaryOperations` is not read.
  // A roll-up that declares its currency is money (ADR-0144 D6 as amended),
  // drawn by the call the currency cell and `CurrencyField` make, so this face
  // and `FormulaCellRenderer`'s agree; `dependentValues` is the parent record.
  // A `dynamic` roll-up (of a child `currency` field in `dynamic` mode, a
  // stored home amount included) resolves to the tenant default, as the metric
  // tile over that child field does.
  const isNumber = typeof value === 'number' && !isNaN(value);
  const text =
    isNumber && summaryDeclaresCurrency(field)
      ? formatCurrency(value, resolveFieldCurrency(field as any, tenantCurrency, dependentValues), locale)
      : isNumber
        ? formatNumberFieldValue(value, field, locale)
        : String(safe);

  // The colour is the theme's `text-foreground`, the token the record page's
  // value row sets, so the face follows dark mode instead of a fixed grey.
  return (
    <span className={`text-sm font-medium tabular-nums text-foreground ${props.className || ''}`}>
      {text}
    </span>
  );
}
