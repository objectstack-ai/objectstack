import React from 'react';
import { normalizeUrlFieldValue } from '@objectstack/spec/browser-safe';
import { Input, EmptyValue, cn } from '@object-ui/components';
import { PHONE_TOUCH_HEIGHT } from './touchTarget.js';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { InCellTextInput } from './InCellTextInput.js';
import { urlFieldLinkHref } from '../urlFieldRules.js';

/**
 * UrlField - URL input with clickable link in readonly mode.
 *
 * A bare domain is a URL here (objectstack#40630): the inputs are plain text
 * inputs with the URL keyboard (`inputMode="url"`), so the browser never blocks
 * a submit with its own, unlocalized "enter a URL" tooltip; on blur the value
 * takes the spec's one rule, `normalizeUrlFieldValue` (`acme.example` →
 * `https://acme.example`), the same rule the server applies on every write.
 * A value that is still not a URL is refused by the server's localized
 * `invalid_url`.
 *
 * Read-only, a stored scheme-less host (written before that rule, by a driver,
 * or synced from an external source) links to its `https://` form; anything
 * that is not then an http(s) URL or a same-origin `/…` path renders as plain
 * text, never as a link — the same `urlFieldLinkHref` the url cell renderer
 * asks.
 */
export function UrlField({ value, onChange, field, readonly, error, inCell, onCommit: _onCommit, ...props }: FieldWidgetComponentProps<string>) {
  const config = field;
  if (readonly) {
    if (!value) return <EmptyValue />;

    const href = urlFieldLinkHref(value);
    if (href === undefined) {
      return <span className="text-sm">{value}</span>;
    }

    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 hover:underline"
      >
        {value}
      </a>
    );
  }

  const domProps = toDomProps(props);
  const hostOnBlur = domProps.onBlur;
  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const typed = e.target.value;
    const normalized = normalizeUrlFieldValue(typed);
    if (normalized !== typed) onChange(normalized);
    hostOnBlur?.(e);
  };

  // objectstack#36023 — in a list cell the cell itself is the input.
  if (inCell) {
    return (
      <InCellTextInput
        {...domProps}
        type="text"
        inputMode="url"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={handleBlur}
        placeholder={config?.placeholder || 'https://example.com'}
        disabled={domProps.disabled}
        aria-invalid={!!error}
      />
    );
  }

  return (
    <Input
      {...domProps}
      type="text"
      inputMode="url"
      className={cn(PHONE_TOUCH_HEIGHT, domProps.className)}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      onBlur={handleBlur}
      placeholder={config?.placeholder || 'https://example.com'}
      disabled={readonly || domProps.disabled}
      aria-invalid={!!error}
    />
  );
}
