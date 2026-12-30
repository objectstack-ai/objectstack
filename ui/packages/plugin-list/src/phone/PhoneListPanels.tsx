/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The phone's list toolbar and its panels (objectstack#35883, objectstack#35884).
 *
 * The phone is the same console at a narrow width, not a second app: every
 * panel here draws the desktop's own content in a different container.
 *
 * - `PhonePanelSheet`: the container. A sheet that rises from the bottom and
 *   covers nearly the whole screen; a round 「×」 at the top left, the title in
 *   the middle, a round 「✓」 at the top right. A swipe down, the overlay or
 *   Escape close it as 「×」 does.
 * - `PhoneSortSheet`: the list's sort levels on two lines each
 *   (`PhoneSortLevels`, the same `SortItem`s the desktop `SortBuilder` edits),
 *   `SortPanel` (the desktop's field list with the direction on top) to add
 *   one and `FieldList` to change a level's field.
 * - `PhoneFilterSheet`: one item per filter, then `FilterPanel` (the desktop's
 *   field list → values steps) to add or change one.
 * - `PhoneViewSettingsSheet`: `ViewSettingsContent`, the desktop's 视图设置.
 *
 * The one behaviour the phone adds is 「✓ to apply」 on sort and filter: the
 * sheet edits a copy of the list's sort or filter (the staging layer) and hands
 * it to the list's own write (`onApply`, the same `applySort` /
 * `applyPanelFilters` the desktop chips call) only on 「✓」. 「×」 drops the copy.
 * Nothing here stores anything.
 */

import * as React from 'react';
import {
  cn,
  Button,
  Drawer,
  DrawerDescription,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FocusedDrawerContent,
  type FilterBuilderRowGroup,
  type SortItem,
} from '@object-ui/components';
import type { DataSource } from '@object-ui/types';
import { useDisplayLocale } from '@object-ui/i18n';
import { ArrowUpDown, Check, ChevronLeft, GripVertical, Info, ListFilter, MoreHorizontal, Plus, X } from 'lucide-react';
import { FieldList } from '../conditions/FieldList';
import { isQuickRowApplied } from '../conditions/FilterValuePanel';
import { GoneIcon, UnreadCondition, closedFieldOf } from '../conditions/closedConditions';
import { ClosedLevelLine, closedLevelOf } from '../conditions/closedLevels';
import { FilterPanel, SortPanel, describeConditionValue, useLookupValueNames } from '../conditions/ListConditionControls';
import { chipsAreIndependent, removeCondition, sortDirectionLabel, type ConditionField } from '../conditions/conditionModel';
import { useListConditionTranslation } from '../conditions/conditionTranslations';
import { FILTER_ADD_STOP, FILTER_STOP, useFocusAfterRemoval } from '../conditions/useFocusAfterRemoval';

// ---------------------------------------------------------------------------
// The toolbar's chips
// ---------------------------------------------------------------------------

/** A chip of the phone toolbar: a pill, 44 px tall (the phone's touch size, WCAG 2.5.5), 13 px text. */
export const PHONE_CHIP =
  'inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border bg-background px-3 text-[13px] font-medium leading-none transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** A chip whose condition is in force: highlighted, as the desktop's sort chip is. */
export const PHONE_CHIP_ACTIVE = 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15';

/**
 * What the list hands a view switcher drawn in its phone toolbar (the host's
 * `toolbarLeading`). Present ⇒ the switcher is in the phone toolbar: it draws
 * as a pill and opens its views in a `PhonePanelSheet`. `openViewSettings`
 * opens 视图设置, which on a phone is a row of the view panel rather than a
 * toolbar button (objectstack#35883); absent where the list offers no
 * settings. The context is `null` outside a phone toolbar.
 */
export interface ListPhonePanels {
  openViewSettings?: () => void;
}

export const ListPhonePanelsContext = React.createContext<ListPhonePanels | null>(null);

/** The phone panels the list on screen offers to its view switcher; `null` off a phone toolbar. */
export function useListPhonePanels(): ListPhonePanels | null {
  return React.useContext(ListPhonePanelsContext);
}

function CountBadge({ count, testId }: { count: number; testId: string }) {
  return (
    <span
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground"
      data-testid={testId}
    >
      {count}
    </span>
  );
}

export interface PhoneListToolbarProps {
  /** The host's view switcher (the list's `toolbarLeading`), first in the row. */
  lead?: React.ReactNode;
  /** The sort levels in force; `null` ⇒ no Sort chip (`userActions.sort: false`). */
  sortCount: number | null;
  /** The reader's filters in force; `null` ⇒ no Filter chip. */
  filterCount: number | null;
  onOpenSort: () => void;
  onOpenFilter: () => void;
  /** The list's search, already drawn by its host's right end (`toolbarTrailing`). */
  trailing?: React.ReactNode;
  /** The host's end of the row: the condition row's end on desktop (its Save, objectstack#35955). */
  end?: React.ReactNode;
}

/**
 * objectstack#35883 — the phone's one toolbar row: the view (its name and
 * count), Sort, Filter and Search, all pills; the host's end (Save, once there
 * is something to save) at the right. No condition row: the counts on the
 * chips say what is in force. One line; what does not fit scrolls inside it.
 */
export function PhoneListToolbar({
  lead,
  sortCount,
  filterCount,
  onOpenSort,
  onOpenFilter,
  trailing,
  end,
}: PhoneListToolbarProps) {
  const { t } = useListConditionTranslation();
  return (
    <div
      className="flex min-w-0 shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto border-b bg-background px-3 py-1.5 [scrollbar-width:none]"
      role="toolbar"
      aria-label={t('listConditions.phone.toolbar')}
      data-testid="phone-list-toolbar"
    >
      {lead != null && (
        <div className="flex min-w-0 shrink items-center" data-testid="phone-list-toolbar-view">
          {lead}
        </div>
      )}
      {sortCount !== null && (
        <button
          type="button"
          className={cn(PHONE_CHIP, sortCount > 0 ? PHONE_CHIP_ACTIVE : 'text-muted-foreground')}
          onClick={onOpenSort}
          aria-label={sortCount > 0
            ? t('listConditions.phone.sortCount', { count: sortCount })
            : t('listConditions.chips.sort')}
          data-testid="phone-sort-chip"
          data-count={sortCount}
        >
          <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
          {sortCount > 0 && <CountBadge count={sortCount} testId="phone-sort-chip-count" />}
        </button>
      )}
      {filterCount !== null && (
        <button
          type="button"
          className={cn(PHONE_CHIP, filterCount > 0 ? PHONE_CHIP_ACTIVE : 'text-muted-foreground')}
          onClick={onOpenFilter}
          aria-label={filterCount > 0
            ? t('listConditions.phone.filterCount', { count: filterCount })
            : t('listConditions.chips.filter')}
          data-testid="phone-filter-chip"
          data-count={filterCount}
          {...FILTER_ADD_STOP}
        >
          <ListFilter className="h-4 w-4" aria-hidden="true" />
          {filterCount > 0 && <CountBadge count={filterCount} testId="phone-filter-chip-count" />}
        </button>
      )}
      {trailing}
      {end ? (
        <div className="ms-auto flex shrink-0 items-center gap-1 ps-1" data-testid="phone-list-toolbar-end">{end}</div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

/** The field list and value steps take the sheet's width and height, not a popover's. */
const STEP_FILL = '[&>*]:w-full [&>*]:max-w-none [&_[role=listbox]]:max-h-none';

const ROUND_BUTTON =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export interface PhonePanelSheetProps {
  open: boolean;
  /** `false` from 「×」, a swipe down, the overlay or Escape: the host drops its copy. */
  onOpenChange: (open: boolean) => void;
  title: string;
  /** 「✓」: absent ⇒ the sheet draws none (a panel that applies each choice at once). */
  onApply?: () => void;
  /** A step inside the panel: the left button goes back to the panel's first step instead of closing. */
  onBack?: () => void;
  children: React.ReactNode;
  testId?: string;
}

/** The strip of the page left in view above an open sheet, in px (`2.5rem`). */
const SHEET_TOP_GAP = 40;

/**
 * The on-screen keyboard while `active`: how far the visible area's bottom
 * (`visualViewport`) sits above the layout viewport's, and the visible
 * height. `null` with no keyboard up (or no `visualViewport`).
 *
 * `100dvh` does not shrink for the keyboard (iOS Safari, and Chrome on
 * Android's default `resizes-visual`): only the visual viewport does. So the
 * sheet reads it and stands on the keyboard, its 「✓」 and the focused field
 * in view.
 */
function useKeyboardInset(active: boolean): { bottom: number; visibleHeight: number } | null {
  const [inset, setInset] = React.useState<{ bottom: number; visibleHeight: number } | null>(null);
  React.useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport;
    if (!active || !viewport) return undefined;
    const read = () => {
      const bottom = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      // Below this the gap is the browser's own chrome moving, not a keyboard.
      setInset(bottom < 80 ? null : { bottom, visibleHeight: Math.round(viewport.height) });
    };
    read();
    viewport.addEventListener('resize', read);
    viewport.addEventListener('scroll', read);
    return () => {
      viewport.removeEventListener('resize', read);
      viewport.removeEventListener('scroll', read);
    };
  }, [active]);
  return active ? inset : null;
}

export function PhonePanelSheet({ open, onOpenChange, title, onApply, onBack, children, testId = 'phone-panel' }: PhonePanelSheetProps) {
  const { t } = useListConditionTranslation();
  const keyboard = useKeyboardInset(open);
  const keyboardHeight = keyboard ? `${Math.max(0, keyboard.visibleHeight - SHEET_TOP_GAP)}px` : undefined;
  return (
    // The sheet follows the keyboard itself (`useKeyboardInset`), so vaul's
    // own input repositioning, which would also write its height, is off.
    <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} repositionInputs={false}>
      <FocusedDrawerContent
        // Nearly the whole screen: a strip of the page stays in view above it.
        className="mt-0 h-[calc(100dvh-2.5rem)] max-h-[calc(100dvh-2.5rem)]"
        style={keyboard ? { bottom: keyboard.bottom, height: keyboardHeight, maxHeight: keyboardHeight } : undefined}
        data-keyboard-inset={keyboard ? keyboard.bottom : undefined}
        data-testid={testId}
      >
        <div className="grid shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 px-3 pb-2 pt-2">
          {onBack ? (
            <button type="button" className={ROUND_BUTTON} onClick={onBack} aria-label={t('listConditions.phone.back')} data-testid={`${testId}-back`}>
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className={ROUND_BUTTON}
              onClick={() => onOpenChange(false)}
              aria-label={onApply ? t('listConditions.phone.discard') : t('listConditions.phone.close')}
              data-testid={`${testId}-close`}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <DrawerTitle className="truncate text-center text-base font-semibold" data-testid={`${testId}-title`}>
            {title}
          </DrawerTitle>
          {onApply ? (
            <button
              type="button"
              className={cn(ROUND_BUTTON, 'bg-primary text-primary-foreground hover:bg-primary/90')}
              onClick={onApply}
              aria-label={t('listConditions.phone.apply')}
              data-testid={`${testId}-apply`}
            >
              <Check className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
        </div>
        <DrawerDescription className="sr-only">{title}</DrawerDescription>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1rem,env(safe-area-inset-bottom))]" data-testid={`${testId}-body`}>
          {children}
        </div>
      </FocusedDrawerContent>
    </Drawer>
  );
}

/**
 * The staging layer: a copy of `value` taken each time the sheet opens, and the
 * panel's first step again. Reset while rendering (React's "adjust state when a
 * prop changes" pattern), so the first frame of an opening sheet already shows
 * the list's current value.
 */
function useStaged<T, S>(open: boolean, value: T, firstStep: S): [T, React.Dispatch<React.SetStateAction<T>>, S, React.Dispatch<React.SetStateAction<S>>] {
  const [staged, setStaged] = React.useState<T>(value);
  const [step, setStep] = React.useState<S>(firstStep);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStaged(value);
      setStep(firstStep);
    }
  }
  return [staged, setStaged, step, setStep];
}

// ---------------------------------------------------------------------------
// Sort
// ---------------------------------------------------------------------------

/**
 * The phone sort sheet's levels (objectstack#35884): each level on two lines,
 * the field over its direction, with a handle a finger drags (pointer events:
 * HTML5 drag does not fire on touch) or ArrowUp / ArrowDown moves, and a 「⋯」
 * that changes the field, the direction or removes the level. The levels are
 * the list's own `SortItem`s, the ones the desktop `SortBuilder` edits; this
 * is their phone face, drawn here rather than in `@object-ui/components` so
 * that package's eager chunk carries no phone-only bytes.
 */
function PhoneSortLevels({ fields, value, onChange, onChangeField }: {
  fields: ReadonlyArray<ConditionField>;
  value: SortItem[];
  onChange: (next: SortItem[]) => void;
  onChangeField: (id: string) => void;
}) {
  const { t } = useListConditionTranslation();
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = React.useState<{ from: number; over: number } | null>(null);
  const handles = React.useRef(new Map<string, HTMLElement>());
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= value.length) return;
    const next = value.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
    return value[from].id;
  };
  // The level under the finger: the first whose middle is below it.
  const indexAt = (clientY: number) => {
    const rows = Array.from(listRef.current?.children ?? []);
    const i = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    return i < 0 ? rows.length - 1 : i;
  };
  return (
    <div ref={listRef} className="divide-y rounded-lg border" data-testid="sort-builder-levels">
      {value.map((item, index) => {
        const closed = closedLevelOf(item.field, fields);
        if (closed) {
          return (
            <ClosedLevelLine
              key={item.id}
              field={closed}
              onRemove={() => onChange(value.filter((level) => level.id !== item.id))}
              testId="sort-closed-level"
              className="flex min-h-14 items-center gap-2 px-3 text-sm"
            />
          );
        }
        const field = fields.find((f) => f.value === item.field);
        const label = field?.label ?? item.field;
        const direction = {
          asc: sortDirectionLabel(field?.type, 'asc', t),
          desc: sortDirectionLabel(field?.type, 'desc', t),
        };
        return (
          <div
            key={item.id}
            className={cn('flex min-h-14 items-center gap-2 px-2 py-1.5', drag && drag.over === index && drag.from !== index && 'bg-accent')}
            data-testid="sort-builder-row"
          >
            <span
              ref={(node) => {
                if (node) handles.current.set(item.id, node);
                else handles.current.delete(item.id);
              }}
              role="button"
              tabIndex={value.length > 1 ? 0 : -1}
              aria-disabled={value.length < 2 || undefined}
              aria-label={t('sortBuilder.reorder')}
              // A bottom sheet that closes on a downward swipe leaves this drag alone.
              data-vaul-no-drag=""
              className="inline-flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-40"
              // The sheet's own swipe never sees this drag either.
              onPointerDown={(event) => {
                event.stopPropagation();
                if (value.length < 2) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setDrag({ from: index, over: index });
              }}
              onPointerMove={(event) => {
                event.stopPropagation();
                if (!drag) return;
                const over = indexAt(event.clientY);
                if (over !== drag.over) setDrag({ from: drag.from, over });
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                if (!drag) return;
                move(drag.from, drag.over);
                setDrag(null);
              }}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(event) => {
                const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : null;
                if (to === null) return;
                event.preventDefault();
                const moved = move(index, to);
                // The handle keeps focus at the level's new place.
                if (moved) requestAnimationFrame(() => handles.current.get(moved)?.focus());
              }}
              data-testid="sort-builder-handle"
            >
              <GripVertical className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium" data-testid="sort-builder-row-field">{label}</div>
              <div className="truncate text-xs text-muted-foreground" data-testid="sort-builder-row-direction">
                {direction[item.order]}
              </div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0"
                  aria-label={t('sortBuilder.levelOptions', { label })}
                  data-testid="sort-builder-row-menu"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => onChangeField(item.id)} data-testid="sort-builder-row-change-field">
                  {t('sortBuilder.changeField')}
                </DropdownMenuItem>
                {(['asc', 'desc'] as const).map((order) => (
                  <DropdownMenuItem
                    key={order}
                    onSelect={() => onChange(value.map((level) => (level.id === item.id ? { ...level, order } : level)))}
                    data-testid={`sort-builder-row-order-${order}`}
                  >
                    <Check className={cn('h-4 w-4', item.order === order ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    {direction[order]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => onChange(value.filter((level) => level.id !== item.id))}
                  data-testid="sort-builder-row-remove"
                >
                  {t('sortBuilder.removeSort')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
    </div>
  );
}

export interface PhoneSortSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: ReadonlyArray<ConditionField>;
  shownFields?: ReadonlyArray<string>;
  /** The sort in force. */
  value: ReadonlyArray<SortItem>;
  /** 「✓」: the list's own sort write (`applySort`). */
  onApply: (next: SortItem[]) => void;
  /** The host's note under the field list (fields it cannot sort by). */
  note?: React.ReactNode;
}

type SortStep = { kind: 'levels' } | { kind: 'add' } | { kind: 'field'; id: string };

export function PhoneSortSheet({ open, onOpenChange, fields, shownFields, value, onApply, note }: PhoneSortSheetProps) {
  const { t } = useListConditionTranslation();
  const levels: SortStep = { kind: 'levels' };
  const [staged, setStaged, step, setStep] = useStaged<SortItem[], SortStep>(open, value as SortItem[], levels);

  let body: React.ReactNode;
  if (step.kind === 'add') {
    body = (
      <div className={STEP_FILL}>
        <SortPanel
          fields={fields}
          shownFields={shownFields}
          value={staged}
          onChange={setStaged}
          onDone={() => setStep(levels)}
          footer={note}
          testId="phone-sort-add"
        />
      </div>
    );
  } else if (step.kind === 'field') {
    const held = new Set(staged.filter((level) => level.id !== step.id).map((level) => level.field));
    body = (
      <div className={STEP_FILL}>
        <FieldList
          fields={fields.filter((field) => !field.disabled && !held.has(field.value))}
          shownFields={shownFields}
          onPick={(item) => {
            setStaged((current) => current.map((level) => (level.id === step.id ? { ...level, field: item.value } : level)));
            setStep(levels);
          }}
          testId="phone-sort-field"
        />
      </div>
    );
  } else {
    const held = new Set(staged.map((level) => level.field));
    body = (
      <div className="space-y-3">
        <PhoneSortLevels
          fields={fields}
          value={staged}
          onChange={setStaged}
          onChangeField={(id) => setStep({ kind: 'field', id })}
        />
        <button
          type="button"
          onClick={() => setStep({ kind: 'add' })}
          disabled={!fields.some((field) => !field.disabled && !held.has(field.value))}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          data-testid="sort-builder-add"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('sortBuilder.addSort')}
        </button>
      </div>
    );
  }

  return (
    <PhonePanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('listConditions.chips.sort')}
      onApply={() => {
        // An untouched copy is still the list's own value: nothing to write.
        if (staged !== value) onApply(staged.filter((level) => level.field));
        onOpenChange(false);
      }}
      onBack={step.kind === 'levels' ? undefined : () => setStep(levels)}
      testId="phone-sort-panel"
    >
      {body}
    </PhonePanelSheet>
  );
}

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

export interface PhoneFilterSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: ReadonlyArray<ConditionField>;
  shownFields?: ReadonlyArray<string>;
  /** The reader's filter in force (the panel's group, unfinished rows included). */
  value: FilterBuilderRowGroup;
  /** 「✓」: the list's own filter write (`applyPanelFilters`). */
  onApply: (next: FilterBuilderRowGroup) => void;
  dataSource?: Pick<DataSource, 'find' | 'getObjectSchema'> | null;
}

type FilterStep = { kind: 'list' } | { kind: 'add' } | { kind: 'edit'; id: string };

export function PhoneFilterSheet({ open, onOpenChange, fields, shownFields, value, onApply, dataSource }: PhoneFilterSheetProps) {
  const { t } = useListConditionTranslation();
  const [staged, setStaged, step, setStep] = useStaged<FilterBuilderRowGroup, FilterStep>(open, value, { kind: 'list' });
  const applied = (staged.conditions ?? []).filter(isQuickRowApplied);
  const nameOf = useLookupValueNames(dataSource, fields, applied);
  // A date condition reads in the viewer's display locale, as the desktop chips do.
  const locale = useDisplayLocale();
  const independent = chipsAreIndependent(staged);
  const toList = () => setStep({ kind: 'list' });
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const leaving = useFocusAfterRemoval(bodyRef);

  let body: React.ReactNode;
  if (!independent) {
    // An advanced filter (groups, 「or」) is not edited on a phone: it says so
    // and keeps filtering.
    body = (
      <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground" role="status" data-testid="phone-filter-advanced-notice">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>{t('listConditions.phone.advancedNotice')}</p>
      </div>
    );
  } else if (step.kind !== 'list') {
    body = (
      <div className={STEP_FILL}>
        <FilterPanel
          // A new key per step, so each opens on its own first step.
          key={step.kind === 'edit' ? step.id : 'add'}
          fields={fields}
          shownFields={shownFields}
          value={staged}
          onChange={setStaged}
          renderAdvanced={() => null}
          advancedOffered={false}
          conditionId={step.kind === 'edit' ? step.id : undefined}
          testId="phone-filter-step"
        />
      </div>
    );
  } else if (applied.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-4 px-4 py-10 text-center" data-testid="phone-filter-empty">
        <p className="text-sm text-muted-foreground">{t('listConditions.phone.filterEmpty')}</p>
        <Button type="button" className="h-11 gap-2 px-5" onClick={() => setStep({ kind: 'add' })} data-testid="phone-filter-add" {...FILTER_ADD_STOP}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('listConditions.chips.addFilter')}
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        <div className="divide-y rounded-lg border" data-testid="phone-filter-items">
          {applied.map((row, at) => {
            const closed = closedFieldOf(row, fields);
            const field = closed ?? fields.find((f) => f.value === row.field);
            const label = field?.label ?? row.field;
            const remove = () => {
              leaving(at);
              setStaged((current) => removeCondition(current, row.id));
            };
            if (closed?.unread) {
              return <div key={row.id} className="flex min-h-14 items-center px-3" data-testid="phone-filter-item"><UnreadCondition /></div>;
            }
            if (closed) {
              return (
                <div key={row.id} className="flex min-h-14 items-center gap-2 py-1.5 ps-3 pe-1" data-testid="phone-filter-item">
                  <GoneIcon />
                  <div className="min-w-0 flex-1 truncate text-sm font-medium">{label}</div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 shrink-0"
                    onClick={remove}
                    aria-label={t('listConditions.chips.remove', { label })}
                    data-testid="phone-filter-item-remove"
                    {...FILTER_STOP}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              );
            }
            return (
              <div key={row.id} className="flex min-h-14 items-center gap-2 py-1.5 ps-3 pe-1" data-testid="phone-filter-item" data-field={row.field}>
                <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setStep({ kind: 'edit', id: row.id })} data-testid="phone-filter-item-open" {...FILTER_STOP}>
                  <div className="truncate text-sm font-medium">{label}</div>
                  <div className="truncate text-xs text-muted-foreground" data-testid="phone-filter-item-condition">
                    {describeConditionValue(field, row.operator, row.value, t, nameOf, locale, fields)}
                  </div>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 shrink-0"
                      aria-label={t('listConditions.phone.itemOptions', { label })}
                      data-testid="phone-filter-item-menu"
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => setStep({ kind: 'edit', id: row.id })} data-testid="phone-filter-item-edit">
                      {t('listConditions.phone.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={remove}
                      data-testid="phone-filter-item-remove"
                    >
                      {t('listConditions.phone.remove')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setStep({ kind: 'add' })}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          data-testid="phone-filter-add"
          {...FILTER_ADD_STOP}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('listConditions.chips.addFilter')}
        </button>
      </div>
    );
  }

  return (
    <PhonePanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('listConditions.chips.filter')}
      onApply={() => {
        // An untouched copy (and the advanced-filter notice, which edits
        // nothing) is still the list's own value: nothing to write.
        if (staged !== value) onApply(staged);
        onOpenChange(false);
      }}
      onBack={step.kind === 'list' || !independent ? undefined : toList}
      testId="phone-filter-panel"
    >
      <div ref={bodyRef}>{body}</div>
    </PhonePanelSheet>
  );
}
