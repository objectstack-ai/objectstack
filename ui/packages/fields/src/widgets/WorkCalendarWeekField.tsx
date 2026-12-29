/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@object-ui/components';
import { WORK_CALENDAR_WEEKDAY_FIELDS } from '@objectstack/spec/browser-safe';
import type { FieldWidgetComponentProps } from './types.js';
import { TextField } from './TextField.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/** The working periods of a standard weekday: one period, nine to six. */
export const STANDARD_WEEKDAY_PERIODS = '09:00-18:00';

/**
 * The values "Fill standard week" writes: Monday to Friday
 * {@link STANDARD_WEEKDAY_PERIODS}, in the calendar's weekday columns
 * (`WORK_CALENDAR_WEEKDAY_FIELDS`, Monday first). Saturday and Sunday are not
 * in the patch, so hours the person entered for them stay as they are.
 */
export function standardWeekPatch(): Record<string, string> {
  const patch: Record<string, string> = {};
  for (const column of WORK_CALENDAR_WEEKDAY_FIELDS.slice(0, 5)) patch[column] = STANDARD_WEEKDAY_PERIODS;
  return patch;
}

/**
 * WorkCalendarWeekField — `work-calendar-week`: a working calendar's first
 * weekday column (`sys_work_calendar.monday_periods`), with a "Fill standard
 * week" button under it on a create form (objectstack#40331, ruling
 * 7622078170).
 *
 * The weekdays are never pre-filled: a create that leaves them out stores
 * days off, and the form previews only what omission stores. The button fills
 * Monday to Friday on demand, through the form's sibling writer, which the
 * form renderer hands this widget on a CREATE form only (`onAutofill`,
 * `CREATE_AUTOFILL_WIDGET_TYPES`). An edit form, an inline editor and every
 * other host draw the plain text box.
 */
export function WorkCalendarWeekField({ onAutofill, ...props }: FieldWidgetComponentProps<string>) {
  const { t } = useFieldTranslation();
  const box = <TextField {...props} />;
  if (!onAutofill || props.readonly || props.disabled) return box;
  return (
    <div className="flex flex-col gap-2">
      {box}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="work-calendar-fill-standard-week"
          onClick={() => onAutofill(standardWeekPatch())}
        >
          <CalendarClock className="me-1.5 h-4 w-4" aria-hidden="true" />
          {t('fields.workCalendarWeek.fill')}
        </Button>
        <span className="text-xs text-muted-foreground">{t('fields.workCalendarWeek.standard')}</span>
      </div>
    </div>
  );
}
