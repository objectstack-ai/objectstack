import React, { useState } from 'react';
import { Input, EmptyValue, cn } from '@object-ui/components';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { InCellTextInput } from './InCellTextInput.js';
import { PHONE_TOUCH_HEIGHT } from './touchTarget.js';
import { useLocalization, useDisplayLocale, readHomeAmountSource, formatDisplayNumber, type HomeAmountSource } from '@object-ui/i18n';
import { formatDate, nullLabelOf } from '@object-ui/core';
import { resolveFieldCurrency, currencySymbol } from '../currency.js';
import { currencyPlacesOf, currencyPlacesRefusal } from '../currencyPlaces.js';
import { useFieldTranslation } from './useFieldTranslation.js';
import { useBadInputRefusal, BadInputMessage, BAD_INPUT_BORDER } from './numberBadInput.js';
import { formatCurrency } from './number-format.js';
import { HomeAmountPreview } from './homeAmountPreview.js';
import { useFollowedParentRecord } from './followedParentRow.js';
import { useAdornmentInset } from './adornmentInset.js';

export function CurrencyField({ value, onChange, field, readonly, error, className, dependentValues, dataSource, inCell, inCellAlign, onCommit: _onCommit, onInvalidInputChange, ...props }: FieldWidgetComponentProps<number>) {
  const currencyField = field as any;
  // Shared precedence: field currency → currencyConfig → tenant default (ADR-0053).
  // A `record`-mode amount (ADR-0144 D2) reads the code its record holds —
  // `dependentValues` is the live form record, so picking a code in the
  // sibling select moves this box's symbol and decimals with it.
  const { currency: tenantCurrency } = useLocalization();
  const locale = useDisplayLocale();
  // An amount that follows its parent's currency (ADR-0144 D2 as amended)
  // reads the code off the parent row, read once for the id the form holds.
  const record = useFollowedParentRecord(currencyField, dependentValues, dataSource);
  const currency: string | undefined = resolveFieldCurrency(currencyField, tenantCurrency, record);
  // A currency's decimal places are the CURRENCY's, not a field setting — the
  // maintainer ruling recorded on objectstack-ai/objectstack#19910 (batch #218
  // item 2), executed here by objectui#10276. The width is the CLDR
  // fraction-digit count of the resolved currency: 2 for USD / CNY, 0 for JPY,
  // 3 for KWD. With no currency resolved there is no minor unit to ask about,
  // so the historical 2 stays. `currencyPlacesOf` reads `currencyDisplayWidth`, and
  // `formatCurrency` (the grid cell's formatter, and this widget's read-only
  // face below) reads the same function, so the width an amount is shown at
  // and the width it is edited at cannot part (objectui#11444).
  //
  // ⛔ NOT the field-level `precision`. `@objectstack/spec` declares it as
  // "Total digits (non-negative integer)" — the `p` of a decimal(p, s) column,
  // so a DECIMAL(18,2) amount is `precision: 18, scale: 2`. This widget used
  // to pass it straight to both `Intl` bounds (objectui#4361's "authored
  // `precision` wins"), which rendered a `precision: 18` amount with eighteen
  // decimal places; the ruling names that reading as wrong.
  //
  // ⛔ NOT `scale` either: the ruling on objectstack-ai/objectstack#19629
  // (letter B) takes `scale` off the `currency` type — refused at parse once
  // the spec ships it — and `CurrencyFieldMetadata` in `@object-ui/types`
  // does not declare it. Nor `currencyConfig.precision`, which the
  // objectstack#19910 ruling records as read by nothing and which this widget
  // has never read.
  //
  // This is the widget's ONE width, so the derivation also reaches the edit
  // affordances below. Deliberate: leaving `step` and the places a typed amount
  // may have at 2 would give a JPY field that displays whole yen while offering
  // a 0.01 spinner step and taking 1234.56 yen.
  //
  // `undefined` for a `record`-mode amount whose record names no code yet (or a
  // dialog that holds no record at all): a currency this widget does not know
  // has no width to judge by. KWD keeps a third place, and 1.234 is stored. And
  // for a field whose `currencyConfig.maxDecimals` sets no limit (`any`, a unit
  // price of 0.0125 USD): the box then takes, steps over and keeps any place.
  const places = currencyPlacesOf(currencyField, tenantCurrency, record);
  const step = places === undefined ? 'any' : Math.pow(10, -places).toFixed(places);

  // Before the readonly return: hooks are unconditional (objectui#6780).
  const { refusal, notice, readBadInput } = useBadInputRefusal('1234.56', value, onInvalidInputChange);
  // What the person typed, and the value the box held before they did. A typed
  // amount with more places than the currency has is SAID, never rounded to
  // another amount (objectstack#47742); the value it held, which an import may
  // have stored with more places, is not theirs to answer for, and a box they
  // only passed through says nothing (objectstack#46632).
  const { t } = useFieldTranslation();
  const [edit, setEdit] = useState<{ typed: unknown; held: unknown } | null>(null);
  const placesRefusal = edit && Object.is(edit.typed, value) && !Object.is(edit.typed, edit.held)
    ? currencyPlacesRefusal(value, places, currencyField?.label || currencyField?.name || '', t)
    : null;
  // Drawn here only where nobody else says it: a form judges the box on save by
  // its `data-decimal-places` (`native-refusal.ts`), a cell's host judges what it
  // commits, and `error` is the host's own sentence under this box.
  const placesNotice = inCell || onInvalidInputChange || error ? null : placesRefusal;
  const handleType = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Bare `parseFloat`, deliberately — see the measured note on `handleBlur`
    // below (objectui#6765). The empty string is the browser's ONLY refusal
    // channel on a number input, and it is also how it reports text it is still
    // displaying but cannot read — which is why objectui#6780 asks the browser
    // directly instead, and why the emission is unchanged by that reading.
    readBadInput(e.target);
    const val = e.target.value === '' ? null : parseFloat(e.target.value);
    setEdit((prev) => ({ typed: val, held: prev && Object.is(prev.typed, value) ? prev.held : value }));
    onChange(val as any);
  };

  // ONE channel for the symbol (objectui#4414). This used to be a hand-written
  // `currency === 'USD' ? '$' : currency` ternary, with a dead one-entry
  // `CURRENCY_SYMBOLS` map sitting two lines above it restating the same fact —
  // a table that looked like the place to add a currency but that nothing read.
  // Both were hand copies of knowledge `Intl` already carries, and both are
  // gone: `currencySymbol` reads the `currency` part of the SAME format the
  // readonly branch below renders amounts with, so the two modes of this widget
  // can no longer disagree (they did: `JPY` in the adornment, `¥1,235` in the
  // readonly span). USD at the display-locale default is `$` either way.
  const symbol = currency ? currencySymbol(currency, locale) : '';
  // The input's left inset follows the symbol's rendered width: `US$` (zh-CN),
  // `CA$` / `CHF` (en-US) are wider than the `$` a fixed inset was sized for
  // and would sit on the amount's leading digits (objectstack#36678).
  // Before the readonly return too: the inset is a hook.
  const symbolInset = useAdornmentInset(symbol, { floor: 'ps-8', startRem: 0.75, gapRem: 0.5 });

  // A home field (ADR-0144 D5) is written by the engine alone, so it draws the
  // read face wherever it is drawn, a form that hands it `disabled` included,
  // and says which rate and document date produced it.
  const homeSource = readHomeAmountSource(field);
  if (readonly || homeSource) {
    if (value == null) return <EmptyValue nullLabel={nullLabelOf(value, field)} />;
    if (homeSource) {
      return (
        <span className="flex flex-col">
          <span className="text-sm font-medium tabular-nums">{formatCurrency(Number(value), currency, locale)}</span>
          <HomeAmountHint source={homeSource} record={record} />
        </span>
      );
    }
    // The call `CurrencyCellRenderer` makes, so a read-only form and a table
    // cell show one amount identically (objectui#11444). This used to be a
    // private `formatAmount` beside the cell's `formatCurrency`; the two drew
    // apart on a whole amount (`$3,456.00` here, `$3,456` in the cell) until
    // triage ruled the declared width the protocol's convention and the cell's
    // whole-amount trimming retired.
    const amount = (
      <span className="text-sm font-medium tabular-nums">
        {formatCurrency(Number(value), currency, locale)}
      </span>
    );
    // A read-only record-mode amount declaring `homeAmount` (ADR-0144 D5), an
    // `expression`-computed one included, still has its home amount re-stored
    // when the form's currency or document date changes, so it carries the
    // same live preview as the editable face. Only while the field is not
    // `disabled`: a read-only form (`mode: 'view'`, `readOnly`) disables every
    // field, has no save to preview, and its home field already says what the
    // engine stored. The record page draws the cell renderer, not this widget.
    if (!props.disabled && currencyField?.currencyConfig?.currencyMode === 'record' && currencyField.currencyConfig.homeAmount) {
      return (
        <div className="space-y-1">
          {amount}
          <HomeAmountPreview field={currencyField} amount={value} record={record} dataSource={dataSource} />
        </div>
      );
    }
    return amount;
  }

  /**
   * ⚠️ What `e.target.value` can actually hold here — MEASURED in a real
   * browser, not inferred from the spec (objectui#6765).
   *
   * `handleType` reads the box with a bare `parseFloat` and no whole-string
   * guard of its own. That is deliberate, and it is NOT the
   * objectui#6715 defect wearing a different hat. This is a `type="number"`
   * input, and a real browser never exposes non-numeric residue through
   * `.value`: keystrokes and pastes are filtered before the change event, and
   * the HTML value-sanitization algorithm keeps the value either wholly a
   * valid floating-point number or the empty string.
   *
   * Measured on Chromium 141.0.7390.37 (Playwright 1.62.1), driving THIS
   * widget through the routes a user actually has:
   *
   * ```
   * typed  "12abc" -> box.value "12"    onChange(12)
   * pasted "12abc" -> box.value "12"    onChange(12)
   * typed  "1.2.3" -> box.value "1.23"  onChange(1.23)
   * pasted "0x10"  -> box.value "010"   onChange(10)
   * typed  "1e"    -> box.value ""      onChange(null)   validity.badInput
   * ```
   *
   * ⛔ So objectui#6715's anchored `WHOLE_NUMBER_TEXT` is deliberately NOT
   * copied here. It would accept every string this box can produce and reject
   * only strings the TEST environment fabricates — happy-dom does not
   * implement the sanitization (`input.value = '12abc'` stays `'12abc'`), so a
   * unit test that fires a `change` carrying residue drives a path no browser
   * takes. Adding the guard would buy nothing in the product and would pin a
   * truncation no user reaches. The oracle-vs-product table is pinned in
   * `__tests__/NumberInputWidgets.environmentDivergence.test.tsx`.
   *
   * ⭐ CLOSED for the last row (objectui#6780, ruled 2026-08-29): the silent
   * drop is now ANNOUNCED, through `validity.badInput` — the platform's own
   * predicate — across all four `type="number"` widgets of this package as one
   * change. See `numberBadInput.tsx` for the measurement and for why the
   * emission itself is deliberately unchanged.
   *
   * ⛔ STILL SILENT, and deliberately so: the TRUNCATING rows above. `1.2.3`
   * stores `1.23` and `0x10` stores `10`, and no widget-side guard can refuse
   * them — the browser filtered the keystrokes before `handleChange` ran, so
   * the information is gone before any code here can see it. Only abandoning
   * `type="number"` would recover it, which the same ruling declined (it would
   * reverse objectui#2572's min/max/step and mobile-keyboard affordances).
   * ⚠️ This asymmetry is documented for USERS, not just here — a control that
   * warns about `1e` but silently truncates `1.2.3` teaches people that no
   * warning means the value is right. See `content/docs/guide/fields.md`.
   */
  const domProps = toDomProps(props);

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    // objectui#6780: the blur arm. React delivers no `onChange` when `.value`
    // never leaves `''` — the measured shape of PASTING `1e` into an empty box
    // — and `badInput` is still true at blur time, so this is the only arm that
    // sees that route.
    //
    // ⚠️ COMPOSES the host's `onBlur` rather than replacing it (objectui#6802).
    // `onBlur` is a declared DOM pass-through key (`FieldWidgetDomProps`,
    // `SDUI_DOM_PASS_THROUGH_KEYS`) that `toDomProps` already delivers here, so
    // the bare handler this used to be — written AFTER the spread — silently
    // dropped it: this package's DECLARED-BUT-NOT-DELIVERED class
    // (objectui#3290 / objectui#3222).
    //
    // ⛔ NOT the no-op the card assumed. objectui#6802 was filed on the reading
    // that "no host in this repo passes `onBlur` to a field widget"; that is
    // FALSE. The form renderer hosts every field through react-hook-form's
    // `Controller` and spreads the controller field — `{ name, value, onChange,
    // onBlur, ref, disabled }` — into the widget's props
    // (`components/src/renderers/form/form.tsx`). That `onBlur` is what marks
    // the field touched and, under an authored `validationMode: 'onBlur'` /
    // `'onTouched'`, runs its validation. Overriding it opted currency fields
    // out of blur-mode validation while every sibling field kept it. The
    // reproduction through the real renderer is
    // `__tests__/hostOnBlurDelivery-e2e.test.tsx`.
    readBadInput(e.target);
    domProps.onBlur?.(e);
  };

  // objectstack#36023 — in a list cell the cell itself is the input: the
  // currency's code, then the raw amount on the side the host's read face
  // draws it (objectstack#39988); the cell formats it again once saved.
  if (inCell) {
    return (
      <InCellTextInput
        {...domProps}
        type="number"
        align={inCellAlign}
        leading={currency}
        value={value ?? ''}
        onInput={(e) => readBadInput(e.currentTarget)}
        onChange={handleType}
        onBlur={handleBlur}
        placeholder={currencyField?.placeholder}
        disabled={props.disabled}
        min={typeof currencyField?.min === 'number' ? currencyField.min : undefined}
        max={typeof currencyField?.max === 'number' ? currencyField.max : undefined}
        step={step}
        data-decimal-places={places}
        aria-invalid={!!error || !!refusal || !!placesRefusal}
        below={notice ? <div className="px-2.5 pb-1"><BadInputMessage refusal={notice} /></div> : null}
      />
    );
  }

  return (
    <div className="space-y-1">
      <div className="relative">
        {symbol && (
          // `<bdi>`: `US$` reads in its own order, not the page's (an RTL page draws
          // `$US`). Inside the span, so that `start-3` keeps the page's direction.
          <span ref={symbolInset.ref} className="absolute start-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">
            <bdi>{symbol}</bdi>
          </span>
        )}
        <Input
          {...domProps}
          type="number"
          value={value ?? ''}
          onInput={(e) => readBadInput(e.currentTarget)}
          onChange={handleType}
          onBlur={handleBlur}
          // The field's own placeholder, or none: an empty box must read as
          // empty. A numeric stand-in such as `0.00` reads as a filled-in zero
          // (and carries the wrong width for a JPY or KWD field).
          placeholder={currencyField?.placeholder}
          disabled={readonly || props.disabled}
          className={cn(PHONE_TOUCH_HEIGHT, symbolInset.insetClass, notice || placesNotice ? BAD_INPUT_BORDER : '', className)}
          // Surface the field's declared range (e.g. `min: 0` on a budget) so the
          // browser's spinner/keyboard affordances respect it (objectui#2572);
          // server-side validation still owns enforcement.
          min={typeof currencyField?.min === 'number' ? currencyField.min : undefined}
          max={typeof currencyField?.max === 'number' ? currencyField.max : undefined}
          step={step}
          data-decimal-places={places}
          // `refusal` is this widget's OWN reading and no host can produce it;
          // `error` keeps its single author (objectui#3222 / objectui#6716).
          aria-invalid={!!error || !!refusal || !!placesRefusal}
        />
      </div>
      <BadInputMessage refusal={notice ?? placesNotice} />
      {/* A record-mode amount declaring `homeAmount` (ADR-0144 D5): what the save will store. */}
      <HomeAmountPreview field={currencyField} amount={value} record={record} dataSource={dataSource} />
    </div>
  );
}

/**
 * The line under a home amount (ADR-0144 D5): the rate the engine used and the
 * document date that picked it, both read from the record's own `rateField` /
 * `rateDate` values, never recomputed. An amount already in the home currency
 * was converted at 1 with no rate row, so it says that instead. Nothing is
 * drawn while the record holds no rate (a blank amount stores a blank rate),
 * nor where the rate is another record's (`homeAmount.rateFrom`): the document
 * date did not pick it, and the rate field shows it.
 * Shared by the form widget above and the record page's cell.
 */
export function HomeAmountHint({
  source,
  record,
}: {
  source: HomeAmountSource;
  record: Readonly<Record<string, unknown>> | null | undefined;
}): React.ReactElement | null {
  const { t } = useFieldTranslation();
  const { currency: homeCurrency } = useLocalization();
  const locale = useDisplayLocale();
  const rate = record?.[source.rateField];
  if (rate == null || rate === '' || Number.isNaN(Number(rate))) return null;
  // Through the one resolver, so a code that lives on the parent (ADR-0144 D2
  // as amended) is read off the parent row, as the amount's symbol is.
  const code = resolveFieldCurrency({ currencyConfig: { currencyMode: 'record', currencyField: source.codeField } }, undefined, record);
  const className = 'text-xs text-muted-foreground';
  if (typeof code === 'string' && homeCurrency !== undefined && code.trim() === homeCurrency) {
    return <span className={className} data-testid="home-amount-hint">{t('fields.currencyHome.homeCurrency')}</span>;
  }
  const takenFrom = source.rateFromField ? record?.[source.rateFromField] : undefined;
  if (takenFrom != null && takenFrom !== '') return null;
  const date = record?.[source.rateDateField];
  if (date == null || date === '') return null;
  return (
    <span className={className} data-testid="home-amount-hint">
      {t('fields.currencyHome.convertedAt', {
        // The rate as stored, every digit: a rounded rate would not reproduce the home amount.
        rate: formatDisplayNumber(Number(rate), { locale, maximumFractionDigits: 12 }),
        // With its year always: a rate is looked up by the whole date.
        date: formatDate(date as string, undefined, { alwaysShowYear: true }),
      })}
    </span>
  );
}
