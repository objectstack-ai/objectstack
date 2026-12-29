/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { WORK_CALENDAR_CODE_PATTERN } from '@objectstack/spec/data';
import type { TextFieldMetadata } from '@object-ui/types';
import type { FieldWidgetComponentProps } from './types.js';
import { TextField } from './TextField.js';

const CODE_RX = new RegExp(WORK_CALENDAR_CODE_PATTERN);

/** The column a calendar's code is derived from. */
const NAME_FIELD = 'name';

/**
 * The code a working calendar's name yields, or `undefined` when it yields no
 * legal one (objectstack#40331, ruling 7622078170): the name in lowercase,
 * every run of other characters folded to one underscore, cut to the field's
 * `maxLength`, and then held to `WORK_CALENDAR_CODE_PATTERN`.
 *
 * A name with any character outside printable ASCII yields nothing: "中国标准"
 * has no spelling in the code's alphabet, and a code made of the name's ASCII
 * remainder ("中国 Standard" → `standard`) would name the calendar by a part
 * of its name the person never chose. Nor does a name that starts with a
 * digit once folded, which the pattern refuses.
 */
export function workCalendarCodeFromName(name: unknown, maxLength = 64): string | undefined {
  if (typeof name !== 'string') return undefined;
  const trimmed = name.trim();
  if (trimmed === '' || /[^\x20-\x7e]/.test(trimmed)) return undefined;
  const folded = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, Math.max(1, maxLength))
    .replace(/_+$/, '');
  return CODE_RX.test(folded) ? folded : undefined;
}

/**
 * WorkCalendarCodeField — `work-calendar-code`: a working calendar's code
 * (`sys_work_calendar.code`), filled from its name on a create form
 * (objectstack#40331).
 *
 * The box is `TextField`'s. What this widget adds needs the form's record
 * (`dependentValues`) and the create-form signal, the sibling writer the form
 * renderer hands it on a CREATE form only (`onAutofill`,
 * `CREATE_AUTOFILL_WIDGET_TYPES`): an edit form, an inline
 * editor and every other host draw the plain text box, so a stored code never
 * follows a renamed calendar.
 *
 * While the code is empty, or still holds the code it was last filled with,
 * each change of the name fills it again: with the code the name yields, or
 * empty when the name yields none. A code the person typed is theirs and is
 * never replaced; clearing it hands the box back to the name.
 */
export function WorkCalendarCodeField({
  dependentValues,
  onAutofill,
  ...props
}: FieldWidgetComponentProps<string>) {
  const maxLength = (props.field as TextFieldMetadata | undefined)?.maxLength;
  // The sibling writer is the create-form signal: the renderer hands it on a
  // create form only. The code itself is this field's own value, written
  // through `onChange` like a keystroke.
  const derived = onAutofill
    ? (workCalendarCodeFromName(dependentValues?.[NAME_FIELD], maxLength ?? 64) ?? '')
    : undefined;

  // Read inside the fill effect, which runs on a change of the derived code
  // alone: typing in the code box must not re-fill it. A layout effect runs
  // before the fill effect of the same commit, so both are current there.
  const latestRef = React.useRef({ value: props.value, onChange: props.onChange });
  React.useLayoutEffect(() => {
    latestRef.current = { value: props.value, onChange: props.onChange };
  });
  const lastFilledRef = React.useRef('');

  React.useEffect(() => {
    if (derived === undefined) return;
    const { value, onChange } = latestRef.current;
    const current = typeof value === 'string' ? value : '';
    if (current !== '' && current !== lastFilledRef.current) return;
    lastFilledRef.current = derived;
    if (current !== derived) onChange(derived);
  }, [derived]);

  return <TextField {...props} />;
}
