// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { TextAreaField, TextCellRenderer, coerceToSafeValue, type CellRendererProps } from '@object-ui/fields';

const ignoreChange = (): void => {};

/**
 * A long text as the place it stands in draws one: in full on a record page
 * (`wholeText`), through the textarea widget's own read display, and on one
 * line everywhere else.
 */
export function LongTextCell(props: CellRendererProps) {
  const { value, field, wholeText } = props;
  if (!wholeText) return <TextCellRenderer {...props} />;
  return <TextAreaField field={field} value={String(coerceToSafeValue(value) ?? '')} onChange={ignoreChange} readonly />;
}
