import React from 'react';
import { Check, Plus, Search } from 'lucide-react';
import { cn } from '@object-ui/components';
import { OptionBadge } from '../OptionBadge.js';
import { isImeKey } from './imeKey.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/** One row of {@link InCellOptionList}: the value it writes, the text it shows and its colour. */
export interface InCellOption {
  value: string;
  label: string;
  /**
   * The option's declared colour (a palette family name or a hex), so the row
   * draws the badge the read face draws for it (objectstack#40007). Absent is
   * the neutral badge.
   */
  color?: string;
}

/**
 * Where the text being added sits in the translated "Add" row: the row draws
 * that text as a badge, so the sentence is split around this mark. A
 * private-use code point, which no translation and no typed tag carries.
 */
const ADD_TEXT_SLOT = '\uE000';

/**
 * The option list a select, multi-select or tags field draws in the list
 * grid's cell editor (objectstack#35688): a search box over a listbox, open as
 * soon as the editor opens. Typing filters by label; the arrow keys move the
 * active row; Enter or a click picks it.
 *
 * - `multiple: false` — a pick calls `onPick` with that value (the grid commits
 *   it and closes the editor).
 * - `multiple: true` — a pick toggles the row's check and calls `onPick`; the
 *   editor stays open and commits when the user moves on.
 * - `onAdd` (tags) — when the typed text matches no row, an "Add" row writes it.
 *
 * - `initialQuery` — the search text it opens with: the line-item grid opens
 *   the list on a typed letter, which becomes the first letter of the search.
 *
 * Each row draws its option as the read face's badge ({@link OptionBadge}),
 * with the check on the right of a selected row (objectstack#40007). With
 * `multiple: true` the options chosen when the list opens come first, then a
 * separator, then the rest; that order is taken once, on open, so a toggle
 * moves no row. A single choice keeps the declared order.
 *
 * Enter that picks is kept from the grid (`stopPropagation`): the grid's own
 * Enter would commit the value it held before the pick. With no active row,
 * Enter goes on to the grid, which commits and stays on the cell. Escape
 * always goes on to the grid, which cancels.
 */
export function InCellOptionList({
  options,
  selected,
  multiple,
  onPick,
  onAdd,
  placeholder,
  testId,
  inputProps,
  initialQuery,
}: {
  options: readonly InCellOption[];
  selected: readonly string[];
  multiple: boolean;
  onPick: (value: string) => void;
  onAdd?: (text: string) => void;
  placeholder?: string;
  testId?: string;
  /** The host's DOM pass-through (id, aria-describedby, …), onto the search box. */
  inputProps?: React.InputHTMLAttributes<HTMLInputElement>;
  /** The search text the list opens with; absent opens it unfiltered. */
  initialQuery?: string;
}) {
  const { t } = useFieldTranslation();
  const listId = React.useId();
  const [query, setQuery] = React.useState(initialQuery ?? '');
  // The options chosen when the list opened, taken once: they lead a
  // multiple list, and a toggle while it is open moves no row
  // (objectstack#40007). The list mounts on every open, so this is per open.
  const [pinned] = React.useState<ReadonlySet<string>>(() => new Set(multiple ? selected : []));
  const ordered = React.useMemo(
    () =>
      pinned.size === 0
        ? options
        : [...options.filter((o) => pinned.has(o.value)), ...options.filter((o) => !pinned.has(o.value))],
    [options, pinned],
  );
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? ordered.filter((o) => o.label.toLocaleLowerCase().includes(needle)) : ordered;
  // The separator sits above the first row not pinned, when rows of both kinds are shown.
  const firstUnpinned = shown.findIndex((o) => !pinned.has(o.value));
  const separatorAt = pinned.size > 0 && firstUnpinned > 0 ? firstUnpinned : -1;
  const addText =
    onAdd && query.trim() !== '' && !options.some((o) => o.label === query.trim() || o.value === query.trim())
      ? query.trim()
      : null;
  // The "Add" row leads, so Enter after typing a new tag adds it rather than
  // toggling a longer tag that contains the text. A named exception to the
  // rule that a real match ranks above the free-text row (ruling record
  // 7409740998 on objectstack#39626), because here
  // rows are the record's own tags; a pick unchecks.
  const lead = addText !== null ? 1 : 0;
  const rowCount = lead + shown.length;

  // The active row starts on the current value (a single select) and on the
  // first row once the user types; -1 is "none". It is an index into the FULL
  // list, which is the list shown again when the search box is cleared (an
  // index into the filtered list would land on another option then).
  const initialActive = multiple ? -1 : ordered.findIndex((o) => selected.includes(o.value));
  const [active, setActive] = React.useState(() => (query.trim() ? 0 : initialActive));
  const listRef = React.useRef<HTMLUListElement | null>(null);

  React.useEffect(() => {
    if (active < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-row-index="${active}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const pickRow = (index: number) => {
    if (index < lead && addText !== null) {
      onAdd?.(addText);
      setQuery('');
      setActive(-1);
    } else if (index - lead < shown.length) onPick(shown[index - lead].value);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      // The arrows move inside the list, never the grid's selection.
      e.stopPropagation();
      if (rowCount === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 ? (step > 0 ? 0 : rowCount - 1) : (i + step + rowCount) % rowCount));
    } else if (e.key === 'Enter' && !e.shiftKey && active >= 0 && active < rowCount) {
      e.preventDefault();
      e.stopPropagation();
      pickRow(active);
    }
  };

  const activeId = active >= 0 && active < rowCount ? `${listId}-${active}` : undefined;
  const [addBefore = '', addAfter = ''] =
    addText !== null ? t('fields.tags.add', { value: ADD_TEXT_SLOT }).split(ADD_TEXT_SLOT).map((part) => part.trim()) : [];

  // The row: the badge at the left edge of every row (no leading column), the
  // check last, on the right, visible only on a selected row.
  const rowClass = (isActive: boolean) =>
    cn(
      'flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm',
      isActive && 'bg-accent text-accent-foreground',
    );

  return (
    <div className="flex w-full flex-col gap-1" data-slot="in-cell-options" data-testid={testId}>
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          {...inputProps}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          placeholder={placeholder ?? t('fields.options.search')}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(e.target.value.trim() ? 0 : initialActive);
          }}
          onKeyDown={onKeyDown}
          // A borderless row over the list (objectstack#40007): the line under
          // it is the only edge, the search icon leads.
          className="h-8 w-full rounded-none border-0 border-b border-input bg-transparent ps-7 pe-2 text-sm outline-none"
        />
      </div>
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-multiselectable={multiple || undefined}
        className="max-h-60 overflow-y-auto"
      >
        {addText !== null ? (
          <li
            id={`${listId}-0`}
            role="option"
            aria-selected={false}
            data-row-index={0}
            data-testid="in-cell-option-add"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => pickRow(0)}
            onPointerMove={() => setActive(0)}
            className={rowClass(active === 0)}
          >
            <Plus className="size-3.5 shrink-0" aria-hidden="true" />
            {/* The typed text is the badge it becomes (objectstack#40007). The
                spaces keep the words apart in the row's text (its accessible
                name); a flex row draws no whitespace-only text. */}
            {addBefore ? <><span className="shrink-0">{addBefore}</span>{' '}</> : null}
            <OptionBadge label={addText} />
            {addAfter ? <>{' '}<span className="shrink-0">{addAfter}</span></> : null}
          </li>
        ) : null}
        {shown.map((o, at) => {
          const i = at + lead;
          const isSelected = selected.includes(o.value);
          const row = (
            <li
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={isSelected}
              data-row-index={i}
              data-active={i === active || undefined}
              data-testid={`in-cell-option-${o.value}`}
              // The search box keeps the focus, so typing goes on filtering.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setActive(i);
                pickRow(i);
              }}
              onPointerMove={() => setActive(i)}
              className={rowClass(i === active)}
            >
              <OptionBadge label={o.label} color={o.color} />
              {/* Kept in the row's width when unselected (invisible), so the
                  popover, sized to its widest row, never clips a check. */}
              <Check
                data-slot="in-cell-option-check"
                className={cn('ms-auto size-4 shrink-0 text-muted-foreground', !isSelected && 'invisible')}
                aria-hidden="true"
              />
            </li>
          );
          if (at !== separatorAt) return row;
          return (
            <React.Fragment key={o.value}>
              <li role="presentation" aria-hidden="true" data-slot="in-cell-options-separator" className="my-1 border-t" />
              {row}
            </React.Fragment>
          );
        })}
        {rowCount === 0 ? (
          <li role="presentation" className="px-2 py-1 text-xs text-muted-foreground">
            {t('fields.options.noMatches')}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
