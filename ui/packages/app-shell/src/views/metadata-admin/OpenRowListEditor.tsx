// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The editor of an OPEN ROW LIST: an array whose rows are objects that declare
 * no properties, such as a seed's `records` (a row's keys are the fields of an
 * object the schema cannot name). The row table draws one column per declared
 * property and so has none to draw here; the rows are written as JSON.
 *
 * ⛔ Text that is not a list of objects is written to the draft AS the text,
 * never dropped: the draft holds what the screen shows, so a save can neither
 * send the last list that did parse nor lose what was typed. Whoever saves the
 * draft refuses it first ({@link brokenOpenRowLists}); the schema refuses a
 * string under an array key in any case.
 */

import * as React from 'react';
import { Textarea } from '@object-ui/components';
import { t, useMetadataLocale } from './i18n.js';

type JsonSchema = Record<string, any>;

/** Whether `schema` is an array of objects that declare no properties. */
export function isOpenRowList(schema: JsonSchema | undefined): boolean {
  const items = schema?.type === 'array' ? schema.items : undefined;
  return items?.type === 'object' && Object.keys(items.properties ?? {}).length === 0;
}

const isRow = (row: unknown) => row !== null && typeof row === 'object' && !Array.isArray(row);

/** Whether the key is unset or holds a list of objects. */
const isRowList = (value: unknown) => value === undefined || (Array.isArray(value) && value.every(isRow));

/** What a value that is neither says at its field. */
export const OPEN_ROW_LIST_REASON = 'engine.form.openRowList';

/** The top-level open row lists of `schema` whose value in `draft` a save must refuse. */
export function brokenOpenRowLists(schema: JsonSchema | undefined, draft: Record<string, unknown>): string[] {
  return Object.entries((schema?.properties ?? {}) as Record<string, JsonSchema>)
    .filter(([field, prop]) => isOpenRowList(prop) && !isRowList(draft[field]))
    .map(([field]) => field);
}

const textOf = (value: unknown): string =>
  value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);

/** What the text writes: nothing when blank, the rows when it is a list of objects, else the text itself. */
function valueOf(text: string): unknown {
  if (!text.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRowList(parsed) ? parsed : text;
  } catch {
    return text;
  }
}

export function OpenRowListEditor({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
}: {
  id?: string;
  ariaLabelledBy?: string;
  required?: boolean;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly?: boolean;
}) {
  const locale = useMetadataLocale();
  const errorId = React.useId();
  const [text, setText] = React.useState(() => textOf(value));

  // A value written elsewhere (a load, a reset, the Source tab) replaces the
  // text. One this box wrote does not: re-formatting under the author would
  // move the caret on every keystroke that completes a list.
  const stored = JSON.stringify(value);
  React.useEffect(() => {
    setText((current) => (JSON.stringify(valueOf(current)) === stored ? current : textOf(value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stored` is `value` by content
  }, [stored]);

  const broken = !isRowList(value);
  return (
    <div className="space-y-1">
      <Textarea
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-required={required ? true : undefined}
        aria-invalid={broken ? true : undefined}
        aria-describedby={broken ? errorId : undefined}
        rows={8}
        spellCheck={false}
        className="font-mono text-xs"
        value={text}
        readOnly={readOnly}
        onChange={(e) => {
          setText(e.target.value);
          onChange(valueOf(e.target.value));
        }}
      />
      {broken && (
        <div id={errorId} className="text-xs text-destructive">
          {t(OPEN_ROW_LIST_REASON, locale)}
        </div>
      )}
    </div>
  );
}
