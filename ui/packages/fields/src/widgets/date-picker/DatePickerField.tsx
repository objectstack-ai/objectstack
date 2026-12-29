/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { CalendarDays, X } from 'lucide-react';
import {
  Button,
  Calendar,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from '@object-ui/components';
import { PHONE_TOUCH_HEIGHT, PHONE_TOUCH_SQUARE } from '../touchTarget.js';
import { toDisplayDay } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import { FieldWidgetComponentProps } from '../types.js';
import { toDomProps } from '../toDomProps.js';
import { DateField } from '../DateField.js';
import { DateTimeField } from '../DateTimeField.js';
import {
  toDateInputValue,
  toDateTimeInputValue,
  fromDateTimeInputValue,
  isImpossibleStoredDay,
} from '../nativeDateValue.js';
import {
  formatLocaleDateText,
  localeDatePattern,
  parseLocaleDateText,
  toLocalDay,
  fromLocalDay,
} from './localeDateText.js';
import { useFieldTranslation } from '../useFieldTranslation.js';
import { isImeKey } from '../imeKey.js';
import { useHeldWallClock } from '../useHeldWallClock.js';
import { TimeColumns } from './TimeColumns.js';

/**
 * The `date` and date-time controls of the form field widgets
 * (objectui#12622, objectui#12642).
 *
 * `fieldWidgetMap`'s `date` / `datetime` widgets — what a record form resolves
 * `field:date` / `field:datetime` to, and what `getLazyFieldWidget` hands the
 * action-param and bulk-action dialogs — draw the platform picker instead of
 * the browser's native input: a text box in the display locale's format (keyboard
 * entry), a calendar popover (the same `Calendar` the calendar view's date
 * popover opens, localized by the same resolver), a clear button, and
 * today / tomorrow shortcuts.
 *
 * ## The value written is unchanged
 *
 * Both faces go through the native adapters `DateField` / `DateTimeField` use
 * (`toDateInputValue`, `toDateTimeInputValue`, `fromDateTimeInputValue`), so a
 * `date` field writes `YYYY-MM-DD` and a `datetime` field writes an ISO
 * instant, exactly as the native inputs did; clearing writes `''` as the
 * native inputs did.
 *
 * The time shown and typed, and the day the today / tomorrow picks name, are
 * the display zone's (`setDisplayTimeZone`), as every datetime cell and detail
 * field is: a time typed here is the time read there (objectstack#42896).
 *
 * ## Where the native input stays
 *
 * - The read-only face is `DateField` / `DateTimeField`'s own, rendered as is.
 * - `FieldEditWidget` (the grid's inline cell editor and the kanban
 *   required-fields dialog) draws THIS picker since objectui#12664, loaded
 *   lazily so it stays in its own chunk; the grid's cell seam blurs the
 *   control before Enter or a click outside commits, and that blur is where
 *   the typed text is read. plugin-detail's `InlineFieldInput` (the record
 *   page's details and highlights) delegates `date` and `datetime` to
 *   `FieldEditWidget` too since objectui#12759. The list filter rows are
 *   objectui#12743.
 * - A form whose `field:date` widget is not registered (no
 *   `@object-ui/fields` loaded) falls back to the form renderer's own
 *   `<input type={inputType}>`, with the `inputType` `ObjectForm` maps.
 *
 * ## The `datetime` face picks the time too (objectstack#32589)
 *
 * Its popover carries an hour and a minute control under the calendar, so a
 * time is chosen without typing the whole value. Picking a day keeps the
 * value's time; with no value yet it writes the day at `00:00` (the reading a
 * typed date with no time gets) and KEEPS THE POPOVER OPEN with focus on the
 * hour control, so the time is the next thing chosen rather than a midnight
 * committed out of sight. Picking a time with no value yet writes it on
 * today. Every pick goes through `fromDateTimeInputValue`, the same write the
 * text box uses. The `date` face is unchanged: no time row, and a day pick
 * closes the popover.
 *
 * ## A click in the text box opens the calendar too
 *
 * Outside a grid cell, a click in the text box opens the same popover its
 * calendar button opens, and the box keeps the focus: typing still edits the
 * text, Enter commits it and closes the popover, Escape closes it, and Tab
 * moves on without entering it. Only a click opens it: focus arriving by Tab
 * does not, so tabbing through a form never pops a calendar. Closing returns
 * the focus to the box when nothing else took it. The grid's in-cell face is
 * not this face: it shows the calendar beneath the box already.
 */
export function DatePickerField(props: FieldWidgetComponentProps<string>) {
  return <TemporalPicker {...props} withTime={false} />;
}

/** The popover's distance from the window's edges, in px. */
const POPOVER_COLLISION_PADDING = 8;

/**
 * Whether `el` sits in a dialog (a param dialog, a sheet, a confirm), whose
 * footer holds its primary button below the fields.
 */
function isInDialog(el: Element | null): boolean {
  return !!el?.closest('[role="dialog"], [role="alertdialog"]');
}

/**
 * The quick picks under the calendar (today, tomorrow, next week, no date):
 * one quiet style for all of them, text in the muted colour with a background
 * on hover only, 28px high. Below `sm` they keep the phone's touch height.
 */
const QUICK_PICK = cn('h-7 px-2 font-normal text-muted-foreground hover:text-foreground', PHONE_TOUCH_HEIGHT);

/** The `datetime` face of {@link DatePickerField}. */
export function DateTimePickerField(props: FieldWidgetComponentProps<string>) {
  return <TemporalPicker {...props} withTime />;
}

function TemporalPicker({
  value,
  onChange,
  field,
  readonly,
  error,
  onInvalidInputChange,
  withTime,
  inCell,
  onCommit,
  ...props
}: FieldWidgetComponentProps<string> & { withTime: boolean }) {
  const locale = useDisplayLocale();
  const { t } = useFieldTranslation();
  const noticeId = React.useId();
  const [open, setOpen] = React.useState(false);
  // Whether the popover was opened by a click in the text box, which keeps
  // the focus there, rather than by the calendar button.
  const [openedFromBox, setOpenedFromBox] = React.useState(false);
  // Whether the picker sits in a dialog, read when the popover opens. In one
  // the calendar opens above the box: below it, it covered the dialog's
  // footer and its primary button, which took a click elsewhere to reach.
  const [inDialog, setInDialog] = React.useState(false);
  const panelId = React.useId();
  const boxRef = React.useRef<HTMLInputElement>(null);
  const hourRef = React.useRef<HTMLButtonElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  // The value in the native control's shape: `YYYY-MM-DD`, or the display
  // zone's wall clock `YYYY-MM-DDTHH:mm`. `''` for an empty value and for a stored day that
  // does not exist (named in the notice below, as `DateField` names it).
  const impossible = isImpossibleStoredDay(value);
  const nativeValue = impossible ? '' : withTime ? toDateTimeInputValue(value) : toDateInputValue(value);
  const shown = formatLocaleDateText(nativeValue, locale, withTime);
  const { hold, timeZone } = useHeldWallClock(withTime ? nativeValue : '', (next) =>
    onChange(fromDateTimeInputValue(next)),
  );

  const [text, setText] = React.useState(shown);
  const [badText, setBadText] = React.useState<string | null>(null);
  // A new value or locale from outside replaces the text; typing does not
  // reach here until it is committed. Adjusted while rendering (React's
  // "storing information from previous renders"), not in an effect.
  const [lastShown, setLastShown] = React.useState(shown);
  // The one change that is not a new value is the display zone moving: the text
  // is drawn again on the new clock, but one still being typed is kept.
  const [lastZone, setLastZone] = React.useState(timeZone);
  if (timeZone !== lastZone) setLastZone(timeZone);
  if (shown !== lastShown) {
    setLastShown(shown);
    if (timeZone === lastZone || text === lastShown) {
      setText(shown);
      setBadText(null);
    }
  }

  // Text that names no date is never written, so the host has to be told, or
  // the form saves the old value as if nothing had been typed
  // (objectstack#27483). Reported on change only, and withdrawn on unmount.
  const pattern = localeDatePattern(locale, withTime);
  const invalidMessage = !readonly && badText !== null
    ? t('fields.datePicker.invalid', { value: badText, format: pattern })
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
    const ReadonlyFace = withTime ? DateTimeField : DateField;
    return <ReadonlyFace value={value} onChange={onChange} field={field} readonly error={error} {...props} />;
  }

  const domProps = toDomProps(props);
  const disabled = !!domProps.disabled;

  /** Writes a native-shaped value (or `''`) in the field's stored shape. */
  const write = (next: string) => {
    const stored = withTime ? fromDateTimeInputValue(next) : next;
    setBadText(null);
    setText(formatLocaleDateText(next, locale, withTime));
    if (next === nativeValue) return;
    if (withTime) hold(next);
    onChange(stored);
  };

  /** Reads the typed text; `false` when it names no date. */
  const commitText = () => {
    const parsed = parseLocaleDateText(text, locale, withTime);
    if (parsed === null) {
      setBadText(text);
      return false;
    }
    write(parsed);
    return true;
  };

  /**
   * A day picked in the calendar or by a shortcut keeps the value's time. On
   * the `datetime` face the popover stays open and the hour control takes
   * focus, so the time is chosen next.
   */
  const pickDay = (day: Date | undefined) => {
    if (!day) return;
    if (!withTime) {
      write(toLocalDay(day));
      setOpen(false);
      // In a grid cell the pick is the whole edit: the grid commits it.
      onCommit?.();
      return;
    }
    const time = nativeValue.slice(11, 16) || '00:00';
    write(`${toLocalDay(day)}T${time}`);
    hourRef.current?.focus();
  };

  // The value's hour and minute (`HH`, `mm`), `undefined` with no value.
  const hour = nativeValue ? nativeValue.slice(11, 13) : undefined;
  const minute = nativeValue ? nativeValue.slice(14, 16) : undefined;

  /** A time picked on the `datetime` face, on the value's day or today. */
  const pickTime = (nextHour: string, nextMinute: string) => {
    const day = nativeValue.slice(0, 10) || toLocalDay(toDisplayDay());
    write(`${day}T${nextHour}:${nextMinute}`);
  };

  /** The in-cell face's clear pick: empties the value and ends the edit. */
  const clearAndCommit = () => {
    write('');
    setOpen(false);
    onCommit?.();
  };

  const shortcut = (offsetDays: number) => {
    const day = toDisplayDay();
    day.setDate(day.getDate() + offsetDays);
    pickDay(day);
  };

  const selected = nativeValue ? fromLocalDay(nativeValue) : undefined;
  // A host that takes the report shows its text as the field's error.
  const notice = invalidMessage !== null && !onInvalidInputChange
    ? invalidMessage
    : impossible
      ? t(withTime ? 'fields.dateTime.impossibleDay' : 'fields.date.impossibleDay', { value: String(value) })
      : null;
  const describedBy = notice
    ? [domProps['aria-describedby'], noticeId].filter(Boolean).join(' ')
    : domProps['aria-describedby'];

  /**
   * The text box: the value as the reader's locale writes it, typeable. With
   * `opensPopover` a click in it opens the calendar popover too.
   */
  const textBox = (className: string, opensPopover = false) => (
    <Input
      {...domProps}
      ref={boxRef}
      type="text"
      inputMode="numeric"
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
        // objectstack#35996 — an Enter that picks an input-method candidate
        // does not commit the half-typed text.
        if (isImeKey(e)) return;
        if (e.key === 'Enter') {
          // Commit, and keep a bare Enter from submitting the form with
          // the text not yet read.
          e.preventDefault();
          if (commitText() && opensPopover) setOpen(false);
        }
      }}
      onClick={opensPopover ? (e) => {
        domProps.onClick?.(e);
        if (open || disabled) return;
        setOpenedFromBox(true);
        setInDialog(isInDialog(boxRef.current));
        setOpen(true);
      } : domProps.onClick}
      disabled={disabled}
      // After the DOM spread, the objectui#3222 idiom `DateField` follows.
      aria-invalid={!!error || impossible || badText !== null}
      aria-describedby={describedBy}
      // The popover relationship Radix gives the calendar button.
      aria-haspopup={opensPopover ? 'dialog' : undefined}
      aria-expanded={opensPopover ? open : undefined}
      aria-controls={opensPopover && open ? panelId : undefined}
    />
  );

  /** The calendar, the time on the `datetime` face, and the quick picks. */
  const panel = (
    <>
      {/* Opens on the value's month, and on today's with no value. */}
      {/* Below `sm` each day and month arrow is a 44 px cell: seven fit a 375 px screen. */}
      <Calendar
        mode="single"
        defaultMonth={selected}
        selected={selected}
        today={toDisplayDay()}
        onSelect={pickDay}
        // Opened from the text box, the focus stays in the box.
        autoFocus={!inCell && !openedFromBox}
        className="[--cell-size:2.75rem] sm:[--cell-size:2rem]"
      />
      {withTime ? (
        <TimeColumns
          hour={hour}
          minute={minute}
          onPick={pickTime}
          locale={locale}
          hourRef={hourRef}
          className="border-t"
        />
      ) : null}
      <div className="flex items-center justify-between gap-1 border-t p-2" data-testid="date-picker-quick-picks">
        <Button type="button" variant="ghost" size="sm" className={QUICK_PICK} onClick={() => shortcut(0)}>
          {t('fields.datePicker.today')}
        </Button>
        <Button type="button" variant="ghost" size="sm" className={QUICK_PICK} onClick={() => shortcut(1)}>
          {t('fields.datePicker.tomorrow')}
        </Button>
        {inCell ? (
          <>
            {/* Seven days from today (ruling of record 7057128455). */}
            <Button type="button" variant="ghost" size="sm" className={QUICK_PICK} onClick={() => shortcut(7)} data-testid="date-picker-next-week">
              {t('fields.datePicker.nextWeek')}
            </Button>
            <Button type="button" variant="ghost" size="sm" className={QUICK_PICK} onClick={clearAndCommit} data-testid="date-picker-clear-pick">
              {t('fields.datePicker.clearPick')}
            </Button>
          </>
        ) : null}
      </div>
    </>
  );

  const noticeLine = notice ? (
    <p id={noticeId} className="text-xs text-destructive" data-testid="date-picker-notice">
      {notice}
    </p>
  ) : null;

  if (inCell) {
    // The grid's cell editor (objectstack#36023): one panel under the cell,
    // the typeable box on top and the calendar always showing beneath it.
    return (
      <div
        ref={rootRef}
        // The calendar takes the panel's own surface, centred over the wider
        // row of quick picks.
        className="w-max space-y-1 [&_[data-slot=calendar]]:mx-auto [&_[data-slot=calendar]]:bg-transparent"
        data-slot="date-picker"
        data-in-cell-face="panel"
      >
        <div className="p-2 pb-0">{textBox('h-8')}</div>
        {panel}
        {noticeLine ? <div className="px-2 pb-2">{noticeLine}</div> : null}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-1" data-slot="date-picker">
      <div className="relative">
        {/* Below `sm` the two buttons inside grow to the touch floor, so the
            text stops short of both (2 x 44 px plus the gap). */}
        {textBox(cn(PHONE_TOUCH_HEIGHT, 'pe-24 sm:pe-16', domProps.className), true)}
        <div className="absolute inset-y-0 end-1 flex items-center gap-0.5">
          {!disabled && (text || nativeValue) ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn('h-7 w-7', PHONE_TOUCH_SQUARE)}
              aria-label={t('fields.datePicker.clear')}
              data-testid="date-picker-clear"
              onClick={() => write('')}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          <Popover
            open={open}
            onOpenChange={(next) => {
              // Only the calendar button and a dismissal come through here.
              if (next) {
                setOpenedFromBox(false);
                setInDialog(isInDialog(boxRef.current));
              }
              setOpen(next);
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-7 w-7', PHONE_TOUCH_SQUARE)}
                disabled={disabled}
                aria-label={t('fields.datePicker.openCalendar')}
                aria-controls={open ? panelId : undefined}
                data-testid="date-picker-trigger"
              >
                <CalendarDays className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              id={panelId}
              className="w-auto p-0"
              align="end"
              // Collision-aware: kept off the window's edges, and flipped to
              // the other side when the preferred one has no room.
              side={inDialog ? 'top' : 'bottom'}
              avoidCollisions
              collisionPadding={POPOVER_COLLISION_PADDING}
              onOpenAutoFocus={(e) => {
                if (openedFromBox) e.preventDefault();
              }}
              // A click or focus in the text box is not a click outside.
              onInteractOutside={(e) => {
                if (boxRef.current?.contains(e.target as Node)) e.preventDefault();
              }}
              onCloseAutoFocus={(e) => {
                if (!openedFromBox) return;
                // Not to the calendar button: back to the box, unless the
                // close moved the focus somewhere else on purpose.
                e.preventDefault();
                const active = document.activeElement;
                if (!active || active === document.body) boxRef.current?.focus();
              }}
            >
              {panel}
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {noticeLine}
    </div>
  );
}
