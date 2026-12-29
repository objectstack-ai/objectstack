/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { Clock } from 'lucide-react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@object-ui/components';
import { formatTimeOfDay } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import { PHONE_TOUCH_HEIGHT, PHONE_TOUCH_SQUARE } from '../touchTarget.js';
import { FieldWidgetComponentProps } from '../types.js';
import { toDomProps } from '../toDomProps.js';
import { TimeField } from '../TimeField.js';
import { useFieldTranslation } from '../useFieldTranslation.js';
import { isImeKey } from '../imeKey.js';
import { localeTimePattern, parseLocaleTimeText } from './localeDateText.js';
import { TimeColumns } from './TimeColumns.js';

/** A stored time of day: `HH:mm`, or `HH:mm:ss` (a fraction after it is ignored). */
const STORED_TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?/;

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * The `time` control of the form field widgets and the inline editors
 * (objectstack#40010), in place of the browser's `<input type="time">`, whose
 * face and 12/24-hour clock followed the machine's locale rather than the
 * console's.
 *
 * - A text box showing the value as the read face writes it (`2:30 pm`,
 *   `下午2:30`: `formatTimeOfDay`, objectstack#39988). What is typed is read
 *   on blur and on Enter (`parseLocaleTimeText`): `9:5` is `09:05`, `930` is
 *   `09:30`, `2:30 pm` is `14:30`. Text that names no time is never written;
 *   the box is marked invalid and the host is told, as the date picker does.
 * - A clock button opening a popover with the hour and minute controls
 *   ({@link TimeColumns}, the ones the `datetime` popover draws).
 * - In a grid cell or a record page's in-place editor (`inCell`) the
 *   controls are drawn open under the box, as the date picker's in-cell face
 *   draws its calendar, and the Enter that reads a typed time goes on to the
 *   host, which saves it.
 *
 * ## The value written
 *
 * `HH:mm`, as the native input wrote it; `HH:mm:ss` when the stored value had
 * seconds or the typed text names some, so a stored second is never dropped
 * by an edit that did not touch it. Clearing writes `''`.
 *
 * The read-only face is `TimeField`'s own.
 */
export function TimePickerField({
  value,
  onChange,
  field,
  readonly,
  error,
  onInvalidInputChange,
  inCell,
  onCommit: _onCommit,
  ...props
}: FieldWidgetComponentProps<string>) {
  const locale = useDisplayLocale();
  const { t } = useFieldTranslation();
  const noticeId = React.useId();
  const panelId = React.useId();
  const [open, setOpen] = React.useState(false);

  const stored = typeof value === 'string' ? STORED_TIME_RE.exec(value) : null;
  const hour = stored?.[1];
  const minute = stored?.[2];
  const storedSeconds = stored?.[3];
  const shown = stored ? formatTimeOfDay(value as string, { locale }) ?? String(value) : value ? String(value) : '';

  const [text, setText] = React.useState(shown);
  const [badText, setBadText] = React.useState<string | null>(null);
  // A new value or locale from outside replaces the text; typing does not
  // reach here until it is committed (the date picker's rule).
  const [lastShown, setLastShown] = React.useState(shown);
  if (shown !== lastShown) {
    setLastShown(shown);
    setText(shown);
    setBadText(null);
  }

  const pattern = localeTimePattern(locale);
  const invalidMessage = !readonly && badText !== null
    ? t('fields.timePicker.invalid', { value: badText, format: pattern })
    : null;
  const reportInvalid = React.useRef(onInvalidInputChange);
  React.useEffect(() => {
    reportInvalid.current = onInvalidInputChange;
  });
  const reported = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (reported.current === invalidMessage) return;
    reported.current = invalidMessage;
    reportInvalid.current?.(invalidMessage);
  }, [invalidMessage]);
  React.useEffect(() => () => {
    if (reported.current === null) return;
    reported.current = null;
    reportInvalid.current?.(null);
  }, []);

  if (readonly) {
    return <TimeField value={value} onChange={onChange} field={field} readonly error={error} {...props} />;
  }

  const domProps = toDomProps(props);
  const disabled = !!domProps.disabled;

  /** Writes a stored-shape time (or `''`) and shows it as the face writes it. */
  const write = (next: string) => {
    setBadText(null);
    setText(next ? formatTimeOfDay(next, { locale }) ?? next : '');
    if (next !== (value ?? '')) onChange(next);
  };

  const timeOf = (h: number, m: number, s?: number) => {
    const seconds = s ?? (storedSeconds !== undefined ? 0 : undefined);
    return `${pad2(h)}:${pad2(m)}${seconds !== undefined ? `:${pad2(seconds)}` : ''}`;
  };

  /** Reads the typed text; `false` when it names no time. */
  const commitText = () => {
    const parsed = parseLocaleTimeText(text, locale);
    if (parsed === null) {
      setBadText(text);
      return false;
    }
    if (parsed === '') {
      write('');
      return true;
    }
    // Text that still reads as the value is the value: its seconds stay.
    if (text === shown && stored) return true;
    write(timeOf(parsed.hour, parsed.minute, parsed.second));
    return true;
  };

  /** A pick in the hour or minute control keeps the stored seconds. */
  const pickTime = (nextHour: string, nextMinute: string) => {
    write(`${nextHour}:${nextMinute}${storedSeconds !== undefined ? `:${storedSeconds}` : ''}`);
  };

  const notice = invalidMessage !== null && !onInvalidInputChange ? invalidMessage : null;
  const describedBy = notice
    ? [domProps['aria-describedby'], noticeId].filter(Boolean).join(' ')
    : domProps['aria-describedby'];

  const textBox = (className: string) => (
    <Input
      {...domProps}
      type="text"
      autoComplete="off"
      className={className}
      placeholder={pattern}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        commitText();
        domProps.onBlur?.(e);
      }}
      onKeyDown={(e) => {
        // An Enter that picks an input-method candidate commits nothing.
        if (isImeKey(e)) return;
        if (e.key === 'Enter') {
          const committed = commitText();
          // In a form a bare Enter would submit it, so the picker keeps it.
          // In a cell or an in-place editor the Enter that read a time also
          // saves it: the host's own Enter goes on with the value written. A
          // refused text keeps the Enter, so nothing is saved.
          if (!committed || !inCell) e.preventDefault();
          if (committed) setOpen(false);
        }
      }}
      disabled={disabled}
      // After the DOM spread, the objectui#3222 idiom.
      aria-invalid={!!error || badText !== null}
      aria-describedby={describedBy}
      data-testid="time-picker-input"
    />
  );

  const noticeLine = notice ? (
    <p id={noticeId} className="text-xs text-destructive" data-testid="time-picker-notice">
      {notice}
    </p>
  ) : null;

  if (inCell) {
    // The grid's cell editor: the typeable box on top, the controls always
    // showing beneath it.
    return (
      <div className="w-max space-y-1" data-slot="time-picker" data-in-cell-face="panel">
        <div className="p-2 pb-0">{textBox('h-8 w-40')}</div>
        <TimeColumns hour={hour} minute={minute} onPick={pickTime} locale={locale} disabled={disabled} />
        {noticeLine ? <div className="px-2 pb-2">{noticeLine}</div> : null}
      </div>
    );
  }

  return (
    <div className="space-y-1" data-slot="time-picker">
      <div className="relative">
        {textBox(cn(PHONE_TOUCH_HEIGHT, 'pe-12 sm:pe-9', domProps.className))}
        <div className="absolute inset-y-0 end-1 flex items-center">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-7 w-7', PHONE_TOUCH_SQUARE)}
                disabled={disabled}
                aria-label={t('fields.timePicker.openClock')}
                aria-controls={open ? panelId : undefined}
                data-testid="time-picker-trigger"
              >
                <Clock className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent id={panelId} className="w-auto p-0" align="end">
              <TimeColumns hour={hour} minute={minute} onPick={pickTime} locale={locale} />
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {noticeLine}
    </div>
  );
}
