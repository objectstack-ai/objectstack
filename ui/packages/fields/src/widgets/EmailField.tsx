import React from 'react';
import { Input, EmptyValue, cn, isPlaceholderEmail } from '@object-ui/components';
import { PHONE_TOUCH_HEIGHT } from './touchTarget.js';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { InCellTextInput } from './InCellTextInput.js';

/**
 * EmailField - Email address input with mailto link in readonly mode
 * Renders as a clickable mailto link when readonly, standard email input otherwise
 */
export function EmailField({ value, onChange, field, readonly, error, inCell, onCommit: _onCommit, ...props }: FieldWidgetComponentProps<string>) {
  const config = field;
  // A placeholder address is never shown (`placeholder-email.ts` in
  // components). The box draws as empty, and only what the user types
  // reaches `onChange`, so a form that leaves the field alone saves the
  // stored value unchanged.
  const shown = isPlaceholderEmail(value) ? '' : value;
  if (readonly) {
    if (!shown) return <EmptyValue />;
    return (
      <a 
        href={`mailto:${shown}`}
        className="text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 hover:underline"
      >
        {shown}
      </a>
    );
  }

  const domProps = toDomProps(props);

  // objectstack#36023 — in a list cell the cell itself is the input.
  if (inCell) {
    return (
      <InCellTextInput
        {...domProps}
        type="email"
        value={shown}
        onChange={(e) => onChange(e.target.value)}
        placeholder={config?.placeholder || 'email@example.com'}
        disabled={domProps.disabled}
        aria-invalid={!!error}
      />
    );
  }

  return (
    <Input
      {...domProps}
      type="email"
      className={cn(PHONE_TOUCH_HEIGHT, domProps.className)}
      value={shown || ''}
      onChange={(e) => onChange(e.target.value)}
      placeholder={config?.placeholder || 'email@example.com'}
      disabled={readonly || domProps.disabled}
      aria-invalid={!!error}
    />
  );
}
