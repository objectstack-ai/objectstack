/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { Clock } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@object-ui/components';
import { PHONE_TOUCH_HEIGHT } from '../touchTarget.js';
import { useFieldTranslation } from '../useFieldTranslation.js';
import { localeHourLabel, minuteOptions } from './localeDateText.js';

/**
 * The minute grid of the minute control. Fixed: no field key declares a time
 * step (`step` is the slider's increment), and a value's own off-grid minute
 * is still offered, so nothing stored is rounded.
 */
export const TIME_COLUMNS_MINUTE_STEP = 5;

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export interface TimeColumnsProps {
  /** The value's hour, `00`-`23`; `undefined` with no value. */
  hour?: string;
  /** The value's minute, `00`-`59`; `undefined` with no value. */
  minute?: string;
  /** A pick in either control, with the other control's current value (`00` when it has none). */
  onPick: (hour: string, minute: string) => void;
  /** The display locale the hour labels are written in. */
  locale: string;
  /** The hour control, for a caller that moves the focus to it. */
  hourRef?: React.Ref<HTMLButtonElement>;
  disabled?: boolean;
  className?: string;
}

/**
 * The hour and minute controls of the platform's time picking
 * (objectstack#40010): the `datetime` picker's popover draws them under the
 * calendar (objectstack#32589), and the `time` picker draws them alone. One
 * component, so a time is picked one way wherever it is picked.
 *
 * The hour labels are the locale's own two-digit hour (`02 PM`, `14时`), the
 * minutes every {@link TIME_COLUMNS_MINUTE_STEP} plus the value's own.
 */
export function TimeColumns({ hour, minute, onPick, locale, hourRef, disabled, className }: TimeColumnsProps) {
  const { t } = useFieldTranslation();
  return (
    <div
      role="group"
      aria-label={t('fields.datePicker.time', { defaultValue: 'Time' })}
      className={cn('flex items-center gap-1.5 p-2', className)}
      data-testid="date-picker-time"
    >
      <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <Select value={hour} onValueChange={(h) => onPick(h, minute ?? '00')} disabled={disabled}>
        <SelectTrigger
          ref={hourRef}
          className={cn('h-8 w-[5.75rem]', PHONE_TOUCH_HEIGHT)}
          aria-label={t('fields.datePicker.hour', { defaultValue: 'Hour' })}
          data-testid="date-picker-hour"
        >
          <SelectValue placeholder="--" />
        </SelectTrigger>
        <SelectContent className="max-h-64">
          {HOURS.map((h) => {
            const v = String(h).padStart(2, '0');
            return (
              <SelectItem key={v} value={v}>
                {localeHourLabel(h, locale)}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      <span className="text-muted-foreground" aria-hidden="true">:</span>
      <Select value={minute} onValueChange={(m) => onPick(hour ?? '00', m)} disabled={disabled}>
        <SelectTrigger
          className={cn('h-8 w-[4.25rem]', PHONE_TOUCH_HEIGHT)}
          aria-label={t('fields.datePicker.minute', { defaultValue: 'Minute' })}
          data-testid="date-picker-minute"
        >
          <SelectValue placeholder="--" />
        </SelectTrigger>
        <SelectContent className="max-h-64">
          {minuteOptions(TIME_COLUMNS_MINUTE_STEP, minute).map((m) => (
            <SelectItem key={m} value={m}>
              {m}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
