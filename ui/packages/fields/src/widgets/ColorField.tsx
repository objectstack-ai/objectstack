import React from 'react';
import { Input, EmptyValue, cn } from '@object-ui/components';
import { useFieldTranslation } from './useFieldTranslation.js';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';

/**
 * A colour as this field stores it: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`,
 * in either case, where the last digit or pair is the transparency. The
 * `pattern` of both text inputs, and the server's rule for a `color` value: a
 * form narrower than the server cannot save a record that the server holds.
 */
const COLOR_PATTERN = '^#(?:[A-Fa-f0-9]{3,4}|[A-Fa-f0-9]{6}|[A-Fa-f0-9]{8})$';
const COLOR_RE = new RegExp(COLOR_PATTERN);

/**
 * The two halves of a stored colour: `rgb` as the `#rrggbb` that a native
 * `<input type="color">` takes, and `alpha` as two digits, or `''` where the
 * value has none. `undefined` for a value that is no colour.
 */
function splitColor(value: unknown): { rgb: string; alpha: string } | undefined {
  if (typeof value !== 'string' || !COLOR_RE.test(value)) return undefined;
  let digits = value.slice(1).toLowerCase();
  if (digits.length < 6) digits = digits.replace(/./g, '$&$&');
  return { rgb: `#${digits.slice(0, 6)}`, alpha: digits.slice(6) };
}

/**
 * The swatches the grid's cell editor offers (objectstack#35688): the 500
 * shade of each Tailwind hue, then black, grey and white.
 */
const IN_CELL_SWATCHES = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
  '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#000000', '#6b7280', '#ffffff',
] as const;

/**
 * Color field widget: a native color picker beside a text box for the hex
 * value. The picker has no transparency, so a color picked there replaces the
 * first six digits and keeps the transparency that the value already has.
 */
export function ColorField({ value, onChange, field, readonly, error, inCell, onCommit, ...props }: FieldWidgetComponentProps<string>) {
  const colorField = field as any;
  const { t } = useFieldTranslation();
  const color = splitColor(value);
  const pickerValue = color?.rgb ?? '#000000';
  const onPick = (picked: string) => onChange(`${picked}${color?.alpha ?? ''}`);

  if (readonly) {
    return (
      <div className="flex items-center gap-2">
        <div
          className="w-6 h-6 rounded border border-input"
          style={{ backgroundColor: value || '#000000' }}
        />
        <span className="text-sm">{value || <EmptyValue />}</span>
      </div>
    );
  }

  if (inCell && !props.disabled) {
    // The grid's cell editor: the hex box takes the caret (Enter commits, Esc
    // leaves), a swatch picks and commits, and the browser's picker is one
    // more swatch for any other colour.
    // A swatch is a full colour: it is pressed for that colour in any
    // spelling, and not for a see-through one.
    const current = color && (color.alpha === '' || color.alpha === 'ff') ? color.rgb : undefined;
    return (
      <div className="flex w-56 flex-col gap-1.5" data-slot="color-in-cell">
        <Input
          {...toDomProps(props)}
          type="text"
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={colorField?.placeholder || '#000000'}
          pattern={COLOR_PATTERN}
          aria-invalid={!!error}
        />
        <div role="group" aria-label={t('fields.color.swatches')} className="grid grid-cols-10 gap-1">
          {IN_CELL_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              aria-label={hex}
              aria-pressed={current === hex}
              data-testid={`color-swatch-${hex.slice(1)}`}
              onClick={() => {
                onChange(hex);
                onCommit?.();
              }}
              className={cn(
                'h-4 w-4 rounded-sm border border-input bg-(--swatch)',
                current === hex && 'ring-2 ring-ring ring-offset-1 ring-offset-background',
              )}
              // The swatch's colour is the value it writes, carried as a custom
              // property read by a static utility (ui/AGENTS.md, Styling).
              style={{ '--swatch': hex } as React.CSSProperties}
            />
          ))}
          <input
            type="color"
            aria-label={t('fields.color.custom')}
            value={pickerValue}
            onChange={(e) => onPick(e.target.value)}
            className="h-4! w-4 cursor-pointer rounded-sm border border-input p-0"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        value={pickerValue}
        onChange={(e) => onPick(e.target.value)}
        disabled={readonly || props.disabled}
        className="w-10 h-10 rounded border border-input cursor-pointer"
        // Both focusable halves of this widget announce the same validation
        // state (objectui#3318).
        aria-invalid={!!error}
      />
      <Input
        // DOM pass-through onto the primary text control (objectui#3318): the
        // whitelist spread carries the form renderer's id / aria-describedby.
        {...toDomProps(props)}
        type="text"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={colorField?.placeholder || '#000000'}
        disabled={readonly || props.disabled}
        className={props.className}
        pattern={COLOR_PATTERN}
        // AFTER the spread so this widget's own computation wins (#3222).
        aria-invalid={!!error}
      />
    </div>
  );
}
