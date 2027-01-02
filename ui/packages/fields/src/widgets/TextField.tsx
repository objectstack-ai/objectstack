import React from 'react';
import { Input, Textarea, EmptyValue, cn } from '@object-ui/components';
import type { TextFieldMetadata, TextareaFieldMetadata } from '@object-ui/types';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { PHONE_TOUCH_HEIGHT } from './touchTarget.js';
import { CurrencyCodeField, isCurrencyCodeField } from './CurrencyCodeField.js';
import { CountryField, isCountryCodeField } from './CountryField.js';
import { ScanFieldButton, useFieldScanOffered } from './ScanFieldButton.js';
import { InCellTextInput } from './InCellTextInput.js';
import { declaresUnitCode } from '@object-ui/core';
import { UnitCodeField } from './UnitCodeField.js';

/**
 * TextField - Standard single-line or multi-line text input
 * Automatically renders as a textarea when rows are configured in field metadata
 */
export function TextField({ value, onChange, field, readonly, error, inCell, onCommit: _onCommit, ...props }: FieldWidgetComponentProps<string>) {
  const fieldData = field;
  // Read before any early return: hooks run in the same order on every render.
  const scanOffered = useFieldScanOffered();

  // A record-currency code field (ADR-0144 D2) — `valueDomain:
  // 'iso_4217_currency'` declared on the field — is chosen from the ISO 4217
  // list, never typed: keyed off the DECLARATION, so every host that renders a
  // text field (form, inline edit, action dialog) gets the select.
  if (isCurrencyCodeField(fieldData)) {
    return <CurrencyCodeField value={value} onChange={onChange} field={field} readonly={readonly} error={error} {...props} />;
  }

  // A country code field (`valueDomain: 'iso_3166_alpha2'`) is chosen from the
  // country list under the reader's names (objectstack#47108).
  if (isCountryCodeField(fieldData)) {
    return <CountryField value={value} onChange={onChange} field={field} readonly={readonly} error={error} {...props} />;
  }

  // A unit code field (ADR-0158 Open item 8): declared `unitMode: 'code'`, or
  // the `unitField` a quantity points at (stamped by the form). Chosen from
  // the units the server accepts and shown by name, never typed.
  if (declaresUnitCode(fieldData as { type?: string; unitConfig?: unknown })) {
    return <UnitCodeField value={value} onChange={onChange} field={field} readonly={readonly} error={error} {...props} />;
  }

  if (readonly) {
    return <span className="text-sm">{value || <EmptyValue />}</span>;
  }

  // Cast for rows property
  const rows = (fieldData as unknown as TextareaFieldMetadata)?.rows;

  const domProps = toDomProps(props);

  // The spec's `maxLength` (objectui#10179), read the way `TextAreaField`
  // reads it and put on whichever element renders below. `TextFieldMetadata`
  // and `TextareaFieldMetadata` both declare it by reference to
  // `FieldSchema.maxLength` (objectui#11070), so the read is compiler-checked.
  // `toDomProps` forwards no `maxLength`, so this read is the only way a
  // declared ceiling reaches the input. The retired snake_case `max_length`
  // is read by no widget.
  const maxLength = (fieldData as TextFieldMetadata | TextareaFieldMetadata | undefined)?.maxLength;

  /**
   * `aria-invalid` is written AFTER the DOM spread in both branches below, the
   * objectui#3222 idiom the other readers already share (`SelectField`,
   * `EmailField`, `NumberField`): `error` is the published validation slot
   * (`@objectstack/spec/ui`'s `FieldWidgetPropsSchema`), and `!!undefined`
   * yields an explicit `"false"` so a valid field SAYS it is valid rather than
   * staying mute.
   *
   * Reading it here is what makes the delivery non-inert for `text`
   * (objectui#7126). In the FORM this widget was already announced correctly —
   * `<FormControl>` is a Radix `Slot` and its `aria-invalid` reached the input
   * through the spread untouched. Every OTHER host of this widget was not:
   * `FieldEditWidget` renders no Slot, so the kanban required-fields dialog and
   * the grid / detail inline editors hand the state over as the declared
   * `error` prop (delivered since `f08bcd9af`) and nothing read it — the red
   * "Required" hint was on screen while assistive tech was told nothing.
   *
   * MARKING only. The message TEXT stays with the host (`<FormMessage/>` in the
   * form, the red hint in the dialog); a widget that printed it too would show
   * the user the same sentence twice.
   */
  if (rows && rows > 1) {
    return (
      <Textarea
        {...domProps}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={fieldData?.placeholder}
        maxLength={maxLength}
        disabled={readonly || domProps.disabled}
        aria-invalid={!!error}
      />
    );
  }

  const isPassword = fieldData?.type === 'password';

  // objectstack#36023 — in a list cell the cell itself is the input.
  if (inCell && !isPassword) {
    return (
      <InCellTextInput
        {...domProps}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={fieldData?.placeholder}
        maxLength={maxLength}
        disabled={domProps.disabled}
        aria-invalid={!!error}
      />
    );
  }
  const input = (
    <Input
      {...domProps}
      type={isPassword ? 'password' : 'text'}
      className={cn(PHONE_TOUCH_HEIGHT, domProps.className)}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      placeholder={fieldData?.placeholder}
      maxLength={maxLength}
      disabled={readonly || domProps.disabled}
      aria-invalid={!!error}
    />
  );

  // Inside the mobile shell, an editable single-line text input offers the
  // shell's code scanner. The decoded text REPLACES the value through
  // `onChange`, the same path a keystroke takes, so the host's validation
  // judges it; it is not cut to `maxLength` (that would lose scanned data
  // silently). A password input and a disabled one offer no scan.
  if (!scanOffered || isPassword || domProps.disabled) return input;
  return (
    <div className="flex items-center gap-1.5">
      {input}
      <ScanFieldButton onScan={onChange} />
    </div>
  );
}
