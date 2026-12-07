import React from 'react';
import { EmptyValue } from '@object-ui/components';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { CodeSurface } from './CodeSurface.js';

/**
 * Code field widget: the shared {@link CodeSurface} in the field's
 * `language`, for editing and, read-only, for reading (objectstack#40010).
 * The box grows with the code from 3 to 16 lines; the language's tokens are
 * coloured once the highlighter has loaded.
 */
export function CodeField({ value, onChange, field, readonly, error, inCell, ...props }: FieldWidgetComponentProps<string>) {
  const config = field;
  const language: string = (config as any)?.language ?? 'javascript';
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);

  if (readonly) {
    if (!text) return <EmptyValue />;
    return <CodeSurface value={text} language={language} readOnly className={props.className} />;
  }

  const domProps = toDomProps(props) as Record<string, unknown>;
  const { className: _className, disabled, ...textareaProps } = domProps;

  return (
    <CodeSurface
      // DOM pass-through onto the real focusable control (objectui#3318).
      textareaProps={textareaProps}
      value={text}
      onChange={(next) => onChange(next)}
      language={language}
      placeholder={config?.placeholder || `// Write ${language} code here...`}
      disabled={!!disabled}
      inCell={inCell}
      className={props.className}
      // `error` is the published validation slot (#3222), `!!undefined` →
      // explicit "false".
      invalid={!!error}
    />
  );
}
