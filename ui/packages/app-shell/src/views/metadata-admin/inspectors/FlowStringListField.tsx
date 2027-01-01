// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowStringListField — a repeatable single-column editor for string-array
 * config (e.g. a notification's `recipients` or `channels`).
 *
 * Mirrors FlowKeyValueField's local-draft pattern: rows live in LOCAL state
 * with a STABLE id and only flush to `onCommit` on blur / Enter / add / remove,
 * so editing never remounts a row mid-keystroke. Empty rows are dropped on
 * flush; an empty list commits `undefined` so no empty array key is written.
 */

import * as React from 'react';
import { Plus, X } from 'lucide-react';
import { Button, Input, Label, cn } from '@object-ui/components';
import { RequiredMarker, uniqueId } from './_shared.js';

interface Row {
  id: string;
  value: string;
}

function toRows(list: string[], existingIds: string[]): Row[] {
  const ids = [...existingIds];
  return list.map((value) => {
    const id = uniqueId('sl', ids);
    ids.push(id);
    return { id, value };
  });
}

function rowsToList(rows: Row[]): string[] {
  return rows.map((r) => r.value.trim()).filter((v) => v !== '');
}

/**
 * The stored value as a list. Some keys accept a bare string as well as a
 * list — a notify node's `channels` is `string | string[]` in the spec, and the
 * runtime reads `'email'` as `['email']` — so a non-blank string reads as a
 * one-entry list (#25999). Reading it as empty showed the field blank, and the
 * next edit committed a list without the stored entry. A commit writes the
 * list form, which every such key accepts.
 */
function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === 'string' && value.trim() !== '') return [value.trim()];
  return [];
}

/** One entry's value and its commits, for a caller that draws the entry's control itself. */
export interface ListEntryControl {
  value: string;
  /** A keystroke: the entry changes on screen and is committed on blur. */
  onChange: (value: string) => void;
  /** A choice from a picker: the entry is committed at once. */
  onPick: (value: string) => void;
  onBlur: () => void;
  /** Whether this is the list's last entry. */
  last: boolean;
}

export interface FlowStringListFieldProps {
  label: string;
  value: unknown;
  onCommit: (value: string[] | undefined) => void;
  disabled?: boolean;
  addLabel: string;
  itemLabel: string;
  removeLabel: string;
  emptyLabel: string;
  /**
   * The words for an entry the list knows, shown while its box is not being
   * edited (objectstack#47367); the box always edits, and stores, the entry
   * itself. Return the entry to show it as it is.
   */
  itemText?: (value: string) => string;
  /** Entries suggested in the box, each under its {@link itemText}. */
  suggestions?: readonly string[];
  /** Draws an entry's control in place of the text box. */
  renderEntry?: (entry: ListEntryControl) => React.ReactNode;
  /** The spec requires this list (objectui#10948): the label carries {@link RequiredMarker}. */
  required?: boolean;
}

export function FlowStringListField({
  label,
  value,
  onCommit,
  disabled,
  addLabel,
  itemLabel,
  removeLabel,
  emptyLabel,
  itemText,
  suggestions,
  renderEntry,
  required,
}: FlowStringListFieldProps) {
  const listId = React.useId();
  const [editing, setEditing] = React.useState<string | null>(null);
  const external = React.useMemo(() => toList(value), [value]);
  const [rows, setRows] = React.useState<Row[]>(() => toRows(external, []));
  const lastCommitted = React.useRef(JSON.stringify(external));

  React.useEffect(() => {
    const next = JSON.stringify(external);
    if (next !== lastCommitted.current) {
      setRows(toRows(external, []));
      lastCommitted.current = next;
    }
  }, [external]);

  const flush = (nextRows: Row[]) => {
    const list = rowsToList(nextRows);
    lastCommitted.current = JSON.stringify(list);
    onCommit(list.length ? list : undefined);
  };

  const setRowValue = (id: string, v: string) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, value: v } : r)));
  };

  const pickRowValue = (id: string, v: string) => {
    const next = rows.map((r) => (r.id === id ? { ...r, value: v } : r));
    setRows(next);
    flush(next);
  };

  const addRow = () => {
    setRows((rs) => [...rs, { id: uniqueId('sl', rs.map((r) => r.id)), value: '' }]);
  };

  const removeRow = (id: string) => {
    setRows((rs) => {
      const next = rs.filter((r) => r.id !== id);
      flush(next);
      return next;
    });
  };

  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">
        {label}
        {required && <RequiredMarker />}
      </Label>
      <div className="space-y-1.5">
        {rows.length === 0 && (
          <p className="text-[11px] italic text-muted-foreground">{emptyLabel}</p>
        )}
        {rows.map((row, index) => {
          const text = itemText && row.value !== '' ? itemText(row.value) : row.value;
          return (
          <div key={row.id} className={cn('flex gap-1.5', renderEntry ? 'items-start' : 'items-center')}>
            {renderEntry ? renderEntry({
              value: row.value,
              onChange: (v) => setRowValue(row.id, v),
              onPick: (v) => pickRowValue(row.id, v),
              onBlur: () => flush(rows),
              last: index === rows.length - 1,
            }) : (
            <Input
              list={suggestions ? listId : undefined}
              title={text !== row.value ? row.value : undefined}
              value={editing === row.id ? row.value : text}
              onFocus={() => setEditing(row.id)}
              onChange={(e) => setRowValue(row.id, e.target.value)}
              onBlur={() => {
                setEditing(null);
                flush(rows);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              placeholder={itemLabel}
              disabled={disabled}
              className="h-8 flex-1 text-xs"
            />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 w-8 shrink-0 p-0 text-muted-foreground"
              onClick={() => removeRow(row.id)}
              disabled={disabled}
              aria-label={removeLabel}
              title={removeLabel}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          );
        })}
      </div>
      {suggestions && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s}>
              {itemText ? itemText(s) : s}
            </option>
          ))}
        </datalist>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 w-full text-xs"
        onClick={addRow}
        disabled={disabled}
      >
        <Plus className="me-1 h-3.5 w-3.5" />
        {addLabel}
      </Button>
    </div>
  );
}
